/**
 * Tests of `showroom serve` with its dev server: serve() on fixture copies, on a free port, stopped through its internal options
 */

import { afterEach, describe, expect, inject, it } from 'vitest';
import { copyFixture, createCanaryHost, type ScratchFolder } from '../../testing/index.js';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ShownShowcase } from '../../app/host/index.js';
import type { CheckOptions } from '../check/index.js';
import { getViewName } from '../../markdown/index.js';
import { getCacheFolder, getRegisteredRunFolders, OWNER_FILE } from '../../processes/index.js';
import { getLiveBuildWorkerCount } from '../../showcases/index.js';
import { serve } from './index.js';

/**
 * Gets the run folders of the tier's cache folder still in use: holding more than their owner file, which a stopped `serve` leaves (D1200), and
 * Vite's folder, which its dependency optimizer may write to after it is closed (O147)
 * @returns Their names
 */
async function _usedRunFolders(): Promise<string[]> {
  const names = (await readdir(getCacheFolder()).catch(() => [] as string[])).filter((name) => name.startsWith('run-'));
  const used: string[] = [];
  for (const name of names)
    if ((await readdir(join(getCacheFolder(), name)).catch(() => [])).some((entry) => entry !== OWNER_FILE && entry !== 'vite')) used.push(name);
  return used;
}

/**
 * Time to wait for the dev server to listen, in milliseconds, unless a test gives its own (D1128)
 */
const _LISTEN_TIMEOUT = 30000;

/**
 * Represents how a test starts serve()
 */
interface _StartOptions {
  /**
   * True to trust the host repository (the default), false to serve it without trust, or the function deciding it
   */
  trust?: CheckOptions['trust'];
  /**
   * Time to wait for the dev server to listen, in milliseconds (`_LISTEN_TIMEOUT` by default); keep it below the test's own timeout
   */
  listenTimeout?: number;
  /**
   * Number of build workers; showroom.json's by default
   */
  workers?: number;
}

/**
 * Represents a running serve(), and what it wrote
 */
interface _Served {
  /**
   * URL of the dev server
   */
  url: string;
  /**
   * What serve() wrote to stderr so far
   */
  stderr: () => string;
  /**
   * Stops serve()
   * @returns Its exit code
   */
  stop: () => Promise<number>;
}

