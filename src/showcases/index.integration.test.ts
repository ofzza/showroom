/**
 * Integration tests of the showcase builds: buildShowcases() on fixture host repositories, with real showcase adapters
 */

import { existsSync } from 'node:fs';
import { appendFile, cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { threadId } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { getBuildCacheFolder } from '../build-cache/index.js';
import type { ShowcaseRecording } from '../adapters/showcase/index.js';
import { check } from '../cli/check/index.js';
import { readConfiguration } from '../configuration/index.js';
import { getFrameScript } from '../frame/index.js';
import { copyFixture, createScratchFolder, FIXTURES, SCRATCH_ROOT, useOwnCacheFolder } from '../testing/index.js';
import { createRunSession } from '../host-copy/index.js';
import { getCacheFolder } from '../processes/index.js';
import {
  buildShowcases,
  getBuildWorkerModule,
  getLiveBuildWorkerCount,
  getShowcaseFrameUrl,
  isShowcaseFrameDiskFile,
  type BuildShowcasesOptions,
  type BuildShowcasesResult,
} from './index.js';

/**
 * Checks a fixture, then builds its showcases
 * @param name Name of the fixture
 * @param options The run's mode, frames folder, served frames and build workers
 * @returns The outcome of buildShowcases()
 */
async function _build(
  name: string,
  options: Pick<BuildShowcasesOptions, 'mode' | 'framesFolder' | 'servedFrames' | 'workers' | 'workerModule' | 'cache'> = {},
) {
  return _buildAt(join(FIXTURES, name), options);
}

/**
 * Checks a host repository, then builds its showcases
 * @param root Its root
 * @param options The run's mode, frames folder, served frames, build workers and build cache
 * @returns The outcome of buildShowcases()
 */
async function _buildAt(
  root: string,
  options: Pick<BuildShowcasesOptions, 'mode' | 'framesFolder' | 'servedFrames' | 'workers' | 'workerModule' | 'cache'> = {},
) {
  const name = root;
  const { host } = await check(root, { trust: true });
  const { configuration } = await readConfiguration(root);
  if (!host || !configuration) throw new Error(`The fixture "${name}" doesn't pass the check`);
  return buildShowcases({ root, host, configuration, trust: true, ...options });
}

/**
 * Gets a run's outcome in a form that compares maps by their order too, file contents given as bytes as plain `Uint8Array`s (a build worker or the
 * build cache passes a `Buffer` back as one), and each showcase frame's reads sorted (Vite loads a showcase's modules concurrently, so their order
 * varies from one build to the next, serial or not)
 * @param result The outcome of buildShowcases()
 * @returns The outcome, each map as its entries
 */
function _entries(result: BuildShowcasesResult) {
  return Object.fromEntries(
    Object.entries({
      ...result,
      frames: new Map(
        [...result.frames].map(([id, frame]) => [
          id,
          {
            ...frame,
            reads: [...frame.reads].sort(),
            files: frame.files.map((file) => (file.content instanceof Uint8Array ? { ...file, content: Uint8Array.from(file.content) } : file)),
          },
        ]),
      ),
    }).map(([key, value]) => [key, value instanceof Map ? [...value.entries()] : value]),
  );
}

describe('showcases (integration)', () => {
  // Builds the showcases of the `showcase-frames` fixture (html pages, a fragment including its folder's virtual file, a linked page including its
  // stylesheet, a named virtual file and a named showcase next to each, and a custom showcase adapter's page with assets) and of the `showcase-build-errors` fixture (a custom
  // showcase adapter failing with errors, one throwing, one returning an invalid result, a showcase that builds, one whose check fails beside its
  // files, and one naming a check it doesn't list), and of the `showcase-ts` fixture in development mode, its source maps kept on disk in a scratch
  // folder. The fixtures are only read; the build's temporary folder is in the project's own OS temp folder.

  it('Builds every showcase frame, with the frame script in its page', async () => {
    const { frames, errors, issues, watched } = await _build('showcase-frames');
    expect(issues).toEqual([]);
    expect(errors.size).toBe(0);
    expect([...frames.keys()]).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'README.md#4', 'docs/my notes #1.md#1']);
    const script = `<script>${getFrameScript()}</script>`;

    // A code block showcase's page, the script after its head
    const page = frames.get('README.md#1')!;
    expect(page).toMatchObject({ folder: 'showcases/README.md/1', page: 'index.html', reads: ['README.md'] });
    expect(page.files).toEqual([
      {
        path: 'index.html',
        content: `<!doctype html>\n<html><head><meta charset="utf-8">${script}<title>Page</title></head><body><p>A page</p></body></html>`,
      },
      { path: 'fragment.js', content: "document.querySelector('.fragment').textContent += ', with a virtual file';" },
      { path: 'extra.html', content: '<p>A named showcase</p>' },
    ]);

    // A fragment, wrapped
    expect(frames.get('README.md#2')!.files[0].content).toContain(`<head><meta charset="utf-8">${script}<meta name="viewport"`);
    expect(frames.get('README.md#2')!.files[0].content).toContain('<body><p class="fragment">A fragment</p><script src="./fragment.js"></script></body>');
    // Including the named virtual file of its own folder copies it once
    expect(frames.get('README.md#2')!.files.map((file) => file.path)).toEqual(['index.html', 'fragment.js', 'extra.html']);
    // A named showcase's own frame holds it under its name too (D521, .workflow/SPEC-S12-showcase-views.md)
    expect(frames.get('README.md#4')!.files.map((file) => file.path)).toEqual(['index.html', 'fragment.js', 'extra.html']);

    // A linked page, after its own charset, with its included stylesheet next to it, as it sits next to the page on disk
    const linked = frames.get('README.md#3')!;
    expect(linked.reads).toEqual(['demos/page.html', 'README.md', 'demos/page.css']);
    expect(linked.files.map((file) => file.path)).toEqual(['index.html', 'fragment.js', 'extra.html', 'page.css']);
    expect(linked.files[0].content).toContain(`<meta charset="utf-8" />${script}`);

    // A custom showcase adapter's page given as bytes, with its assets
    const custom = frames.get('docs/my notes #1.md#1')!;
    expect(custom.folder).toBe('showcases/docs/my notes #1.md/1');
    expect(custom.reads).toEqual(['demos/widget.txt']);
    expect(custom.files.map((file) => file.path)).toEqual(['index.html', 'assets/style.css', 'assets/pixel.gif']);
    expect(custom.files[0].content).toContain(`<head><meta charset="utf-8">${script}<link`);
    expect(custom.files[0].content).toContain('Widget ✓');
    expect(custom.files[2].content).toBeInstanceOf(Uint8Array);

    // The files to watch, sorted: the custom showcase adapter module, the included files and the reads
    expect(watched).toEqual(['README.md', 'adapters/assets.js', 'demos/page.css', 'demos/page.html', 'demos/widget.txt']);
  });

  it("Reports every build issue by showcase, where it is in the documentation, with its check, and keeps the files beside a check's errors", async () => {
    const { frames, errors, warnings, shownIssues, checks, issues } = await _build('showcase-build-errors');
    expect(issues).toEqual([]);
    // A check's errors leave its files usable (D508, .workflow/SPEC-S12-showcase-views.md)
    expect([...frames.keys()]).toEqual(['README.md#4', 'README.md#5']);
    expect(Object.fromEntries(checks)).toEqual({
      'README.md#1': [],
      'README.md#2': [],
      'README.md#3': [],
      'README.md#4': [],
      'README.md#5': ['lint'],
      'README.md#6': [],
    });
    expect(warnings).toEqual([
      { severity: 'warning', message: 'Showcase README.md#5 (README.md:30): lint: Long line', path: 'README.md', line: 30, check: 'lint' },
    ]);
    expect(Object.fromEntries(errors)).toEqual({
      'README.md#1': [
        { severity: 'error', message: 'Showcase README.md#1 (README.md:5): Unexpected token', path: 'README.md', line: 7 },
        { severity: 'error', message: 'Showcase README.md#1 (README.md:5): Something went wrong', path: 'README.md', line: 5 },
        { severity: 'error', message: 'Showcase README.md#1 (README.md:5): Not here', path: 'README.md', line: 5 },
        { severity: 'error', message: 'Showcase README.md#1 (README.md:5): Widget broke', path: 'src/widget.js', line: 2 },
      ],
      'README.md#2': [
        {
          severity: 'error',
          message: 'Showcase README.md#2 (README.md:12): Showcase adapter "throwing" failed to build the showcase: build broke',
          path: 'README.md',
          line: 12,
        },
      ],
      'README.md#3': [
        {
          severity: 'error',
          message:
            'Showcase README.md#3 (README.md:18): Showcase adapter "invalid" returned an invalid build result: the page "missing.html" is not among the files',
          path: 'README.md',
          line: 18,
        },
      ],
      'README.md#5': [{ severity: 'error', message: 'Showcase README.md#5 (README.md:30): lint: Unused variable', path: 'README.md', line: 31, check: 'lint' }],
      'README.md#6': [
        {
          severity: 'error',
          message:
            'Showcase README.md#6 (README.md:36): Showcase adapter "checked" returned an invalid build result: an issue names the check "lint", which "checks" doesn\'t list',
          path: 'README.md',
          line: 36,
        },
      ],
    });
    // The issues the showroom shows: the showcase adapter's own messages, each in its own file, and an issue placed in no valid file at the entry
    // point, with no line (D584, .workflow/PLAN-P15.5-status-marks.md)
    expect(Object.fromEntries(shownIssues)).toEqual({
      'README.md#1': [
        { severity: 'error', message: 'Unexpected token', path: 'README.showcase-1.js', line: 2 },
        { severity: 'error', message: 'Something went wrong', path: 'README.showcase-1.js' },
        { severity: 'error', message: 'Not here', path: 'README.showcase-1.js' },
        { severity: 'error', message: 'Widget broke', path: 'src/widget.js', line: 2 },
      ],
      'README.md#2': [{ severity: 'error', message: 'Showcase adapter "throwing" failed to build the showcase: build broke', path: 'README.showcase-2.js' }],
      'README.md#3': [
        {
          severity: 'error',
          message: 'Showcase adapter "invalid" returned an invalid build result: the page "missing.html" is not among the files',
          path: 'README.showcase-3.js',
        },
      ],
      'README.md#4': [],
      'README.md#5': [
        { severity: 'error', message: 'Unused variable', path: 'README.showcase-5.js', line: 1, check: 'lint' },
        { severity: 'warning', message: 'Long line', path: 'README.showcase-5.js', check: 'lint' },
      ],
      'README.md#6': [
        {
          severity: 'error',
          message: 'Showcase adapter "checked" returned an invalid build result: an issue names the check "lint", which "checks" doesn\'t list',
          path: 'README.showcase-6.js',
        },
      ],
    });
  });

  it('Keeps every file on disk when given a folder for them, with the same URLs and bytes as in memory', async () => {
    // D1186, D1213 (.workflow/PLAN-P39-temporary-folders-and-serve-memory.md): serve's frames hold no file in memory, and a frame's URL doesn't
    // depend on where its files are
    const scratch = await createScratchFolder();
    try {
      const inMemory = await _build('showcase-ts', { mode: 'development' });
      const onDisk = await _build('showcase-ts', { mode: 'development', framesFolder: scratch.path });
      expect([...onDisk.frames.keys()]).toEqual([...inMemory.frames.keys()]);
      for (const [id, frame] of onDisk.frames) {
        const memory = inMemory.frames.get(id)!;
        expect(getShowcaseFrameUrl(frame)).toBe(getShowcaseFrameUrl(memory));
        expect(frame.files.map((file) => file.path)).toEqual(memory.files.map((file) => file.path));
        for (const file of frame.files) {
          if (!isShowcaseFrameDiskFile(file)) throw new Error(`${file.path} is in memory`);
          expect(file.disk.startsWith(scratch.path)).toBe(true);
          const content = memory.files.find((candidate) => candidate.path === file.path)!.content;
          expect(new Uint8Array(await readFile(file.disk))).toEqual(typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content!));
        }
      }
      // Without the folder, every file stays in memory
      expect([...inMemory.frames.values()].flatMap((frame) => frame.files).some(isShowcaseFrameDiskFile)).toBe(false);
    } finally {
      await scratch.remove();
    }
  });

  it("Reuses a served frame's files for a frame built with the same content, writing only a changed showcase's", async () => {
    // D1326 (.workflow/PLAN-P46-reused-frames.md): serve's next run writes nothing for unchanged frames, whose URLs stay the same
    const host = await copyFixture('showcase-ts');
    const scratch = await createScratchFolder();
    try {
      const first = await _buildAt(host.path, { mode: 'development', framesFolder: join(scratch.path, 'a') });
      const again = await _buildAt(host.path, { mode: 'development', framesFolder: join(scratch.path, 'b'), servedFrames: first.frames });
      expect(existsSync(join(scratch.path, 'b'))).toBe(false);
      expect([...again.frames.keys()]).toEqual([...first.frames.keys()]);
      for (const [id, frame] of again.frames) {
        expect(frame.files).toEqual(first.frames.get(id)!.files);
        expect(getShowcaseFrameUrl(frame)).toBe(getShowcaseFrameUrl(first.frames.get(id)!));
      }
      // A changed showcase's frame is written anew, in the run's own folder; the others still reuse the first run's
      await appendFile(join(host.path, 'demos', 'linked.ts'), '\n// changed\n');
      const changed = await _buildAt(host.path, { mode: 'development', framesFolder: join(scratch.path, 'c'), servedFrames: again.frames });
      const written = [...changed.frames].filter(([, frame]) =>
        frame.files.some((file) => isShowcaseFrameDiskFile(file) && file.disk.startsWith(join(scratch.path, 'c'))),
      );
      expect(written.map(([id]) => id)).toEqual(['README.md#3']);
      expect(getShowcaseFrameUrl(changed.frames.get('README.md#3')!)).not.toBe(getShowcaseFrameUrl(first.frames.get('README.md#3')!));
      for (const [id, frame] of changed.frames) if (id !== 'README.md#3') expect(frame.files).toEqual(first.frames.get(id)!.files);
    } finally {
      await scratch.remove();
      await host.remove();
    }
  });

  it('Leaves nothing in the OS temp folder, nor its run folder in the cache folder', async () => {
    // D1182 (.workflow/PLAN-P39-temporary-folders-and-serve-memory.md): its scratch folders are in its run folder, removed whole as it made no Vite
    // folder (D1214). Both folders are the test's own: the tier's are shared with the other test files, which may be building at the same moment.
    expect(tmpdir()).toBe(join(SCRATCH_ROOT, 'tmp-integration'));
    const scratch = await createScratchFolder('tmp-');
    const cache = await useOwnCacheFolder();
    const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
    Object.assign(process.env, { TMPDIR: scratch.path, TMP: scratch.path, TEMP: scratch.path });
    try {
      expect(tmpdir()).toBe(scratch.path);
      await _build('showcase-frames');
      expect(await readdir(scratch.path)).toEqual([]);
      expect((await readdir(getCacheFolder()).catch(() => [])).filter((name) => name.startsWith('run-'))).toEqual([]);
    } finally {
      await cache.restore();
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await scratch.remove();
    }
  });

  describe('Aborted runs', () => {
    // Builds a scratch host repository whose custom showcase adapter `waiting` holds each build until the test releases it (through `globalThis`,
    // as custom showcase adapters load in-process), so serve's abort (D1009, D1012 in .workflow/PLAN-P31-serve-runs.md) lands at a known point.

    /**
     * Represents the gate the `waiting` showcase adapter holds its builds at
     */
    interface Gate {
      started: string[];
      closed: number;
      release: () => void;
      wait: () => Promise<void>;
    }

    /**
     * Writes the scratch host repository, with two showcases of the `waiting` showcase adapter, and checks it
     * @param root Its root
     * @returns What buildShowcases() needs of it
     */
    async function _waitingHost(root: string) {
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'waiting-host', type: 'module' }));
      await writeFile(
        join(root, 'showroom.json'),
        JSON.stringify({ stack: 'typescript', project: { sourceRoot: '.' }, customShowcaseAdapters: { waiting: './waiting.js' } }),
      );
      await writeFile(join(root, 'README.md'), "# Waiting\n\n[A](a.txt 'showcase=waiting')\n\n[B](b.txt 'showcase=waiting')\n");
      await writeFile(join(root, 'a.txt'), 'a');
      await writeFile(join(root, 'b.txt'), 'b');
      await writeFile(
        join(root, 'waiting.js'),
        [
          'export default () => ({',
          '  validate: () => ({ options: {}, errors: [] }),',
          '  build: async ({ showcase }) => {',
          '    globalThis.__showroomGate.started.push(showcase.entry);',
          '    await globalThis.__showroomGate.wait();',
          "    return { page: 'index.html', files: [{ path: 'index.html', content: showcase.entry }], reads: [showcase.entry] };",
          '  },',
          '  close: () => {',
          '    if (globalThis.__showroomGate) globalThis.__showroomGate.closed++;',
          '  },',
          '});',
        ].join('\n'),
      );
      const { host, issues } = await check(root, { trust: true });
      const { configuration } = await readConfiguration(root);
      if (!host || !configuration) throw new Error(`The scratch host doesn't pass the check: ${JSON.stringify(issues)}`);
      return { root, host, configuration, trust: true };
    }

    /**
     * Installs a fresh gate on `globalThis`
     * @returns The gate
     */
    function _gate(): Gate {
      let release = () => undefined as void;
      const gate: Gate = {
        started: [],
        closed: 0,
        release: () => release(),
        wait: () => new Promise((done) => (release = done)),
      };
      (globalThis as Record<string, unknown>).__showroomGate = gate;
      return gate;
    }

    it('Stops before the next showcase once aborted, closes the showcase adapters, removes its temporary folder, and rejects with the reason', async () => {
      const scratch = await createScratchFolder('aborted-');
      const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
      try {
        const options = await _waitingHost(scratch.path);
        const temporary = await createScratchFolder('aborted-tmp-');
        Object.assign(process.env, { TMPDIR: temporary.path, TMP: temporary.path, TEMP: temporary.path });
        try {
          const gate = _gate();
          const controller = new AbortController();
          const building = buildShowcases({ ...options, signal: controller.signal });
          await vi.waitFor(() => expect(gate.started).toEqual(['a.txt']));
          controller.abort('changed');
          gate.release();
          await expect(building).rejects.toBe('changed');
          expect(gate.started).toEqual(['a.txt']);
          expect(gate.closed).toBe(1);
          expect(await readdir(temporary.path)).toEqual([]);
        } finally {
          await temporary.remove();
        }
      } finally {
        for (const [name, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
        delete (globalThis as Record<string, unknown>).__showroomGate;
        await scratch.remove();
      }
    });

    it('Rejects even when the showcase it was aborted during is the last one, and builds nothing once aborted already', async () => {
      const scratch = await createScratchFolder('aborted-');
      try {
        const options = await _waitingHost(scratch.path);
        const gate = _gate();
        const controller = new AbortController();
        const last = buildShowcases({ ...options, host: { ...options.host, showcases: options.host.showcases.slice(1) }, signal: controller.signal });
        await vi.waitFor(() => expect(gate.started).toEqual(['b.txt']));
        controller.abort('changed');
        gate.release();
        await expect(last).rejects.toBe('changed');
        await expect(buildShowcases({ ...options, signal: controller.signal })).rejects.toBe('changed');
        expect(gate.started).toEqual(['b.txt']);
      } finally {
        delete (globalThis as Record<string, unknown>).__showroomGate;
        await scratch.remove();
      }
    });
  });

  describe('Build workers', () => {
    // Builds fixtures with two build workers, running the compiled build worker module from the compiled showroom (`inject('appDir')`, D1168 in
    // .workflow/PLAN-P38-build-performance.md), against the outcome with one, built by group on the main thread (D1223, D1224 in
    // .workflow/PLAN-P41-main-thread-groups.md); and scratch host repositories whose custom showcase adapters
    // report the thread they build in, return a result that can't be cloned, fail to close, or hold a build until a file exists (as a build worker
    // shares no `globalThis` with the test), so an abort lands at a known point.

    const workerModule = () => getBuildWorkerModule(inject('appDir'));

    for (const name of ['showcase-frames', 'showcase-ts', 'showcase-angular']) {
      it(`Builds the ${name} fixture with two build workers as with one`, { timeout: 180000 }, async () => {
        const serial = await _build(name);
        const parallel = await _build(name, { workers: 2, workerModule: workerModule() });
        expect(_entries(parallel)).toEqual(_entries(serial));
        expect(getLiveBuildWorkerCount()).toBe(0);
      });
    }

    /**
     * Writes a scratch host repository with custom showcase adapters, and checks it
     * @param root Its root
     * @param readme Its README.md
     * @param adapters The custom showcase adapter modules, by name, each its source
     * @param files Other files, by path, each its content
     * @returns What buildShowcases() needs of it
     */
    async function _scratchHost(root: string, readme: string, adapters: Record<string, string>, files: Record<string, string>) {
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'workers-host', type: 'module' }));
      await writeFile(
        join(root, 'showroom.json'),
        JSON.stringify({
          stack: 'typescript',
          project: { sourceRoot: '.' },
          customShowcaseAdapters: Object.fromEntries(Object.keys(adapters).map((name) => [name, `./${name}.js`])),
        }),
      );
      await writeFile(join(root, 'README.md'), readme);
      for (const [name, source] of Object.entries(adapters)) await writeFile(join(root, `${name}.js`), source);
      for (const [path, content] of Object.entries(files)) await writeFile(join(root, path), content);
      const { host, issues } = await check(root, { trust: true });
      const { configuration } = await readConfiguration(root);
      if (!host || !configuration) throw new Error(`The scratch host doesn't pass the check: ${JSON.stringify(issues)}`);
      return { root, host, configuration, trust: true, workerModule: workerModule() };
    }

    it("Builds a custom showcase adapter's showcases in a build worker, passing back what can't be cloned as an invalid result, and reports a close error once", async () => {
      const scratch = await createScratchFolder('workers-');
      try {
        const options = await _scratchHost(
          scratch.path,
          "# Workers\n\n[A](a.txt 'showcase=thread')\n\n[Odd](odd.txt 'showcase=thread')\n\n```html showcase\n<p>Page</p>\n```\n",
          {
            thread: [
              "import { threadId } from 'node:worker_threads';",
              'export default () => ({',
              '  validate: () => ({ options: {}, errors: [] }),',
              '  build: async ({ showcase }) => ({',
              "    page: 'index.html',",
              '    files: [{ path: "index.html", content: String(threadId) }],',
              '    reads: [showcase.entry],',
              "    ...(showcase.entry === 'odd.txt' ? { issues: [{ severity: 'warning', message: 'odd', extra: () => 1 }] } : {}),",
              '  }),',
              '  close: () => {',
              "    if (process.env.SHOWROOM_TEST_FAIL_CLOSE) throw new Error('nope');",
              '  },',
              '});',
            ].join('\n'),
          },
          { 'a.txt': 'a', 'odd.txt': 'odd' },
        );
        // Only this run's showcase adapters fail to close, not the check's
        process.env.SHOWROOM_TEST_FAIL_CLOSE = '1';
        const { frames, errors, issues } = await buildShowcases({ ...options, workers: 2 }).finally(() => delete process.env.SHOWROOM_TEST_FAIL_CLOSE);
        // Built in a build worker, never on the main thread
        const page = frames.get('README.md#1')!.files[0].content as string;
        expect(page.endsWith(`</script>${threadId}`)).toBe(false);
        expect(page).toMatch(/<\/script>[1-9]\d*$/);
        expect(frames.has('README.md#3')).toBe(true);
        expect(errors.get('README.md#2')).toEqual([
          expect.objectContaining({
            message: expect.stringMatching(
              /^Showcase README\.md#2 \(README\.md:\d+\): Showcase adapter "thread" returned an invalid build result: it can't be passed back from its build worker: /,
            ),
          }),
        ]);
        // Its factory ran on the main thread and in the build worker, and both failed to close
        expect(issues).toEqual([{ severity: 'error', message: 'Showcase adapter "thread" failed to close: nope' }]);
        expect(getLiveBuildWorkerCount()).toBe(0);
      } finally {
        await scratch.remove();
      }
    });

    it("Builds by group on the main thread with one build worker, largest first, finishing in the showcases' order", async () => {
      // D1223, D1224 (.workflow/PLAN-P41-main-thread-groups.md): the groups of a build worker, built in-process; a custom showcase adapter is one
      // object for the run, closed at its end. Each records what happens to it in a log at the root.
      const scratch = await createScratchFolder('groups-');
      try {
        const adapter = (name: string) =>
          [
            "import { appendFileSync } from 'node:fs';",
            "import { join } from 'node:path';",
            "import { threadId } from 'node:worker_threads';",
            `const log = (root, line) => appendFileSync(join(root, 'log.txt'), line + '\\n');`,
            'export default () => {',
            '  let root;',
            '  return {',
            '    validate: () => ({ options: {}, errors: [] }),',
            '    build: async (request) => {',
            '      root = request.root;',
            `      log(root, '${name} ' + request.showcase.entry);`,
            "      return { page: 'index.html', files: [{ path: 'index.html', content: String(threadId) }], reads: [request.showcase.entry] };",
            '    },',
            `    close: () => root && log(root, 'close ${name}'),`,
            '  };',
            '};',
          ].join('\n');
        const options = await _scratchHost(
          scratch.path,
          "# Groups\n\n[1](b1.txt 'showcase=beta')\n\n[2](a1.txt 'showcase=alpha')\n\n[3](b2.txt 'showcase=beta')\n\n[4](a2.txt 'showcase=alpha')\n\n[5](a3.txt 'showcase=alpha')\n",
          { alpha: adapter('alpha'), beta: adapter('beta') },
          { 'a1.txt': '', 'a2.txt': '', 'a3.txt': '', 'b1.txt': '', 'b2.txt': '' },
        );
        const { frames, errors } = await buildShowcases({ ...options, workers: 1 });
        expect(errors.size).toBe(0);
        expect((await readFile(join(scratch.path, 'log.txt'), 'utf8')).split('\n').filter(Boolean)).toEqual([
          'alpha a1.txt',
          'alpha a2.txt',
          'alpha a3.txt',
          'beta b1.txt',
          'beta b2.txt',
          'close alpha',
          'close beta',
        ]);
        expect([...frames.keys()]).toEqual(['README.md#1', 'README.md#2', 'README.md#3', 'README.md#4', 'README.md#5']);
        // Built on the main thread
        expect((frames.get('README.md#1')!.files.at(-1)!.content as string).endsWith(`</script>${threadId}`)).toBe(true);
      } finally {
        await scratch.remove();
      }
    });

    it('Stops every build worker before its next showcase once aborted, waits for them, and rejects with the reason', async () => {
      const scratch = await createScratchFolder('workers-aborted-');
      try {
        const options = await _scratchHost(
          scratch.path,
          "# Held\n\n[A](a.txt 'showcase=held')\n\n[B](b.txt 'showcase=held')\n\n```html showcase\n<p>Page</p>\n```\n",
          {
            held: [
              "import { existsSync } from 'node:fs';",
              "import { writeFile } from 'node:fs/promises';",
              "import { join } from 'node:path';",
              'export default () => ({',
              '  validate: () => ({ options: {}, errors: [] }),',
              '  build: async ({ root, showcase }) => {',
              "    await writeFile(join(root, `started-${showcase.entry}`), '');",
              "    while (!existsSync(join(root, 'release'))) await new Promise((done) => setTimeout(done, 20));",
              "    return { page: 'index.html', files: [{ path: 'index.html', content: showcase.entry }], reads: [showcase.entry] };",
              '  },',
              '});',
            ].join('\n'),
          },
          { 'a.txt': 'a', 'b.txt': 'b' },
        );
        const controller = new AbortController();
        const building = buildShowcases({ ...options, workers: 2, signal: controller.signal });
        await vi.waitFor(() => expect(existsSync(join(scratch.path, 'started-a.txt'))).toBe(true), { timeout: 30000 });
        controller.abort('changed');
        await writeFile(join(scratch.path, 'release'), '');
        await expect(building).rejects.toBe('changed');
        expect(existsSync(join(scratch.path, 'started-b.txt'))).toBe(false);
        expect(getLiveBuildWorkerCount()).toBe(0);
      } finally {
        await scratch.remove();
      }
    });

    it('Fails the showcases of a build worker that never starts', async () => {
      const { errors, frames } = await _build('showcase-frames', { workers: 2, workerModule: new URL('file:///nowhere/main.js') });
      expect(frames.size).toBe(0);
      expect(
        [...errors.values()].flat().every(({ message }) => /failed to build the showcase: (its build worker stopped|no build worker was left)/.test(message)),
      ).toBe(true);
      expect(getLiveBuildWorkerCount()).toBe(0);
    });
  });

  describe('Recorded showcases', () => {
    // Builds the `showcase-recorded` fixture, whose custom showcase adapter `node-run` records .mjs showcases with Node.js in the host copy (PLAN-P20
    // D770): passing ones in README.md (the environment and the host copy, closed standard input, a linked showcase, a child outliving its parent, the
    // output caps), failing ones in errors/failing.md (standard error, an exit code, an uncaught exception, the time limit). Built once, with
    // a secret in showroom's own environment that never reaches a recording.

    let built: BuildShowcasesResult;
    const recording = (id: string): ShowcaseRecording => built.recordings.get(id)!;
    const texts = (id: string) => recording(id).lines.map((line) => line.text);

    beforeAll(async () => {
      process.env.SHOWROOM_TEST_SECRET = 'secret';
      try {
        built = await _build('showcase-recorded');
      } finally {
        delete process.env.SHOWROOM_TEST_SECRET;
      }
    });

    it('Records each showcase in the host copy, with its cleaned environment, its paths made relative', () => {
      expect(built.issues).toEqual([]);
      expect(built.frames.size).toBe(0);
      expect(texts('README.md#1')).toEqual([
        'hello',
        'cwd .',
        'tmp <run>/tmp',
        'data <run>/data',
        'own own',
        'secret none',
        'home set',
        'ignored false',
        'virtual true',
      ]);
      expect(recording('README.md#1')).toMatchObject({ dropped: 0, exitCode: 0 });
      expect(built.checks.get('README.md#1')).toEqual(['syntax', 'runtime']);
      expect(built.shownIssues.get('README.md#1')).toEqual([]);
      expect(texts('README.md#2')).toEqual(['stdin closed']);
      expect(texts('README.md#3')).toEqual(['linked scripts/linked.mjs']);
      expect(built.watched).toEqual(expect.arrayContaining(['README.md', 'adapters/node-run.js', 'errors/failing.md', 'scripts/linked.mjs']));
    });

    it('Kills a child outliving its showcase', async () => {
      const pid = Number(texts('README.md#4')[0].replace('child ', ''));
      expect(pid).toBeGreaterThan(0);
      expect(() => process.kill(pid, 0)).toThrow();
    });

    it('Keeps the newest lines, cutting a long one, and leaves out what passes the output cap', () => {
      expect(recording('README.md#5')).toMatchObject({ dropped: 173, exitCode: 0 });
      expect(texts('README.md#5')[0]).toBe('line 174');
      expect(texts('README.md#5').at(-1)).toBe(`${'x'.repeat(10000)}… (10000 more characters)`);
      expect(texts('README.md#5')).toHaveLength(128);
      expect(recording('README.md#6')).toMatchObject({
        cut: true,
        exitCode: 0,
        lines: [{ level: 'log', text: expect.stringMatching(/^y{10000}… \(\d+ more characters\)$/) }],
      });
    });

    it('Fails a recording with a runtime error: standard error, an exit code, an uncaught exception, the time limit', () => {
      const runtime = (id: string) =>
        built.shownIssues
          .get(id)!
          .filter((issue) => issue.check === 'runtime')
          .map((issue) => issue.message);
      expect(recording('errors/failing.md#1').lines).toEqual([
        { level: 'log', text: 'before' },
        { level: 'error', text: 'oops' },
      ]);
      expect(runtime('errors/failing.md#1')).toEqual(['The recording failed: it wrote 1 line to standard error: "oops"']);
      expect(runtime('errors/failing.md#2')).toEqual(['The recording failed: it exited with code 3']);
      expect(recording('errors/failing.md#3').exitCode).toBe(1);
      // The stack trace names the showcase by its root-relative path, never the host copy's
      expect(texts('errors/failing.md#3').some((text) => text.includes('errors/failing.showcase-3.mjs:1'))).toBe(true);
      expect(texts('errors/failing.md#3').some((text) => text.includes('/copy/') || text.includes(SCRATCH_ROOT))).toBe(false);
      expect(recording('errors/failing.md#4')).toMatchObject({ timedOut: true, timeLimit: 2000, lines: [{ level: 'log', text: 'waiting' }] });
      expect(runtime('errors/failing.md#4')).toEqual(['The recording failed: it stopped after the 2 s time limit']);
      expect(built.errors.get('errors/failing.md#4')).toEqual([expect.objectContaining({ severity: 'error', path: 'errors/failing.md', check: 'runtime' })]);
      for (const id of ['errors/failing.md#1', 'errors/failing.md#4']) expect(built.checks.get(id)).toEqual(['syntax', 'runtime']);
      // A build step's failure: an error of the build itself, with no recording
      expect(built.recordings.has('errors/failing.md#5')).toBe(false);
      expect(built.checks.get('errors/failing.md#5')).toEqual([]);
      expect(built.shownIssues.get('errors/failing.md#5')).toEqual([
        { severity: 'error', message: expect.stringContaining('SyntaxError'), path: 'errors/failing.showcase-5.mjs' },
      ]);
    });

    it('Keeps a given run session across runs, removed by its owner alone', async () => {
      // In a cache folder of its own, as the tier's other test files make run folders in theirs at the same moment; a build without a session
      // removing its own is "Leaves nothing in the OS temp folder, nor its run folder in the cache folder"
      const cache = await useOwnCacheFolder();
      const root = join(FIXTURES, 'showcase-recorded');
      const { host } = await check(root, { trust: true });
      const { configuration } = await readConfiguration(root);
      const session = createRunSession();
      try {
        const first = await buildShowcases({
          root,
          host: { ...host!, showcases: host!.showcases.slice(0, 1) },
          configuration: configuration!,
          trust: true,
          session,
        });
        expect(first.recordings.size).toBe(1);
        const folder = await session.getFolder();
        expect(await readdir(join(folder, 'copy'))).toEqual(expect.arrayContaining(['README.md', 'README.showcase-1.mjs', 'adapters', 'scripts']));
        expect(await readdir(join(folder, 'copy'))).not.toContain('ignored');
        const second = await buildShowcases({
          root,
          host: { ...host!, showcases: host!.showcases.slice(0, 1) },
          configuration: configuration!,
          trust: true,
          session,
        });
        expect(second.recordings.size).toBe(1);
        expect(await session.getFolder()).toBe(folder);
        expect(await readdir(join(folder, 'showcases'))).toHaveLength(1);
        expect(await readdir(getCacheFolder())).toEqual([basename(folder)]);
      } finally {
        await session.dispose();
        const left = await readdir(getCacheFolder());
        await cache.restore();
        expect(left).toEqual([]);
      }
    });
  });
  describe('Build cache', () => {
    // Builds fixtures, and scratch copies of them, twice or more with the build cache on, in a cache folder of this file's own (D1158 in
    // .workflow/SPEC-S22-build-performance.md), telling hits from builds by its entries' files: a hit rewrites none.

    let cache: Awaited<ReturnType<typeof useOwnCacheFolder>>;
    beforeAll(async () => {
      cache = await useOwnCacheFolder();
    });
    afterAll(async () => {
      await cache.restore();
    });

    /**
     * Gets the entries of a host repository's build cache in a mode, each with its file's modification time
     * @param root The host repository's root
     * @param mode The mode
     * @returns The modification times, by file name
     */
    const times = async (root: string, mode = 'production'): Promise<Record<string, number>> => {
      const folder = join(getBuildCacheFolder(root), mode);
      const names = await readdir(folder).catch(() => [] as string[]);
      return Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await stat(join(folder, name))).mtimeMs] as const)));
    };

    /**
     * Waits long enough for a file changed next to be newer than a run started before
     * @returns Once waited
     */
    const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

    it("Builds showcase-ts from the build cache the second time, as the first, with build workers too, and in serve's mode", { timeout: 180000 }, async () => {
      const root = join(FIXTURES, 'showcase-ts');
      const first = await _build('showcase-ts', { cache: true });
      const stored = await times(root);
      expect(Object.keys(stored)).toHaveLength(first.frames.size);
      expect(_entries(await _build('showcase-ts', { cache: true }))).toEqual(_entries(first));
      expect(_entries(await _build('showcase-ts', { cache: true, workers: 2, workerModule: getBuildWorkerModule(inject('appDir')) }))).toEqual(_entries(first));
      expect(await times(root)).toEqual(stored);

      // serve's mode keeps an entries' generation of its own, its showcase frames' files written into each run's folder
      const scratch = await createScratchFolder();
      try {
        const cold = await _build('showcase-ts', { cache: true, mode: 'development', framesFolder: join(scratch.path, 'a') });
        const warm = await _build('showcase-ts', { cache: true, mode: 'development', framesFolder: join(scratch.path, 'b') });
        expect(await times(root)).toEqual(stored);
        expect(Object.keys(await times(root, 'development'))).toHaveLength(cold.frames.size);
        expect(warm.watched).toEqual(cold.watched);
        expect([...warm.frames.values()].flatMap((frame) => frame.files).filter(isShowcaseFrameDiskFile).length).toBeGreaterThan(0);
        for (const [id, frame] of warm.frames) {
          expect(getShowcaseFrameUrl(frame)).toBe(getShowcaseFrameUrl(cold.frames.get(id)!));
          for (const file of frame.files.filter(isShowcaseFrameDiskFile)) {
            expect(file.disk.startsWith(join(scratch.path, 'b'))).toBe(true);
            expect(await readFile(file.disk)).toEqual(await readFile(file.disk.replace(join(scratch.path, 'b'), join(scratch.path, 'a'))));
          }
        }
      } finally {
        await scratch.remove();
      }
    });

    it('Builds again only the showcases whose read files changed, and those reading a tsconfig extending one above the root', { timeout: 180000 }, async () => {
      // The host repository in a folder of a scratch folder, its tsconfig extending one above its root (D1161 in .workflow/SPEC-S22-build-performance.md)
      const scratch = await createScratchFolder('cache-host-');
      try {
        const root = join(scratch.path, 'host');
        await cp(join(FIXTURES, 'showcase-ts'), root, { recursive: true });
        const tsconfig = JSON.parse(await readFile(join(root, 'tsconfig.json'), 'utf8')) as Record<string, unknown>;
        await writeFile(join(scratch.path, 'tsconfig.base.json'), JSON.stringify({ compilerOptions: { strict: true } }));
        await writeFile(join(root, 'tsconfig.json'), JSON.stringify({ ...tsconfig, extends: '../tsconfig.base.json' }));
        await settle();
        const first = await _buildAt(root, { cache: true });
        const stored = await times(root);
        expect(Object.keys(stored)).toHaveLength(first.frames.size);
        const lazy = [...first.frames.values()].filter((frame) => frame.reads.includes('lazy.css')).length;
        expect(lazy).toBeGreaterThan(0);
        expect(lazy).toBeLessThan(first.frames.size);

        await appendFile(join(root, 'lazy.css'), '\n.changed { color: red; }\n');
        await settle();
        const second = await _buildAt(root, { cache: true });
        const rebuilt = await times(root);
        expect(Object.keys(rebuilt).filter((name) => rebuilt[name] !== stored[name])).toHaveLength(lazy);
        expect(JSON.stringify(_entries(second))).toContain('.changed');

        await writeFile(join(scratch.path, 'tsconfig.base.json'), JSON.stringify({ compilerOptions: { strict: true, noImplicitOverride: true } }));
        await settle();
        await _buildAt(root, { cache: true });
        const third = await times(root);
        const typeChecked = [...second.frames.values()].filter((frame) => frame.reads.includes('tsconfig.json')).length;
        expect(typeChecked).toBeGreaterThan(0);
        expect(Object.keys(third).filter((name) => third[name] !== rebuilt[name])).toHaveLength(typeChecked);
      } finally {
        await scratch.remove();
      }
    });

    it("Never caches a custom showcase adapter's showcases or recorded ones, nor anything without the option", { timeout: 120000 }, async () => {
      // Four html showcases, and a custom showcase adapter's
      await _build('showcase-frames', { cache: true });
      expect(Object.keys(await times(join(FIXTURES, 'showcase-frames')))).toHaveLength(4);
      await _build('showcase-recorded', { cache: true });
      expect(await times(join(FIXTURES, 'showcase-recorded'))).toEqual({});
      await _build('showcase-jsonschema');
      expect(await times(join(FIXTURES, 'showcase-jsonschema'))).toEqual({});
    });

    // D1173: every cacheable showcase adapter's reads are complete. Each file no showcase read is changed so that a build reading it would differ
    // (a module logging, a rule, a comment in a page); a cached run then rewrites no entry, and equals an uncached one.
    for (const name of ['showcase-ts', 'showcase-react', 'showcase-angular', 'showcase-frames', 'showcase-jsonschema']) {
      it(`Reads every file a showcase of ${name} depends on`, { timeout: 240000 }, async () => {
        const scratch = await copyFixture(name);
        try {
          const first = await _buildAt(scratch.path, { cache: true });
          expect(first.frames.size).toBeGreaterThan(0);
          const read = new Set([...first.frames.values()].flatMap((frame) => frame.reads));
          const log = "\nconsole.log('cache probe');\n";
          const probes: Record<string, string> = {
            '.ts': log,
            '.tsx': log,
            '.jsx': log,
            '.js': log,
            '.mjs': log,
            '.css': '\n.cache-probe { color: red; }\n',
            '.html': '\n<!-- probe -->\n',
          };
          for (const entry of await readdir(scratch.path, { recursive: true, withFileTypes: true })) {
            const path = join(entry.parentPath, entry.name)
              .slice(scratch.path.length + 1)
              .split('\\')
              .join('/');
            const probe = probes[extname(entry.name)];
            if (!entry.isFile() || !probe || path.split('/').includes('node_modules') || path.endsWith('.d.ts') || read.has(path)) continue;
            await appendFile(join(scratch.path, path), probe);
          }
          const stored = await times(scratch.path);
          await settle();
          const cached = await _buildAt(scratch.path, { cache: true });
          expect(await times(scratch.path)).toEqual(stored);
          expect(_entries(cached)).toEqual(_entries(await _buildAt(scratch.path)));
        } finally {
          await scratch.remove();
        }
      });
    }
  });

  describe('Targets', () => {
    // Builds scratch host repositories whose custom showcase adapter echoes its request's targets into its page, beside an html showcase, in a cache
    // folder of this group's own; the `showcase-targets` fixture's ts showcases in both modes, and with two build workers; and a copy of
    // `showcase-angular` with old JavaScript targets (D1254 in .workflow/PLAN-P42-targets.md).

    let cache: Awaited<ReturnType<typeof useOwnCacheFolder>>;
    beforeAll(async () => {
      cache = await useOwnCacheFolder();
    });
    afterAll(async () => {
      await cache.restore();
    });

    /**
     * Writes a scratch host repository with an `echo` custom showcase adapter putting its request's targets into its page, and checks it
     * @param root Its root
     * @param targets showroom.json's `targets`
     * @param files Its files, by path, each its content, documentation files among them
     * @returns What buildShowcases() needs of it
     */
    async function _targetsHost(root: string, targets: object, files: Record<string, string>) {
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'targets-host', type: 'module' }));
      await writeFile(
        join(root, 'showroom.json'),
        JSON.stringify({ stack: 'typescript', project: { sourceRoot: '.' }, customShowcaseAdapters: { echo: './echo.js' }, targets }),
      );
      await writeFile(
        join(root, 'echo.js'),
        [
          'export default () => ({',
          '  validate: () => ({ options: {}, errors: [] }),',
          "  build: async ({ showcase, targets }) => ({ page: 'index.html', files: [{ path: 'index.html', content: JSON.stringify(targets) }], reads: [showcase.entry] }),",
          '});',
        ].join('\n'),
      );
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), content);
      }
      const { host, issues } = await check(root, { trust: true });
      const { configuration } = await readConfiguration(root);
      if (!host || !configuration) throw new Error(`The scratch host doesn't pass the check: ${JSON.stringify(issues)}`);
      return { root, host, configuration, trust: true };
    }

    /**
     * Gets the targets an `echo` showcase was built with, from its page
     * @param result The outcome of buildShowcases()
     * @param id The showcase's id
     * @returns The targets
     */
    const echoed = (result: BuildShowcasesResult, id: string) => {
      const page = result.frames.get(id)!.files[0].content as string;
      return JSON.parse(page.slice(page.lastIndexOf('</script>') + '</script>'.length)) as unknown;
    };

    it('Gives every showcase its targets, fails those under a broken config, watching it, and warns once per source and key, from the build cache too', async () => {
      const scratch = await createScratchFolder('targets-host-');
      try {
        const page = "[Page](page.html 'showcase=html')\n";
        const options = await _targetsHost(
          scratch.path,
          { css: 'chrome 120', js: 'op_mini all' },
          {
            'README.md': `# Targets\n\n[A](a.txt 'showcase=echo')\n\n${page}`,
            'docs/README.md': `# Docs\n\n[A](a.txt 'showcase=echo')\n\n${page}`,
            'docs/.browserslistrc': 'firefox 120\n',
            'broken/README.md': `# Broken\n\n[A](a.txt 'showcase=echo')\n\n${page}`,
            'broken/.browserslistrc': 'chrome 9999\n',
            'other/README.md': `# Other\n\n[A](a.txt 'showcase=echo')\n`,
            ...Object.fromEntries(
              ['', 'docs/', 'broken/', 'other/'].flatMap((folder) => [
                [`${folder}a.txt`, 'a'],
                [`${folder}page.html`, '<p>Page</p>'],
              ]),
            ),
          },
        );
        // op_mini can't be targeted by Vite: showroom.json's js falls back to its default, warned once, whichever showcases use it
        const warning = {
          severity: 'warning',
          message: 'The JavaScript targets resolve to no browser Vite can target, so the default applies: op_mini all',
          path: 'showroom.json',
        };
        for (const run of [1, 2]) {
          const result = await buildShowcases({ ...options, cache: true });
          const list = (browsers: string[], queries: string[], source: string) => ({ browsers, queries, source });
          expect(echoed(result, 'README.md#1')).toEqual({ css: list(['chrome 120'], ['chrome 120'], 'showroom.json') });
          expect(echoed(result, 'other/README.md#1')).toEqual(echoed(result, 'README.md#1'));
          const nested = list(['firefox 120'], ['firefox 120'], 'docs/.browserslistrc');
          expect(echoed(result, 'docs/README.md#1')).toEqual({ js: nested, css: nested });
          // Every showcase gets its targets, whatever its showcase adapter: the html ones too, from the build cache in the second run
          expect(result.frames.has('README.md#2')).toBe(true);
          expect(result.frames.has('docs/README.md#2')).toBe(true);
          for (const id of ['broken/README.md#1', 'broken/README.md#2']) {
            expect(result.frames.has(id)).toBe(false);
            expect(result.errors.get(id)).toEqual([
              expect.objectContaining({
                message: expect.stringMatching(/: broken\/\.browserslistrc: the JavaScript targets can't be resolved: Unknown version 9999 of chrome/),
              }),
            ]);
          }
          expect(result.watched).toEqual(expect.arrayContaining(['broken/.browserslistrc', 'docs/.browserslistrc']));
          expect(result.issues).toEqual([warning]);
          expect(result.warnings).toEqual([]);
          if (run === 1) expect(await readdir(join(getBuildCacheFolder(scratch.path), 'production'))).toHaveLength(2);
        }
      } finally {
        await scratch.remove();
      }
    });

    /**
     * Gets a showcase frame's JavaScript and CSS files' contents, source maps and its page left out
     * @param result The outcome of buildShowcases()
     * @param id The showcase's id
     * @returns Its scripts and its stylesheets, each joined
     */
    const code = (result: BuildShowcasesResult, id: string) => {
      const files = result.frames.get(id)!.files.filter((file) => !file.path.endsWith('.map'));
      const of = (extension: string) =>
        files
          .filter((file) => file.path.endsWith(extension))
          .map((file) => String(file.content))
          .join('\n');
      return { js: of('.js'), css: of('.css') };
    };

    for (const mode of ['production', 'development'] as const) {
      it(`Builds showcase-targets in ${mode} mode for its targets: its CSS of every kind and its JavaScript lowered alike, a nested config winning`, async () => {
        const result = await _build('showcase-targets', { mode });
        expect([...result.errors]).toEqual([]);
        expect(result.issues).toEqual([]);
        // The root's: package.json's chrome 70 lowering `??`, showroom.json's safari 15 lowering light-dark() in a stylesheet, a CSS module and
        // `?inline` CSS (inside the JavaScript)
        const root = code(result, 'README.md#1');
        expect(root.js).not.toContain('??');
        expect(root.js).toContain('--lightningcss-light');
        expect(root.js).not.toContain('light-dark(');
        expect(root.css).toContain('--lightningcss-light');
        expect(root.css).not.toContain('light-dark(');
        // docs/.browserslistrc's chrome 130 for both keys: nothing lowered
        const nested = code(result, 'docs/README.md#1');
        expect(nested.js).toContain('??');
        expect(nested.css).toContain('light-dark(');
        expect(nested.css).not.toContain('--lightningcss-light');
        expect(result.watched).toEqual(expect.arrayContaining(['package.json', 'docs/.browserslistrc']));
      });
    }

    it('Builds showcase-targets with two build workers as with one', async () => {
      const serial = await _build('showcase-targets');
      const parallel = await _build('showcase-targets', { workers: 2, workerModule: getBuildWorkerModule(inject('appDir')) });
      expect(_entries(parallel)).toEqual(_entries(serial));
    });

    it("Lowers an angular showcase's JavaScript for its targets (D1254 in .workflow/PLAN-P42-targets.md)", { timeout: 180000 }, async () => {
      const scratch = await copyFixture('showcase-angular');
      try {
        const configuration = JSON.parse(await readFile(join(scratch.path, 'showroom.json'), 'utf8')) as Record<string, unknown>;
        await writeFile(join(scratch.path, 'showroom.json'), JSON.stringify({ ...configuration, targets: { js: 'chrome 70' } }));
        await appendFile(join(scratch.path, 'demos', 'badge-demo.ts'), "\nconsole.log((globalThis as { probe?: string }).probe ?? 'TARGETS_PROBE');\n");
        const result = await _buildAt(scratch.path);
        expect([...result.errors]).toEqual([]);
        const { js } = code(result, 'README.md#2');
        expect(js).toContain('TARGETS_PROBE');
        expect(js).not.toContain('??');
      } finally {
        await scratch.remove();
      }
    });
  });
});
