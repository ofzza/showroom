/**
 * End-to-end tests of `showroom build`: build() on copies of the fixture host repositories, with Vite's build of the showroom compiled once per run
 */

import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { afterEach, describe, expect, inject, it } from 'vitest';
import { getFrameScript } from '../../frame/index.js';
import { getMermaidHash, getShowcaseFrameHash, MERMAID_ENTRY_FILE } from '../../showcases/index.js';
import { listMermaidFiles } from '../../vite/index.js';
import { getBuildCacheFolder } from '../../build-cache/index.js';
import { getCacheFolder, OWNER_FILE } from '../../processes/index.js';
import { copyFixture, createCanaryHost, createScratchFolder, useOwnCacheFolder, type ScratchFolder } from '../../testing/index.js';
import { OUTPUT_FOLDER_MARKER, OUTPUT_FOLDER_MARKER_CONTENT, build } from './index.js';

describe('cli/build (end to end)', () => {
  // Calls build() in-process on fixture copies, each in a scratch folder of its own removed after the test, with the showroom the `e2e` project's
  // global setup compiled (`appDir`), so the tests never depend on, or write to, `dist/`; and on copies of installed fixtures (`installedFixtures`),
  // with their own React or Angular. Only the passing builds run Vite; the others stop before.

  const copies: ScratchFolder[] = [];

  /**
   * Copies a fixture into a scratch folder, removed after the test
   * @param name Name of the fixture
   * @returns Path of the copy's root
   */
  async function copy(name: string): Promise<string> {
    const scratch = await copyFixture(name);
    copies.push(scratch);
    return scratch.path;
  }

  /**
   * Runs build() on a host repository, capturing its output
   * @param root Path of the host repository's root
   * @param trust True to trust the host repository (the default)
   * @param appDir Folder of the showroom; the compiled one by default
   * @param workers Number of build workers; showroom.json's by default
   * @param cache True to use the build cache (off by default)
   * @returns Exit code, and everything written to stdout and stderr
   */
  async function run(
    root: string,
    trust = true,
    appDir = inject('appDir'),
    workers?: number,
    cache?: boolean,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    let stdout = '';
    let stderr = '';
    const output = { stdout: (text: string) => void (stdout += text), stderr: (text: string) => void (stderr += text) };
    const code = await build({ root, output, appDir, mermaidDir: inject('mermaidDir'), trust, workers, cache });
    return { code, stdout, stderr };
  }

  afterEach(async () => {
    await Promise.all(copies.splice(0).map((scratch) => scratch.remove()));
  });

  /**
   * Reads every file of a folder, by its path relative to the folder
   * @param folder The folder
   * @returns The files' contents, by path, sorted
   */
  const readTree = async (folder: string) => {
    const paths = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
    const files = await Promise.all(
      paths.map(async (entry) => [join(entry.parentPath, entry.name).slice(folder.length), await readFile(join(entry.parentPath, entry.name))] as const),
    );
    return Object.fromEntries(files.sort(([a], [b]) => (a < b ? -1 : 1)));
  };

  it("Builds a showroom of the showcases' sources without trust, running nothing of the host repository", async () => {
    // D740, D742 and D746 (.workflow/): on a canary host repository, with the showroom copied under a PostCSS configuration recording that it ran,
    // which Vite would find from its root up without the showroom's own `css.postcss`
    const host = await createCanaryHost();
    copies.push(host);
    const app = await createScratchFolder('app-');
    copies.push(app);
    // The whole compiled folder, as the showroom's modules import their siblings
    await cp(dirname(inject('appDir')), join(app.path, 'compiled'), { recursive: true });
    await writeFile(
      join(app.path, 'postcss.config.mjs'),
      "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('./ran-postcss', import.meta.url), '');\nexport default {};\n",
    );
    const { code, stderr } = await run(host.path, false, join(app.path, 'compiled', basename(inject('appDir'))));
    expect(code).toBe(0);
    expect(stderr).toBe(
      `warning: 3 showcases not built, as the host repository isn't trusted; they are shown as their source\n` +
        `warning: Custom showcase adapters not loaded, as the host repository isn't trusted: "canary"\n`,
    );
    expect([host.ran('adapter'), host.ran('sass'), host.ran('postcss'), existsSync(join(app.path, 'ran-postcss'))]).toEqual([false, false, false, false]);
    const out = join(host.path, 'showroom');
    expect(existsSync(join(out, 'showcases'))).toBe(false);
    // Linked files are published as they are (D752)
    expect(await readFile(join(out, 'files', 'page.html'), 'utf8')).toBe('<p>Linked</p>\n');
  });

  it('Builds the showroom with every showcase frame, placed by the shown host information', async () => {
    const root = await copy('showcase-frames');
    const { code, stdout, stderr } = await run(root);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    const out = join(root, 'showroom');
    expect(stdout).toBe(`Built the showroom of showcase-frames-host into ${out}\n`);
    expect(await readFile(join(out, OUTPUT_FOLDER_MARKER), 'utf8')).toBe(OUTPUT_FOLDER_MARKER_CONTENT);
    expect(existsSync(join(out, 'index.html'))).toBe(true);
    // The showroom's inline favicon survives Vite's build of its page
    expect(await readFile(join(out, 'index.html'), 'utf8')).toMatch(/<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href="data:image\/svg\+xml,/);

    // The showcase frames, with the frame script, under their documentation files' paths as they are
    const script = `<script>${getFrameScript()}</script>`;
    for (const n of [1, 2, 3]) {
      expect(await readFile(join(out, 'showcases', 'README.md', String(n), 'index.html'), 'utf8')).toContain(script);
    }
    // The html showcase frames, each with the README's named virtual file and named showcase next to its page
    for (const n of [1, 2, 3, 4]) {
      expect(await readFile(join(out, 'showcases', 'README.md', String(n), 'fragment.js'), 'utf8')).toContain("textContent += ', with a virtual file'");
      expect(await readFile(join(out, 'showcases', 'README.md', String(n), 'extra.html'), 'utf8')).toBe('<p>A named showcase</p>');
    }
    // The linked page's included stylesheet, next to its page, and copied as a linked file too
    const css = await readFile(join(root, 'demos', 'page.css'), 'utf8');
    expect(await readFile(join(out, 'showcases', 'README.md', '3', 'page.css'), 'utf8')).toBe(css);
    expect(await readFile(join(out, 'files', 'demos', 'page.css'), 'utf8')).toBe(css);
    const custom = join(out, 'showcases', 'docs', 'my notes #1.md', '1');
    expect(await readFile(join(custom, 'index.html'), 'utf8')).toContain('Widget ✓');
    expect(await readFile(join(custom, 'assets', 'style.css'), 'utf8')).toBe('body { font-family: sans-serif; }');
    expect([...(await readFile(join(custom, 'assets', 'pixel.gif')))]).toEqual([
      ...Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
    ]);

    // The bundle's shown host information places them, by URL-encoded relative URLs with their content's hash
    const bundle = (await Promise.all((await readdir(join(out, 'assets'))).map((name) => readFile(join(out, 'assets', name), 'utf8')))).join('\n');
    const first = await Promise.all(
      ['index.html', 'fragment.js', 'extra.html'].map(async (path) => ({ path, content: await readFile(join(out, 'showcases', 'README.md', '1', path)) })),
    );
    expect(bundle).toContain(`showcases/README.md/1/index.html?hash=${getShowcaseFrameHash(first)}`);
    expect(bundle).toMatch(/showcases\/docs\/my%20notes%20%231\.md\/1\/index\.html\?hash=[0-9a-f]{8}/);
    // And the showcases' tabs: the linked page's included stylesheet by its linked file's URL, with its content's hash
    expect(bundle).toContain(`files/demos/page.css?hash=${getShowcaseFrameHash([{ path: 'demos/page.css', content: Buffer.from(css) }])}`);
  });

  it('Keeps its temporary folders in its run folder, leaving only its owner file there and nothing in the OS temp folder', async () => {
    // D1182, D1200, D1204, D1214 (.workflow/PLAN-P39-temporary-folders-and-serve-memory.md): Vite's cache folder is in the run folder, disposed of
    // once Vite's build is done, and so are the showcase frames' files, copied from its frames/ (D1217, .workflow/PLAN-P40-build-frames-on-disk.md);
    // both folders are the test's own, as the tier's are shared with its other files (D1207)
    const root = await copy('showcase-frames');
    const cache = await useOwnCacheFolder();
    const temporary = await createScratchFolder('tmp-');
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = temporary.path;
    try {
      const { code, stderr } = await run(root);
      expect(stderr).toBe('');
      expect(code).toBe(0);
      expect(await readdir(temporary.path)).toEqual([]);
      const runs = (await readdir(getCacheFolder())).filter((name) => name.startsWith('run-'));
      expect(runs).toHaveLength(1);
      // Vite's late optimizer output may come back meanwhile (O147), never anything else
      expect((await readdir(join(getCacheFolder(), runs[0]))).filter((name) => name !== OWNER_FILE && name !== 'vite')).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
      await temporary.remove();
      await cache.restore();
    }
  });

  it('Builds the showroom of a .NET host repository, with no package.json', async () => {
    const root = await copy('dotnet');
    const { code, stdout, stderr } = await run(root);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    const out = join(root, 'showroom');
    expect(stdout).toBe(`Built the showroom of Numbers.Core into ${out}\n`);
    expect(existsSync(join(out, 'index.html'))).toBe(true);
    // The bundle's shown host information holds the project information read from the project file
    const bundle = (await Promise.all((await readdir(join(out, 'assets'))).map((name) => readFile(join(out, 'assets', name), 'utf8')))).join('\n');
    expect(bundle).toContain('Numbers & figures, formatted');
    expect(bundle).toContain('2.1.0-beta.1');
  });

  it('Copies exactly the linked files into the output folder, at files/<path>', async () => {
    const root = await copy('linked-files');
    const { code, stderr } = await run(root);
    expect(code).toBe(0);
    expect(stderr).toBe(
      [
        'warning: README.md:9: Broken link "missing.txt": nothing at "missing.txt"',
        'warning: README.md:9: Linked file "out/stale.txt" is in the output folder, which `showroom build` empties; it isn\'t copied into the showroom',
        '',
      ].join('\n'),
    );
    const files = join(root, 'out', 'files');
    const copied = (await readdir(files, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
    const paths = copied
      .map((entry) =>
        join(entry.parentPath, entry.name)
          .slice(files.length + 1)
          .split(sep)
          .join('/'),
      )
      .sort();
    expect(paths).toEqual(['Makefile', 'assets/logo.png', 'demo/demo.html', 'notes.txt', 'src/index.ts', 'vendor/data.json']);
    for (const path of paths) {
      expect(await readFile(join(files, path))).toEqual(await readFile(join(root, path)));
    }
    // The earlier build's files are gone, and the bundle's shown host information lists the linked files
    expect(existsSync(join(root, 'out', 'stale.txt'))).toBe(false);
    const bundle = (await Promise.all((await readdir(join(root, 'out', 'assets'))).map((name) => readFile(join(root, 'out', 'assets', name), 'utf8')))).join(
      '\n',
    );
    expect(bundle).toContain('{path:`assets/logo.png`,size:70,text:!1}');
  });

  it("Ships source excerpts: each named file's tab, its excerpt's lines, and its page's copy next to it", async () => {
    // D988: the showcase-excerpts fixture's linked page names other files by its source views
    const root = await copy('showcase-excerpts');
    const { code, stderr } = await run(root);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    const out = join(root, 'showroom');
    for (const path of ['demo/lib.js', 'demo/styles.css', 'demo/notes.txt', 'demo/page.html']) {
      expect(await readFile(join(out, 'files', path))).toEqual(await readFile(join(root, path)));
    }
    // The html showcase adapter copies the named files next to the page, as included files
    expect(await readFile(join(out, 'showcases', 'README.md', '2', 'lib.js'))).toEqual(await readFile(join(root, 'demo', 'lib.js')));
    const bundle = (await Promise.all((await readdir(join(out, 'assets'))).map((name) => readFile(join(out, 'assets', name), 'utf8')))).join('\n');
    const lib = await readFile(join(root, 'demo', 'lib.js'));
    expect(bundle).toContain(`files/demo/lib.js?hash=${getShowcaseFrameHash([{ path: 'demo/lib.js', content: lib }])}`);
    expect(bundle).toMatch(/selectors:`setup\+L12`,lines:\[\{from:3,to:4\},\{from:12,to:12\}\]/);
  });

  it('Builds jsonschema showcases, emitting the shared Mermaid bundle once, where every page reaches it', async () => {
    // See PLAN-P21 D832, D853, D858: one copy of the bundle at mermaid/, each page's import map pointing up to it with its hash
    const root = await copy('showcase-jsonschema');
    const { code, stderr } = await run(root);
    expect(stderr).toBe('');
    expect(code).toBe(0);
    const out = join(root, 'showroom');
    expect((await listMermaidFiles(join(out, 'mermaid')))?.sort()).toEqual((await listMermaidFiles(inject('mermaidDir')))?.sort());
    const hash = await getMermaidHash(inject('mermaidDir'));
    for (const page of [join('README.md', '1'), join('README.md', '6'), join('docs', 'nested.md', '1')]) {
      const folder = join(out, 'showcases', page);
      expect(await readdir(folder)).toEqual(['index.html']);
      const url = /"showroom-mermaid":"([^"]+)"/.exec(await readFile(join(folder, 'index.html'), 'utf8'))![1];
      expect(url).toBe(`${'../'.repeat(page.split(sep).length + 1)}mermaid/${MERMAID_ENTRY_FILE}?hash=${hash}`);
      // Resolved from the page's own folder, it is the bundle's entry point
      expect(existsSync(join(folder, url.split('?')[0]))).toBe(true);
    }
  });

  it('Builds ts showcases into their showcase frames, and writes build warnings without failing', async () => {
    const root = await copy('showcase-ts');
    // A showcase whose build warns, and one shown by its source alone, added to the copy
    await writeFile(join(root, 'demos', 'warning.ts'), "console.log(eval('1 + 1'));\n");
    await writeFile(
      join(root, 'README.md'),
      `${await readFile(join(root, 'README.md'), 'utf8')}\nA [warning](./demos/warning.ts 'showcase=ts').\n\n[Its source](./demos/linked.ts 'showcase=ts block view=source')\n`,
    );
    const { code, stderr } = await run(root);
    expect(stderr).toMatch(/^warning: demos\/warning\.ts:1: Showcase README\.md#4 \(README\.md:\d+\): Use of direct `eval` function/);
    expect(code).toBe(0);

    // The page, and the bundle's chunks and assets next to it, with relative URLs
    const frame = join(root, 'showroom', 'showcases', 'README.md', '1');
    const page = await readFile(join(frame, 'index.html'), 'utf8');
    expect(page).toContain('<div id="root"></div><script type="module" crossorigin src=');
    const assets = await readdir(join(frame, 'assets'));
    expect(assets.map((name) => name.replace(/-[\w-]{8}\./, '.')).sort()).toEqual(['README.css', 'README.showcase-1.js', 'lazy.css', 'lazy.js', 'logo.svg']);
    const entry = assets.find((name) => name.startsWith('README.showcase-1'))!;
    expect(page).toContain(`<script type="module" crossorigin src="./assets/${entry}"></script>`);
    expect(await readFile(join(frame, 'assets', entry), 'utf8')).toContain('`production`');
    expect(await readFile(join(root, 'showroom', 'showcases', 'README.md', '3', 'index.html'), 'utf8')).toContain('src="./assets/linked-');
    // Built and checked, but no view loads its page, so it isn't emitted (D574)
    expect(existsSync(join(root, 'showroom', 'showcases', 'README.md', '5'))).toBe(false);

    // The bundle's shown host information ships each showcase's checks, and the warning, as the published showroom shows it (D587)
    const out = join(root, 'showroom', 'assets');
    const bundle = (await Promise.all((await readdir(out)).map((name) => readFile(join(out, name), 'utf8')))).join('\n');
    expect(bundle).toMatch(/checks:\[[`"']type check[`"']\]/);
    expect(bundle).toMatch(/severity:[`"']warning[`"'],message:[`"']Use of direct `?\\?`?eval/);
  });

  it("Builds react showcases with the host's own React, on an installed fixture's copy", async () => {
    // The installed fixture (with its own React 18 in its node_modules) is copied, as build() writes into it
    const scratch = await createScratchFolder('showcase-react-18-');
    copies.push(scratch);
    await cp(inject('installedFixtures')['showcase-react-18'], scratch.path, { recursive: true });
    const { code, stderr } = await run(scratch.path);
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
    const frame = join(scratch.path, 'showroom', 'showcases', 'README.md', '1');
    expect(await readFile(join(frame, 'index.html'), 'utf8')).toContain('<div id="root"></div><script type="module" crossorigin src=');
    const [entry] = await readdir(join(frame, 'assets'));
    expect(entry).toMatch(/^README\.showcase-1\.tsx\.showroom-mount-[\w-]+\.js$/);
    expect(await readFile(join(frame, 'assets', entry), 'utf8')).toMatch(/[`"]18\.3\.1[`"]/);
  });

  it("Builds angular showcases, compiled ahead of time by the host's Angular, into their showcase frames", async () => {
    const root = await copy('showcase-angular');
    const { code, stderr } = await run(root);
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
    const frame = join(root, 'showroom', 'showcases', 'README.md', '1');
    expect(await readFile(join(frame, 'index.html'), 'utf8')).toContain('<div id="root"></div><script type="module" crossorigin src=');
    const [entry] = await readdir(join(frame, 'assets'));
    expect(entry).toMatch(/^README\.showcase-1\.ts\.showroom-mount-[\w-]+\.js$/);
    const bundle = await readFile(join(frame, 'assets', entry), 'utf8');
    expect(bundle).toContain('host-counter');
    expect(bundle).not.toContain('ngDevMode');
    expect(existsSync(join(root, 'showroom', 'showcases', 'solution', 'README.md', '1', 'index.html'))).toBe(true);
  });

  it('Builds the same showroom with two build workers as with one', { timeout: 180000 }, async () => {
    const serial = await copy('showcase-angular');
    const parallel = await copy('showcase-angular');
    expect(await run(serial, true, inject('appDir'), 1)).toMatchObject({ code: 0, stderr: '' });
    expect(await run(parallel, true, inject('appDir'), 2)).toMatchObject({ code: 0, stderr: '' });
    const built = await readTree(join(parallel, 'showroom'));
    expect(Object.keys(built).length).toBeGreaterThan(10);
    expect(built).toEqual(await readTree(join(serial, 'showroom')));
  });

  it('Builds the same showroom from the build cache the second time, and without it', { timeout: 180000 }, async () => {
    // D1158 in .workflow/SPEC-S22-build-performance.md: the build cache in a cache folder of the test's own
    const cache = await useOwnCacheFolder();
    try {
      const root = await copy('showcase-ts');
      expect(await run(root, true, inject('appDir'), 1, true)).toMatchObject({ code: 0 });
      const first = await readTree(join(root, 'showroom'));
      const entries = await readTree(getBuildCacheFolder(root));
      expect(Object.keys(entries).length).toBeGreaterThan(0);
      expect(await run(root, true, inject('appDir'), 1, true)).toMatchObject({ code: 0 });
      expect(await readTree(join(root, 'showroom'))).toEqual(first);
      expect(await readTree(getBuildCacheFolder(root))).toEqual(entries);
      // Without it, the same showroom
      expect(await run(root)).toMatchObject({ code: 0 });
      expect(await readTree(join(root, 'showroom'))).toEqual(first);
    } finally {
      await cache.restore();
    }
  });

  it("Builds angular showcases with the host's own Angular, on an installed fixture's copy", async () => {
    // The installed fixture (with its own Angular 20 and TypeScript 5.8 in its node_modules) is copied, as build() writes into it
    const scratch = await createScratchFolder('showcase-angular-20-');
    copies.push(scratch);
    await cp(inject('installedFixtures')['showcase-angular-20'], scratch.path, { recursive: true });
    const { code, stderr } = await run(scratch.path);
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
    const assets = join(scratch.path, 'showroom', 'showcases', 'README.md', '1', 'assets');
    const [entry] = await readdir(assets);
    expect(await readFile(join(assets, entry), 'utf8')).toContain('`20.3.35`');
  });

  it('Fails on a type error, placed in the documentation file', async () => {
    // On a copy under node_modules/.cache/, whose own files are judged on their paths relative to its root, never as dependencies (D292)
    const root = await copy('showcase-ts-defaults');
    const { code, stdout, stderr } = await run(root);
    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain("error: README.md:6: Showcase README.md#1 (README.md:5): type check: TS7006: Parameter 'value' implicitly has an 'any' type.\n");
    expect(await readdir(root)).not.toContain('showroom');
  });

  it('Builds recorded showcases into the shown host information, with no showcase frame, and fails on a failed recording', async () => {
    // PLAN-P20 D770: the showcase-recorded fixture's custom showcase adapter records with Node.js in the host copy
    const root = await copy('showcase-recorded');
    const failed = await run(root);
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain('runtime: The recording failed: it exited with code 3\n');
    expect(existsSync(join(root, 'showroom'))).toBe(false);
    await rm(join(root, 'errors'), { recursive: true });
    const { code, stderr } = await run(root);
    expect(stderr).toBe('warning: Showcase adapter "node-run": 6 showcases, stack typescript, project showcase-recorded-host\n');
    expect(code).toBe(0);
    const out = join(root, 'showroom');
    expect(existsSync(join(out, 'showcases'))).toBe(false);
    const bundle = (await Promise.all((await readdir(join(out, 'assets'))).map((name) => readFile(join(out, 'assets', name), 'utf8')))).join('\n');
    expect(bundle).toContain('tmp <run>/tmp');
    expect(bundle).toContain('linked scripts/linked.mjs');
    // The host repository itself is never written to: nothing but the output folder is new
    expect((await readdir(root)).sort()).toEqual(['README.md', 'adapters', 'ignored', 'package.json', 'scripts', 'showroom', 'showroom.json']);
  });

  it('Builds cs showcases with the .NET SDK, their recordings in the shown host information', async () => {
    // PLAN-P20 P20.2: the cs showcase adapter builds file-based apps in the host copy, never in the host repository
    const root = await copy('showcase-cs');
    // Listed before the build, not against a fixed list: an IDE's restore may have left bin/ and obj/ in the fixture (see AGENTS.md › An IDE restoring the fixtures' .NET projects writes bin/ and obj/ into them)
    const project = join(root, 'src', 'Numbers');
    const rootBefore = (await readdir(root)).sort();
    const projectBefore = (await readdir(project)).sort();
    const { code, stderr } = await run(root);
    expect(stderr).toBe("warning: README.md:18: Showcase README.md#2 (README.md:17): CS0219: The variable 'unused' is assigned but its value is never used\n");
    expect(code).toBe(0);
    const out = join(root, 'showroom');
    expect(existsSync(join(out, 'showcases'))).toBe(false);
    const bundle = (await Promise.all((await readdir(join(out, 'assets'))).map((name) => readFile(join(out, 'assets', name), 'utf8')))).join('\n');
    expect(bundle).toContain('thousands 1,234,567');
    expect(bundle).toContain('inside 1,000');
    // The build adds nothing to the host repository but the output folder: no bin/ or obj/, as the build output goes to the run folder
    expect((await readdir(root)).sort()).toEqual([...rootBefore, 'showroom'].sort());
    expect((await readdir(project)).sort()).toEqual(projectBefore);
  });

  it('Leaves the output folder untouched when a showcase does not build', async () => {
    const root = await copy('showcase-build-errors');
    await mkdir(join(root, 'showroom'));
    await writeFile(join(root, 'showroom', OUTPUT_FOLDER_MARKER), OUTPUT_FOLDER_MARKER_CONTENT);
    await writeFile(join(root, 'showroom', 'old.txt'), 'an earlier build');
    const { code, stdout, stderr } = await run(root);
    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('error: README.md:7: Showcase README.md#1 (README.md:5): Unexpected token\n');
    expect(stderr).toContain(
      'error: README.md:12: Showcase README.md#2 (README.md:12): Showcase adapter "throwing" failed to build the showcase: build broke\n',
    );
    expect((await readdir(join(root, 'showroom'))).sort()).toEqual([OUTPUT_FOLDER_MARKER, 'old.txt']);
  });

  it("Stops at an unmarked output folder before any showcase adapter's build", async () => {
    const root = await copy('showcase-frames');
    // The copy's custom showcase adapter leaves a file behind when it builds
    const adapter = join(root, 'adapters', 'assets.js');
    const source = await readFile(adapter, 'utf8');
    await writeFile(
      adapter,
      `import { writeFileSync } from 'node:fs';\n${source.replace('build: async ({ showcase, options }) => ({', "build: async ({ root, showcase, options }) => (writeFileSync(root + '/built.txt', ''), {")}`,
    );
    await mkdir(join(root, 'showroom'));
    await writeFile(join(root, 'showroom', 'keep.txt'), 'not a build');
    const { code, stderr } = await run(root);
    expect(code).toBe(1);
    expect(stderr).toMatch(/^error: Output folder "showroom" is not empty/);
    expect(existsSync(join(root, 'built.txt'))).toBe(false);
    expect(await readdir(join(root, 'showroom'))).toEqual(['keep.txt']);
  });
});