describe('cli/serve (serve)', () => {
  // Runs serve() in-process on fixture copies, each in a scratch folder of its own removed after the test, with the showroom the `serve` project's
  // global setup compiled (`appDir`), on port 0 (any free port), and stops it through its AbortSignal, also when it never listens. No test edits
  // files: Vite's watcher ignores everything under `node_modules/`, where the copies are (see AGENTS.md › Gotchas and known issues), so updates are
  // left to the host watcher's unit tests, and to the user's browser check.

  const copies: ScratchFolder[] = [];
  const running: _Served[] = [];

  afterEach(async () => {
    await Promise.all(running.splice(0).map((served) => served.stop()));
    await Promise.all(copies.splice(0).map((copy) => copy.remove()));
  });

  /**
   * Serves a copy of a fixture, until stopped (or the test ends)
   * @param name Name of the fixture, or a scratch folder holding a host repository, removed after the test
   * @param options How to start it: its trust, how long to wait for it to listen, and its build workers
   * @returns The running serve()
   */
  async function start(name: string | ScratchFolder, { trust = true, listenTimeout = _LISTEN_TIMEOUT, workers }: _StartOptions = {}): Promise<_Served> {
    const copy = typeof name === 'string' ? await copyFixture(name) : name;
    copies.push(copy);
    const controller = new AbortController();
    let stderr = '';
    let listening: (url: string) => void = () => undefined;
    const url = new Promise<string>((done) => (listening = done));
    const code = serve({
      root: copy.path,
      port: 0,
      output: { stdout: () => undefined, stderr: (text) => (stderr += text) },
      appDir: inject('appDir'),
      mermaidDir: inject('mermaidDir'),
      signal: controller.signal,
      onListening: listening,
      trust,
      workers,
    });
    let stopped: Promise<number> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let listened: string;
    try {
      listened = await Promise.race([
        url,
        code.then((exit) => Promise.reject(new Error(`serve() exited with ${exit} before listening: ${stderr}`))),
        new Promise<never>((_, fail) => (timeout = setTimeout(() => fail(new Error(`serve() did not listen in ${listenTimeout} ms`)), listenTimeout))),
      ]);
    } catch (error) {
      // A serve() that never listened is stopped too, or it would run on into the next tests, its run folder still registered (O152)
      controller.abort();
      await code.catch(() => undefined);
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const served: _Served = {
      url: listened,
      stderr: () => stderr,
      stop: () => (stopped ??= (controller.abort(), code)),
    };
    running.push(served);
    return served;
  }

  /**
   * Fetches the virtual module of a dev server, as the showroom loads it
   * @param url URL of the dev server
   * @returns The module's source
   */
  async function fetchHostModule(url: string): Promise<string> {
    const response = await fetch(new URL('@id/__x00__virtual:showroom-host', url));
    expect(response.status).toBe(200);
    return response.text();
  }

  /**
   * Gets the shown showcases' URLs from the virtual module's source, as written, or as Vite prints it again when the documentation's text holds
   * `import.meta.env` or `process.env` (still JSON, spread over lines)
   * @param source The module's source
   * @returns The URLs, by showcase id
   */
  function getShowcaseUrls(source: string): Record<string, string> {
    const host = JSON.parse(/export default ([\s\S]*?);\s*export const issues/.exec(source)![1]) as { showcases: { id: string; url: string }[] };
    return Object.fromEntries(host.showcases.map(({ id, url }) => [id, url]));
  }

  it("Serves the showcases' sources without trust, running nothing of the host repository, and linked pages as text", async () => {
    // D721, D740 and D752 (.workflow/SPEC-S14-trust.md): on a canary host repository, whose code records that it ran
    const host = await createCanaryHost();
    let asked = 0;
    const { url, stderr } = await start(host, { trust: async () => (asked++, false) });
    expect([host.ran('adapter'), host.ran('sass'), host.ran('postcss')]).toEqual([false, false, false]);
    // Asked once, by the first check, for the whole session (D753)
    expect(asked).toBe(1);
    expect(stderr()).toMatch(/warning: 3 showcases not built, as the host repository isn't trusted/);
    const shown = JSON.parse(/export default ([\s\S]*?);\s*export const issues/.exec(await fetchHostModule(url))![1]) as {
      trusted: boolean;
      showcases: ShownShowcase[];
    };
    expect(shown.trusted).toBe(false);
    expect(shown.showcases.map(({ views, url: frame }) => ({ views: views.map(getViewName), frame }))).toEqual([
      { views: ['source'], frame: undefined },
      { views: ['source'], frame: undefined },
      { views: ['source'], frame: undefined },
    ]);
    // No showcase frame is served: Vite answers with the showroom's own page
    expect(await (await fetch(new URL('showcases/README.md/2/index.html', url))).text()).not.toContain('<p>Hi</p>');
    const page = await fetch(new URL('files/page.html', url));
    expect(page.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(page.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await page.text()).toBe('<p>Linked</p>\n');
  });

  it('Serves the showroom, and every showcase frame with its files, from memory, never cached', async () => {
    const { url } = await start('showcase-frames');
    const page = await fetch(url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>showcase-frames-host</title>');

    // The virtual module places every showcase frame, by its URL with its hash, has no issues, and no run in progress once serve listens
    const source = await fetchHostModule(url);
    expect(source).toContain('\nexport const issues = [];');
    expect(source).toContain('\nexport const running = false;');
    // Without an inline source map, which would make it about 5 times as large (D1155 in .workflow/PLAN-P38-build-performance.md)
    expect(source).not.toContain('sourceMappingURL');
    const urls = getShowcaseUrls(source);
    expect(Object.keys(urls)).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'README.md#4', 'docs/my notes #1.md#1']);
    expect(urls['docs/my notes #1.md#1']).toMatch(/^showcases\/docs\/my%20notes%20%231\.md\/1\/index\.html\?hash=[0-9a-f]{8}$/);

    // Each showcase frame, with the frame script
    for (const frameUrl of Object.values(urls)) {
      const response = await fetch(new URL(`${frameUrl}&theme=dark`, url));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toContain('<script>');
    }
    expect(await (await fetch(new URL('showcases/README.md/2/index.html', url))).text()).toContain('A fragment');

    // Their files: an html showcase frame's named virtual file, a custom showcase adapter's assets
    const named = await fetch(new URL('showcases/README.md/2/fragment.js', url));
    expect(named.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await named.text()).toContain("textContent += ', with a virtual file'");
    const gif = await fetch(new URL('showcases/docs/my%20notes%20%231.md/1/assets/pixel.gif', url));
    expect(gif.headers.get('content-type')).toBe('image/gif');
    expect(
      Buffer.from(await gif.arrayBuffer())
        .subarray(0, 6)
        .toString(),
    ).toBe('GIF89a');

    // A missing file in a showcase frame's folder, and the showroom's own module under `showcases/`
    expect((await fetch(new URL('showcases/README.md/1/missing.js', url))).status).toBe(404);
    const own = await fetch(new URL('showcases/index.js', url));
    expect(own.status).toBe(200);
    expect(await own.text()).toContain('remarkShowcaseFrames');

    // The linked page's tabs: its page, and its included stylesheet, each by its linked file's URL with its hash, which serves the file
    const host = JSON.parse(/export default ([\s\S]*?);\s*export const issues/.exec(source)![1]) as { showcases: ShownShowcase[] };
    const tabs = host.showcases.find(({ id }) => id === 'README.md#3')!.tabs;
    expect(tabs.map(({ label }) => label)).toEqual(['demos/page.html', 'demos/page.css']);
    const css = tabs[1].source;
    expect(css).toMatchObject({ kind: 'file', text: true, url: expect.stringMatching(/^files\/demos\/page\.css\?hash=[0-9a-f]{8}$/) });
    const served = await fetch(new URL((css as { url: string }).url, url));
    expect(served.status).toBe(200);
    expect(await served.text()).toBe(
      await readFile(join(fileURLToPath(new URL('../../../test/fixtures/showcase-frames', import.meta.url)), 'demos', 'page.css'), 'utf8'),
    );
  });

  it("Serves the showcase frames that build, a check's errors or not, ships every showcase with its checks and issues, and shows the issues", async () => {
    const served = await start('showcase-build-errors');
    const source = await fetchHostModule(served.url);
    const host = JSON.parse(/export default ([\s\S]*?);\s*export const issues/.exec(source)![1]) as { showcases: ShownShowcase[] };
    expect(host.showcases.map(({ id }) => id)).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'README.md#4', 'README.md#5', 'README.md#6']);

    // A showcase that doesn't build has no URL; one whose check fails beside its files is served with them (D584, .workflow/PLAN-P15.5-status-marks.md)
    const urls = getShowcaseUrls(source);
    expect(Object.keys(urls).filter((id) => urls[id] !== undefined)).toEqual(['README.md#4', 'README.md#5']);
    expect(await (await fetch(new URL(urls['README.md#4'], served.url))).text()).toContain('Builds fine');
    expect((await fetch(new URL(urls['README.md#5'], served.url))).status).toBe(200);

    // Their checks and issues, as the showcase adapter reported them
    const checked = host.showcases.find(({ id }) => id === 'README.md#5')!;
    expect(checked).toMatchObject({ checks: ['lint'], buildMark: true });
    expect(checked.issues.map(({ severity, message }) => [severity, message])).toEqual([
      ['error', 'Unused variable'],
      ['warning', 'Long line'],
    ]);
    expect(host.showcases.find(({ id }) => id === 'README.md#1')!.issues).toContainEqual({
      severity: 'error',
      message: 'Widget broke',
      path: 'src/widget.js',
      line: 2,
    });

    // The issues, in the virtual module and on stderr
    expect(source).toContain('"message":"Showcase README.md#2 (README.md:12): Showcase adapter \\"throwing\\" failed to build the showcase: build broke"');
    expect(served.stderr()).toContain('error: src/widget.js:2: Showcase README.md#1 (README.md:5): Widget broke\n');
    expect(await served.stop()).toBe(0);
  });

  it('Ships recorded showcases with their recordings and runtime checks, with no showcase frame, and removes its run folder', async () => {
    // PLAN-P20 D770: the showcase-recorded fixture's custom showcase adapter records with Node.js in the host copy, kept for the session
    const served = await start('showcase-recorded');
    const source = await fetchHostModule(served.url);
    const host = JSON.parse(/export default ([\s\S]*?);\s*export const issues/.exec(source)![1]) as { showcases: ShownShowcase[] };
    const first = host.showcases.find(({ id }) => id === 'README.md#1')!;
    expect(first).toMatchObject({ checks: ['syntax', 'runtime'], issues: [], views: [{ kind: 'source', path: 'README.showcase-1.mjs' }, 'console'] });
    expect(first.url).toBeUndefined();
    expect(first.recording!.lines.map(({ text }) => text)).toContain('tmp <run>/tmp');
    const failing = host.showcases.find(({ id }) => id === 'errors/failing.md#2')!;
    expect(failing.recording).toMatchObject({ exitCode: 3 });
    expect(failing.issues).toEqual([
      { severity: 'error', message: 'The recording failed: it exited with code 3', check: 'runtime', path: 'errors/failing.showcase-2.mjs' },
    ]);
    expect(await _usedRunFolders()).toHaveLength(1);
    expect(await served.stop()).toBe(0);
    expect(await _usedRunFolders()).toEqual([]);
  });

  it('Ships cs showcases with their recordings, built with the .NET SDK', async () => {
    // PLAN-P20 P20.2: the cs showcase adapter records file-based apps in the host copy, kept for the session
    // Its first run builds its 4 showcases cold before serve() listens, about 18 s on an idle machine, past 30 s under heavy load (D1128)
    const served = await start('showcase-cs', { listenTimeout: 120_000 });
    const source = await fetchHostModule(served.url);
    const host = JSON.parse(/export default ([\s\S]*?);\s*export const issues/.exec(source)![1]) as { showcases: ShownShowcase[] };
    const first = host.showcases.find(({ id }) => id === 'README.md#1')!;
    expect(first).toMatchObject({ checks: ['runtime'], issues: [], views: [{ kind: 'source', path: 'README.showcase-1.cs' }, 'console'] });
    expect(first.url).toBeUndefined();
    expect(first.recording!.lines.map(({ text }) => text)).toContain('thousands 1,234,567');
    const named = host.showcases.find(({ id }) => id === 'README.md#2')!;
    expect(named.issues).toEqual([
      { severity: 'warning', message: "CS0219: The variable 'unused' is assigned but its value is never used", path: 'hello.cs', line: 1 },
    ]);
    expect(await served.stop()).toBe(0);
    expect(await _usedRunFolders()).toEqual([]);
  }, 180_000);

  it('Serves ts showcase frames, built in development mode, with their files', async () => {
    const { url, stderr } = await start('showcase-ts');
    expect(stderr()).toBe('');
    const urls = getShowcaseUrls(await fetchHostModule(url));
    expect(Object.keys(urls)).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'docs/guide.md#1']);
    const page = await (await fetch(new URL(urls['README.md#1'], url))).text();
    expect(page).toContain('<div id="root"></div><script type="module" crossorigin src=');

    // The module and its CSS, relative to the page; the module's asset and dynamic import, relative to the module
    const module = /<script type="module" crossorigin src="\.\/(assets\/[^"]+)"/.exec(page)![1];
    const response = await fetch(new URL(`showcases/README.md/1/${module}`, url));
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    const code = await response.text();
    expect(code).toContain('"development"');
    // Its source map is a file of its own beside it, served from serve's cache folder on disk (D951, D956 in .workflow/PLAN-P30-serve-memory.md)
    const mapName = /\/\/# sourceMappingURL=([^\s/]+\.map)\s*$/.exec(code)![1];
    const map = await fetch(new URL(`showcases/README.md/1/assets/${mapName}`, url));
    expect(map.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect((JSON.parse(await map.text()) as { sources: string[] }).sources).toContain('README.showcase-1.ts');
    const css = /<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+)"/.exec(page)![1];
    expect(await (await fetch(new URL(`showcases/README.md/1/${css}`, url))).text()).toContain('color: teal');
    const logo = /new URL\("(logo-[\w-]+\.svg)", import\.meta\.url\)/.exec(code)![1];
    const svg = await fetch(new URL(`showcases/README.md/1/assets/${logo}`, url));
    expect(svg.headers.get('content-type')).toBe('image/svg+xml');
    const lazy = /"\.\/(lazy-[\w-]+\.js)"/.exec(code)![1];
    expect(await (await fetch(new URL(`showcases/README.md/1/assets/${lazy}`, url))).text()).toContain('"later"');
  });

  it('Serves showcase frames built by build workers, their source maps on disk, and leaves no build worker alive', async () => {
    const served = await start('showcase-ts', { workers: 2 });
    expect(served.stderr()).toBe('');
    expect(getLiveBuildWorkerCount()).toBe(0);
    const urls = getShowcaseUrls(await fetchHostModule(served.url));
    expect(Object.keys(urls)).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'docs/guide.md#1']);
    const page = await (await fetch(new URL(urls['README.md#1'], served.url))).text();
    const module = /<script type="module" crossorigin src="\.\/(assets\/[^"]+)"/.exec(page)![1];
    const code = await (await fetch(new URL(`showcases/README.md/1/${module}`, served.url))).text();
    const mapName = /\/\/# sourceMappingURL=([^\s/]+\.map)\s*$/.exec(code)![1];
    expect((await fetch(new URL(`showcases/README.md/1/assets/${mapName}`, served.url))).status).toBe(200);
    expect(await served.stop()).toBe(0);
    expect(getLiveBuildWorkerCount()).toBe(0);
  });

  it("Keeps Vite's cache and each run's showcase frames in its run folder, registered for the command line, and leaves only its owner file once stopped", async () => {
    // D952, D957 (.workflow/PLAN-P30-serve-memory.md): Vite's own SIGTERM listener may exit before serve's finally, so the command line cleans up;
    // D1182, D1200, D1214 (.workflow/PLAN-P39-temporary-folders-and-serve-memory.md): in its run folder, whose owner file stays, so Vite's late
    // optimizer output (O147) goes with the folder at the next sweep
    const before = getRegisteredRunFolders();
    const served = await start('showcase-ts');
    // Its folder is the one it registered, never another serve()'s (O152)
    const folder = getRegisteredRunFolders().find((path) => !before.includes(path) && dirname(path) === getCacheFolder() && basename(path).startsWith('run-'));
    expect(folder).toBeDefined();
    expect(await readdir(folder!)).toEqual(expect.arrayContaining([OWNER_FILE, 'vite', 'frames']));
    // One run's showcase frames folder, the first run's, every file of a frame in it
    expect(await readdir(join(folder!, 'frames'))).toHaveLength(1);
    expect(await served.stop()).toBe(0);
    expect(getRegisteredRunFolders()).not.toContain(folder);
    // Vite's late optimizer output may come back meanwhile (O147), never anything else
    expect((await readdir(folder!)).filter((name) => name !== OWNER_FILE && name !== 'vite')).toEqual([]);
  });

  it('Serves jsonschema showcase frames, and the shared Mermaid bundle their import maps reach', async () => {
    // See PLAN-P21 D849, D858: the bundle is served while a showcase frame uses it, at the URL each page's import map gives
    const { url, stderr } = await start('showcase-jsonschema');
    expect(stderr()).toBe('');
    const urls = getShowcaseUrls(await fetchHostModule(url));
    const pageUrl = new URL(urls['docs/nested.md#1'], url);
    const page = await (await fetch(pageUrl)).text();
    expect(page).toContain('import mermaid from "showroom-mermaid";');
    const entry = /"showroom-mermaid":"([^"]+)"/.exec(page)![1];
    const response = await fetch(new URL(entry, pageUrl));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/javascript/);
    expect(await response.text()).toBe(await readFile(join(inject('mermaidDir'), 'mermaid.js'), 'utf8'));
  });

  it("Serves react showcase frames, built in development mode with React's development build", async () => {
    const { url, stderr } = await start('showcase-react');
    expect(stderr()).toBe('');
    const urls = getShowcaseUrls(await fetchHostModule(url));
    expect(Object.keys(urls)).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'classic/README.md#1']);
    const page = await (await fetch(new URL(urls['README.md#1'], url))).text();
    expect(page).toContain('<div id="root"></div><script type="module" crossorigin src=');
    const module = /<script type="module" crossorigin src="\.\/(assets\/[^"]+)"/.exec(page)![1];
    const code = await (await fetch(new URL(`showcases/README.md/1/${module}`, url))).text();
    expect(code).toContain('react-dom-client.development.js');
    expect(code).toContain('createRoot)(document.getElementById("root"))');
  });

  it("Serves angular showcase frames, compiled by the host's Angular, built in development mode", async () => {
    const { url, stderr } = await start('showcase-angular');
    expect(stderr()).toBe('');
    const urls = getShowcaseUrls(await fetchHostModule(url));
    expect(Object.keys(urls)).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'README.md#4', 'solution/README.md#1']);
    const page = await (await fetch(new URL(urls['README.md#1'], url))).text();
    expect(page).toContain('<div id="root"></div><script type="module" crossorigin src=');
    const module = /<script type="module" crossorigin src="\.\/(assets\/[^"]+)"/.exec(page)![1];
    const code = await (await fetch(new URL(`showcases/README.md/1/${module}`, url))).text();
    expect(code).toContain('host-counter');
    expect(code).toContain('ngDevMode');
    expect(code).toContain('provideZonelessChangeDetection');
  });

  it("Ships each documentation file's embeds, and an embedded page's showcase frame once", async () => {
    // D1291, D1309 in .workflow/PLAN-P44-embedded-pages.md
    const { url } = await start('embeds');
    const shown = JSON.parse(/export default ([\s\S]*?);\s*export const issues/.exec(await fetchHostModule(url))![1]) as {
      documentation: { path: string; embeds?: unknown }[];
      showcases: ShownShowcase[];
    };
    expect(shown.documentation.find(({ path }) => path === 'docs/any.md')?.embeds).toEqual([
      { path: 'docs/parts/a.md', line: 1, offset: 0 },
      { path: 'docs/parts/b.md', line: 5, offset: 54 },
      { path: 'docs/guide/README.md', line: 7, offset: 84 },
    ]);
    expect(shown.documentation.find(({ path }) => path === 'README.md')?.embeds).toEqual([{ path: 'LICENSE', line: 5, offset: 54 }]);
    expect(shown.showcases.map(({ id, url: frame }) => ({ id, built: frame !== undefined }))).toEqual([{ id: 'docs/parts/a.md#1', built: true }]);
  });

  it('Serves the linked files from the host repository, and nothing else in their folder', async () => {
    const { url } = await start('linked-files');
    const source = await fetchHostModule(url);
    expect(source).toContain('"linkedFiles":[{"path":"Makefile","size":19,"text":true}');
    const code = await fetch(new URL('files/src/index.ts', url));
    expect(code.status).toBe(200);
    expect(code.headers.get('cache-control')).toBe('no-store');
    expect(code.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await code.text()).toContain('export function greet');
    // Trusted, a linked page is sent as a page (D752 in .workflow/SPEC-S14-trust.md)
    expect((await fetch(new URL('files/demo/demo.html', url))).headers.get('content-type')).toBe('text/html; charset=utf-8');
    // An ignored linked file, and a binary one
    expect(await (await fetch(new URL('files/vendor/data.json', url))).text()).toBe('{ "data": [1, 2, 3] }\n');
    expect((await fetch(new URL('files/assets/logo.png', url))).headers.get('content-type')).toBe('image/png');
    // Files in the host repository that aren't linked files
    expect((await fetch(new URL('files/README.md', url))).status).toBe(404);
    expect((await fetch(new URL('files/out/stale.txt', url))).status).toBe(404);
    // The showroom's own modules, served unbundled, are never in the linked files' folder: the showcase sidebar's module loads
    expect((await fetch(new URL('showcase-sidebar/index.js', url))).status).toBe(200);
  });

  it('Stops at once with a signal aborted before it listens', async () => {
    const copy = await copyFixture('minimal');
    copies.push(copy);
    let listened = false;
    const code = await serve({
      root: copy.path,
      port: 0,
      output: { stdout: () => undefined, stderr: () => undefined },
      appDir: inject('appDir'),
      signal: AbortSignal.abort(),
      onListening: () => (listened = true),
    });
    expect(code).toBe(0);
    expect(listened).toBe(true);
  });
});
