/**
 * Tests of `showroom serve`
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import ignore from 'ignore';
import { existsSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CheckIssue, CheckResult } from '../check/index.js';
import type { HostInformation, LinkedFile } from '../../host/index.js';
import { getShowcaseFrameFolder, type ShowcaseFrame } from '../../showcases/index.js';
import { getViewName } from '../../markdown/index.js';
import { createScratchFolder } from '../../testing/index.js';
import { getShownHostInformation } from '../../vite/index.js';
import type { ShownHostInformation, ShownIssue } from '../../app/host/index.js';
import {
  ISSUES_EVENT,
  READY_EVENT,
  MAX_WATCH_DELAY,
  RUN_EVENT,
  SHOWCASES_EVENT,
  createHostWatcher,
  createReadyHandler,
  getUnusedFramesFolders,
  removeUnusedFrameFiles,
  createIgnored,
  getWatchTargets,
  getRestartWarnings,
  getTrustNotices,
  getShownChange,
  runBuild,
  serve,
  type HostWatcherOptions,
  type RunState,
  type ServedState,
} from './index.js';

/**
 * Gets the path of a fixture host repository
 * @param name Name of the fixture
 * @returns Path of the fixture's root
 */
function _fixture(name: string): string {
  return fileURLToPath(new URL(`../../../test/fixtures/${name}`, import.meta.url));
}

/**
 * Creates host information with one README
 * @param content Content of the README
 * @param code Code file index
 * @param showcases Number of showcases in the README
 * @returns The host information
 */
function _host(content: string, code: string[] = [], showcases = 0): HostInformation {
  return {
    project: { name: 'p' },
    documentation: [{ path: 'README.md', kind: 'readme', extension: '.md', content }],
    code,
    showcases: Array.from({ length: showcases }, (_, index) => ({
      id: `README.md#${index + 1}`,
      documentation: 'README.md',
      line: index + 1,
      offset: index * 10,
      kind: 'link' as const,
      display: 'inline' as const,
      adapter: 'html',
      entry: 'a.html',
      include: [],
      tabs: [{ kind: 'source' }],
      views: ['demo'],
    })),
    virtualFiles: [],
    linkedFiles: [],
  };
}

/**
 * Creates a fake build, building every showcase into a showcase frame whose page holds the given text
 * @param page Text of every showcase frame's page
 * @param failing Ids of the showcases that don't build
 * @param watched The files to watch it gives
 * @param typeErrors Ids of the showcases that build, but whose type check fails
 * @returns The fake build
 */
function _build(page: string, failing: string[] = [], watched: string[] = [], typeErrors: string[] = []): HostWatcherOptions['build'] {
  return async (host) => {
    const frames = new Map<string, ShowcaseFrame>();
    const errors = new Map<string, CheckIssue[]>();
    const checks = new Map<string, string[]>();
    const shownIssues = new Map<string, ShownIssue[]>();
    for (const showcase of host.showcases) {
      const typeError = typeErrors.includes(showcase.id);
      checks.set(showcase.id, typeError ? ['type check'] : []);
      shownIssues.set(showcase.id, []);
      if (failing.includes(showcase.id) || typeError) {
        const check = typeError ? { check: 'type check' } : {};
        errors.set(showcase.id, [{ severity: 'error', message: `${showcase.id} broke`, path: 'README.md', line: showcase.line, ...check }]);
        shownIssues.set(showcase.id, [{ severity: 'error', message: 'broke', path: showcase.entry, ...check }]);
      }
      if (!failing.includes(showcase.id)) {
        frames.set(showcase.id, { folder: getShowcaseFrameFolder(showcase), page: 'index.html', files: [{ path: 'index.html', content: page }], reads: [] });
      }
    }
    return { frames, recordings: new Map(), errors, warnings: [], shownIssues, checks, issues: [], watched };
  };
}

/**
 * Creates a fake build that waits, as a long showcase build does, until it is released (building as _build() does) or its signal is aborted (then
 * rejecting with its reason, as buildShowcases() does)
 * @param page Text of every showcase frame's page, once released
 * @returns The fake build, the signals of its calls, and a function releasing the latest call
 */
function _waitingBuild(page = 'second') {
  const signals: AbortSignal[] = [];
  let release: () => void = () => undefined;
  const build: HostWatcherOptions['build'] = (host, signal) =>
    new Promise((done, fail) => {
      signals.push(signal!);
      signal!.addEventListener('abort', () => fail(signal!.reason));
      release = () => void _build(page)(host).then(done);
    });
  return { build, signals, release: () => release() };
}

/**
 * Gets the state `serve` starts with, as its first run leaves it
 * @param host Host information of the first check
 * @param build The first build
 * @returns The state
 */
async function _initial(host: HostInformation, build: HostWatcherOptions['build'] = _build('first')): Promise<ServedState> {
  const built = await runBuild(host, build, new Map());
  return {
    host: getShownHostInformation(host, { frames: built.frames, ...built.shown, trusted: true }),
    frames: built.frames,
    shown: built.shown,
    issues: built.issues,
    watched: built.watched,
  };
}

/**
 * Creates a host watcher with fakes, recording what it does
 * @param initial The state of the first run
 * @param results Results the fake check returns, one per call (the last one repeated)
 * @param options Options to override
 * @returns The watcher, and the record of its reloads, events (the run state's apart, in `runs`), output, checks, and the order of what it updated
 */
function _watcher(initial: ServedState, results: CheckResult[], options: Partial<HostWatcherOptions> = {}) {
  const record = { reloads: 0, events: [] as [string, unknown][], runs: [] as boolean[], stdout: '', stderr: '', checks: 0, order: [] as string[] };
  const watcher = createHostWatcher({
    initial,
    check: async () => results[Math.min(record.checks++, results.length - 1)],
    build: _build('first'),
    trusted: true,
    readMatcher: async () => ignore().add('vendor/'),
    target: {
      reload: () => {
        record.reloads++;
        record.order.push('reload');
      },
      send: (event, data) => {
        record.order.push(event);
        // The run state's events are recorded on their own, so the other tests see only the updates
        if (event === RUN_EVENT) record.runs.push((data as RunState).running);
        else record.events.push([event, data]);
      },
    },
    output: { stdout: (text) => (record.stdout += text), stderr: (text) => (record.stderr += text) },
    ...options,
  });
  return { watcher, record };
}

describe('cli/serve', () => {
  // Tests serve's parts without starting a server (see AGENTS.md › Testing): the watcher's `ignored` function, what a build serves, and
  // the decisions of the host watcher (a full reload, or custom events), with a fake check, a fake build and a fake reload target. serve() itself is
  // only run here where its first check fails, before it starts anything; the `serve` tier runs it.

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('createIgnored', () => {
    // Which paths the dev server's watcher skips, through the ignore matcher, with paths absolute or relative to the current directory.

    const root = join(process.cwd(), 'host');
    const ignored = createIgnored(root, () => ignore().add(['vendor/', '*.log']));

    it('Ignores what the matcher ignores, as files and as folders', () => {
      expect(ignored(join(root, 'debug.log'))).toBe(true);
      expect(ignored(join(root, 'vendor'))).toBe(true);
      expect(ignored(join(root, 'vendor', 'README.md'))).toBe(true);
      expect(ignored(join('host', 'vendor'))).toBe(true);
    });

    it('Watches everything else', () => {
      expect(ignored(join(root, 'README.md'))).toBe(false);
      expect(ignored(join(root, 'docs'))).toBe(false);
    });

    it('Never ignores the root itself, or paths outside it', () => {
      // The dev server's watcher also watches the showroom's own folder, outside the host repository
      expect(ignored(root)).toBe(false);
      expect(ignored(join(process.cwd(), 'vendor'))).toBe(false);
      expect(ignored(join(process.cwd(), 'elsewhere', 'debug.log'))).toBe(false);
    });

    it('Ignores nothing without a matcher', () => {
      expect(createIgnored(root, () => undefined)(join(root, 'debug.log'))).toBe(false);
    });

    it('Uses the latest matcher', () => {
      let matcher = ignore().add('a/');
      const latest = createIgnored(root, () => matcher);
      expect(latest(join(root, 'a'))).toBe(true);
      matcher = ignore().add('b/');
      expect(latest(join(root, 'a'))).toBe(false);
      expect(latest(join(root, 'b'))).toBe(true);
    });

    it('Watches the files to watch, and the folders leading to them, under ignored folders', () => {
      let watched = ['vendor/lib/index.js', 'build.log'];
      const withWatched = createIgnored(
        root,
        () => ignore().add(['vendor/', '*.log']),
        () => watched,
      );
      expect(withWatched(join(root, 'vendor'))).toBe(false);
      expect(withWatched(join(root, 'vendor', 'lib'))).toBe(false);
      expect(withWatched(join(root, 'vendor', 'lib', 'index.js'))).toBe(false);
      expect(withWatched(join(root, 'build.log'))).toBe(false);
      // Their neighbours stay ignored, and a path only sharing a prefix isn't a folder leading to one
      expect(withWatched(join(root, 'vendor', 'lib', 'other.js'))).toBe(true);
      expect(withWatched(join(root, 'vendor', 'li'))).toBe(true);
      expect(withWatched(join(root, 'debug.log'))).toBe(true);
      // The latest files to watch apply
      watched = [];
      expect(withWatched(join(root, 'vendor'))).toBe(true);
    });
  });

  describe('getWatchTargets', () => {
    // What serve adds to the dev server's watcher for the files to watch under ignored paths.

    it('Adds the topmost ignored folder holding each file to watch, or the file itself', () => {
      const matcher = ignore().add(['dist/', 'vendor/', '*.gen.ts', 'docs/out/']);
      expect(
        getWatchTargets(['dist/index.js', 'dist/sub/a.js', 'vendor/lib/x.js', 'src/types.gen.ts', 'docs/out/a/b.js', 'README.md', 'src/a.ts'], matcher),
      ).toEqual(['dist', 'docs/out', 'src/types.gen.ts', 'vendor']);
      expect(getWatchTargets(['dist/index.js'], undefined)).toEqual([]);
    });
  });

  describe('runBuild', () => {
    // The showcase frames serve hands out after a build, each showcase's checks and issues, and the files to watch.

    it("Serves the showcase frames that built, a type check's errors or not, with each showcase's checks and issues", async () => {
      // A showcase whose check fails is served with its files; one that doesn't build has no showcase frame (D584)
      const host = _host('x', [], 3);
      const built = await runBuild(host, _build('ok', ['README.md#2'], [], ['README.md#3']), new Map());
      expect([...built.frames.keys()]).toEqual(['README.md#1', 'README.md#3']);
      expect(built.frames.get('README.md#3')!.files[0].content).toBe('ok');
      expect(Object.fromEntries(built.shown.checks!)).toEqual({ 'README.md#1': [], 'README.md#2': [], 'README.md#3': ['type check'] });
      expect(built.shown.shownIssues!.get('README.md#3')).toEqual([{ severity: 'error', message: 'broke', path: 'a.html', check: 'type check' }]);
      expect(built.issues.map(({ message }) => message)).toEqual(['README.md#2 broke', 'README.md#3 broke']);
    });

    it('Keeps the last showcase frames, checks, issues and files to watch, with an issue, when the build throws', async () => {
      const previous = new Map([['README.md#1', { folder: 'showcases/README.md/1', page: 'index.html', files: [], reads: [] }]]);
      const shown = { checks: new Map([['README.md#1', ['type check']]]) };
      const built = await runBuild(_host('x', [], 1), () => Promise.reject(new Error('no configuration')), previous, ['dist/index.js'], shown);
      expect(built.frames).toBe(previous);
      expect(built.shown).toBe(shown);
      expect(built.watched).toEqual(['dist/index.js']);
      expect(built.issues).toEqual([{ severity: 'error', message: 'The showcases failed to build: no configuration' }]);
    });

    it('Passes the signal on to the build, and rethrows whatever it throws once the signal is aborted', async () => {
      // D1009: an aborted run changes nothing, so its rejection must never become the "failed to build" issue, whatever its reason is
      const controller = new AbortController();
      const { build, signals } = _waitingBuild();
      const built = runBuild(_host('x', [], 1), build, new Map(), [], {}, controller.signal);
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      expect(signals[0]).toBe(controller.signal);
      controller.abort('changed');
      await expect(built).rejects.toBe('changed');
      await expect(runBuild(_host('x', [], 1), () => Promise.reject(new Error('other')), new Map(), [], {}, controller.signal)).rejects.toThrow('other');
    });

    it("Watches the linked files along with the showcases' reads, whether the build passes or throws", async () => {
      const host = { ..._host('x', [], 1), linkedFiles: [{ path: 'vendor/data.json', size: 2, text: true }] };
      expect((await runBuild(host, _build('ok', [], ['dist/a.js', 'vendor/data.json']), new Map())).watched).toEqual(['dist/a.js', 'vendor/data.json']);
      const thrown = await runBuild(host, () => Promise.reject(new Error('no configuration')), new Map(), ['dist/index.js']);
      expect(thrown.watched).toEqual(['dist/index.js', 'vendor/data.json']);
    });
  });

  describe('getShownChange', () => {
    // What a change of the shown host information needs: nothing, the showcases' updates (their showcase frames, tabs, checks and issues), or a full
    // reload.

    const shown = (content: string, urls: string[], linkedFiles: LinkedFile[] = [], tabUrl = 'files/a.css?hash=00000001'): ShownHostInformation => ({
      project: { name: 'p' },
      documentation: _host(content).documentation,
      showcases: urls.map((url, index) => ({
        id: `README.md#${index + 1}`,
        documentation: 'README.md',
        offset: index,
        display: 'block' as const,
        views: ['demo' as const],
        markdown: '',
        entryTab: 0,
        checks: [],
        issues: [],
        buildMark: true,
        tabs: [{ label: 'a.css', path: 'a.css', language: 'css', source: { kind: 'file' as const, url: tabUrl, text: true } }],
        url,
      })),
      virtualFiles: [],
      linkedFiles,
      trusted: true,
    });

    it('Needs nothing when nothing changed', () => {
      expect(getShownChange(shown('a', ['u1']), shown('a', ['u1']))).toBe('none');
    });

    it("Reloads when a documentation file's embeds change", () => {
      const embedding = shown('a', ['u1']);
      embedding.documentation = embedding.documentation.map((file) => ({ ...file, embeds: [{ path: 'docs/a.md', line: 1, offset: 0 }] }));
      expect(getShownChange(shown('a', ['u1']), embedding)).toBe('reload');
    });

    it('Needs only the showcase frames when only their URLs changed', () => {
      expect(getShownChange(shown('a', ['u1', 'u2']), shown('a', ['u1', 'u3']))).toBe('showcases');
    });

    it('Needs only the tabs when only their URLs changed', () => {
      // A changed included file that no showcase frame uses changes no showcase frame's hash (D406)
      expect(getShownChange(shown('a', ['u1']), shown('a', ['u1'], [], 'files/a.css?hash=00000002'))).toBe('showcases');
      expect(getShownChange(shown('a', ['u1']), shown('a', ['u1'], [], 'files/b.css?hash=00000001'))).toBe('reload');
    });

    it('Needs only the showcases when only their checks, issues or build status mark changed', () => {
      // A showcase that stops building, or builds again, changes only its URL, its build status mark and its issues (D586)
      const next = shown('a', ['u1']);
      const issue = { severity: 'error' as const, message: 'broke', path: 'a.html' };
      const update = (change: object) => ({ ...next, showcases: [{ ...next.showcases[0], ...change }] });
      expect(getShownChange(shown('a', ['u1']), update({ checks: ['type check'] }))).toBe('showcases');
      expect(getShownChange(shown('a', ['u1']), update({ issues: [issue] }))).toBe('showcases');
      expect(getShownChange(shown('a', ['u1']), update({ url: undefined, issues: [issue], buildMark: false }))).toBe('showcases');
      // A new recording too (PLAN-P20 D790 C1)
      expect(getShownChange(shown('a', ['u1']), update({ url: undefined, recording: { lines: [], dropped: 0, exitCode: 0 } }))).toBe('showcases');
    });

    it('Reloads when a showcase opts into overlays, out of them, or changes its overlay setting', () => {
      // The `overlay` key changes its showcase frame's URL (`overlay=<setting>`, D923 in .workflow/PLAN-P25-overlay-overhang.md, D1068 in
      // .workflow/PLAN-P35-overlay-setting.md), so it is loaded again
      const next = shown('a', ['u1']);
      const opted = { ...next, showcases: [{ ...next.showcases[0], overlay: 'auto' }] };
      expect(getShownChange(next, opted)).toBe('reload');
      expect(getShownChange(opted, next)).toBe('reload');
      expect(getShownChange(opted, { ...next, showcases: [{ ...next.showcases[0], overlay: '.cdk-overlay-popover' }] })).toBe('reload');
    });

    it('Needs a full reload when anything else changed', () => {
      expect(getShownChange(shown('a', ['u1']), shown('b', ['u1']))).toBe('reload');
      expect(getShownChange(shown('a', ['u1']), shown('a', ['u1', 'u2']))).toBe('reload');
      expect(getShownChange(shown('a', ['u1']), { ...shown('a', ['u1']), project: { name: 'q' } })).toBe('reload');
      expect(getShownChange(shown('a', ['u1']), shown('a', ['u1'], [{ path: 'a.ts', size: 1, text: true }]))).toBe('reload');
      expect(getShownChange(shown('a', ['u1']), { ...shown('a', ['u1']), navigation: [{ kind: 'page', label: 'Home', path: '' }] })).toBe('reload');
      // The styling, an image's hash among it (D1268 in PLAN-P43-styling.md)
      const styled = (styling: ShownHostInformation['styling']) => ({ ...shown('a', ['u1']), styling });
      expect(getShownChange(shown('a', ['u1']), styled({ navigationWidth: '20rem' }))).toBe('reload');
      expect(getShownChange(styled({ favicon: 'files/a.svg?hash=00000001' }), styled({ favicon: 'files/a.svg?hash=00000001' }))).toBe('none');
      expect(getShownChange(styled({ favicon: 'files/a.svg?hash=00000001' }), styled({ favicon: 'files/a.svg?hash=00000002' }))).toBe('reload');
      // A showcase's views, or a shown virtual file
      const next = shown('a', ['u1']);
      expect(getShownChange(shown('a', ['u1']), { ...next, showcases: [{ ...next.showcases[0], views: [{ kind: 'source', path: 'a.html' }] }] })).toBe(
        'reload',
      );
      // An excerpt's lines, moved by an edit of its file (D982)
      const excerpt = (from: number) => ({
        ...next,
        showcases: [
          { ...next.showcases[0], views: [{ kind: 'source' as const, path: 'a.html', excerpt: { selectors: 'demo', lines: [{ from, to: from }] } }] },
        ],
      });
      expect(getShownChange(excerpt(2), excerpt(2))).toBe('none');
      expect(getShownChange(excerpt(2), excerpt(3))).toBe('reload');
      const file = {
        path: 'a.css',
        documentation: 'README.md',
        offset: 0,
        views: ['none' as const],
        markdown: '```css showcase file=a.css view=none\n```',
        content: '',
      };
      expect(getShownChange(shown('a', ['u1']), { ...next, virtualFiles: [file] })).toBe('reload');
    });
  });

  describe('getRestartWarnings', () => {
    // The warning of a session that started without trust, nobody asked, once its host repository has a showcase (D753 in
    // .workflow/SPEC-S14-trust.md).

    it('Warns to restart with --trust once there is a showcase, unless trusted', () => {
      expect(getRestartWarnings({ passed: true, trusted: false, host: _host('a', [], 1), issues: [] })).toEqual([
        { severity: 'warning', message: 'Showcases were added since `showroom serve` started without trust; restart it with --trust to build them' },
      ]);
      expect(getRestartWarnings({ passed: true, trusted: false, host: _host('a'), issues: [] })).toEqual([]);
      expect(getRestartWarnings({ passed: true, trusted: true, host: _host('a', [], 1), issues: [] })).toEqual([]);
      expect(getRestartWarnings({ passed: false, trusted: false, issues: [] })).toEqual([]);
    });
  });

  describe('getTrustNotices', () => {
    // The notices of a trusted session loading a custom showcase adapter module for the first time after its first check (D725 in
    // .workflow/SPEC-S14-trust.md, D765 in .workflow/PLAN-P19-trust.md), on hand-written modules.

    it('Notices each module whose path the session has not loaded, once', () => {
      const loaded = new Set(['/host/a.js']);
      const modules = [
        { name: 'a', path: '/host/a.js' },
        { name: 'b', path: '/host/b.js' },
      ];
      expect(getTrustNotices(loaded, modules)).toBe('notice: Running the custom showcase adapter b (/host/b.js), trusted for this session\n');
      expect(loaded).toEqual(new Set(['/host/a.js', '/host/b.js']));
      // A changed version of a module already loaded has the same path
      expect(getTrustNotices(loaded, modules)).toBe('');
    });

    it('Escapes the control characters of the names and paths', () => {
      expect(getTrustNotices(new Set(), [{ name: 'c', path: '/host/\x1b]0;x\x07.js' }])).toBe(
        'notice: Running the custom showcase adapter c (/host/\\x1b]0;x\\x07.js), trusted for this session\n',
      );
    });
  });

  describe('getUnusedFramesFolders', () => {
    // Which of serve's per-run showcase frames folders no served showcase frame refers to (D956 in .workflow/PLAN-P30-serve-memory.md, D1187 in
    // .workflow/PLAN-P39-temporary-folders-and-serve-memory.md), on hand-written frames.

    it('Keeps the folders a served showcase frame keeps a file in, and gives the others', () => {
      const run1 = join('/cache', 'run-1');
      const run2 = join('/cache', 'run-10');
      const frames = new Map<string, ShowcaseFrame>([
        ['README.md#1', { folder: 'showcases/README.md/1', page: 'index.html', files: [{ path: 'index.html', content: '' }], reads: [] }],
        ['README.md#2', { folder: 'showcases/README.md/2', page: 'index.html', files: [{ path: 'a.js.map', disk: join(run2, 'a.js.map') }], reads: [] }],
      ]);
      // A folder whose name starts another's is still told apart
      expect(getUnusedFramesFolders([run1, run2], frames)).toEqual([run1]);
      expect(getUnusedFramesFolders([run1, run2], new Map())).toEqual([run1, run2]);
    });
  });

  describe('removeUnusedFrameFiles', () => {
    // Removing the frame files no served showcase frame refers to after a run (D1328 in .workflow/PLAN-P46-reused-frames.md), in frames folders
    // written into a scratch folder: a frame reused from an older run's folder keeps its files there, and nothing else of that folder.

    it("Keeps the served frames' files, removes every other file, and a folder with none served whole", async () => {
      const scratch = await createScratchFolder();
      try {
        const [run1, run2, aborted] = ['run-1', 'run-2', 'run-3'].map((name) => join(scratch.path, name));
        const write = async (folder: string, path: string) => {
          const file = join(folder, 'showcases', 'README.md', path);
          await mkdir(join(file, '..'), { recursive: true });
          await writeFile(file, path);
          return file;
        };
        // The first frame reused from run-1, the second rebuilt in run-2; run-3 aborted
        const reused = [await write(run1, '1/index.html'), await write(run1, '1/assets/index.js')];
        await write(run1, '2/index.html');
        const rebuilt = await write(run2, '2/index.html');
        await write(aborted, '1/index.html');
        const frames = new Map<string, ShowcaseFrame>([
          [
            'README.md#1',
            {
              folder: 'showcases/README.md/1',
              page: 'index.html',
              files: reused.map((disk, i) => ({ path: ['index.html', 'assets/index.js'][i], disk })),
              reads: [],
            },
          ],
          ['README.md#2', { folder: 'showcases/README.md/2', page: 'index.html', files: [{ path: 'index.html', disk: rebuilt }], reads: [] }],
        ]);
        expect(await removeUnusedFrameFiles([run1, run2, aborted], frames)).toEqual([aborted]);
        expect(existsSync(aborted)).toBe(false);
        const files = async (folder: string) =>
          (await readdir(folder, { recursive: true, withFileTypes: true }))
            .filter((entry) => entry.isFile())
            .map((entry) => join(entry.parentPath, entry.name));
        expect((await files(run1)).sort()).toEqual([...reused].sort());
        expect(await files(run2)).toEqual([rebuilt]);
        // A folder that is gone already is no error
        expect(await removeUnusedFrameFiles([join(scratch.path, 'run-gone')], new Map())).toEqual([join(scratch.path, 'run-gone')]);
      } finally {
        await scratch.remove();
      }
    });
  });

  describe('createHostWatcher', () => {
    // When the host watcher reloads or sends events, what it writes, and which data, showcase frames, issues and matcher it keeps; the tabs' hashes
    // come from a fake `hashFiles`. Runs aborted by a change, or by close(), are driven with a fake build waiting on its signal (_waitingBuild()).

    it('Shows every showcase as its source, with no showcase frame, without trust', async () => {
      // D753 (.workflow/SPEC-S14-trust.md): the first check's decision holds for every run of the session
      const { watcher } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: false, host: _host('second', [], 1), issues: [] }], {
        trusted: false,
      });
      await watcher.update();
      expect(watcher.getHost().trusted).toBe(false);
      expect(watcher.getHost().showcases.map(({ views, url }) => ({ views: views.map(getViewName), url }))).toEqual([{ views: ['source'], url: undefined }]);
    });

    it('Reloads, with the new data, when the shown host information changed', async () => {
      const { watcher, record } = _watcher(await _initial(_host('first')), [{ passed: true, trusted: true, host: _host('second'), issues: [] }]);
      await watcher.update();
      expect(record.reloads).toBe(1);
      expect(record.events).toEqual([]);
      expect(watcher.getHost().documentation[0].content).toBe('second');
      expect(watcher.getMatcher()?.ignores('vendor/')).toBe(true);
    });

    it("Doesn't reload when only the code file index changed", async () => {
      const { watcher, record } = _watcher(await _initial(_host('first')), [{ passed: true, trusted: true, host: _host('first', ['src/new.ts']), issues: [] }]);
      await watcher.update();
      expect(record.reloads).toBe(0);
      expect(record.events).toEqual([]);
    });

    it('Reloads when a showcase is added', async () => {
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: true, host: _host('first', [], 2), issues: [] }]);
      await watcher.update();
      expect(record.reloads).toBe(1);
      expect([...watcher.getFrames().keys()]).toEqual(['README.md#1', 'README.md#2']);
    });

    it('Sends every showcase, without a reload, when only showcase frames changed', async () => {
      const host = _host('first', [], 2);
      const { watcher, record } = _watcher(await _initial(host), [{ passed: true, trusted: true, host, issues: [] }], { build: _build('second') });
      const before = watcher.getHost().showcases;
      await watcher.update();
      expect(record.reloads).toBe(0);
      const after = watcher.getHost().showcases;
      expect(after.map(({ url }) => url)).not.toEqual(before.map(({ url }) => url));
      expect(record.events).toEqual([[SHOWCASES_EVENT, after]]);
      expect(watcher.getFrames().get('README.md#1')!.files[0].content).toBe('second');
    });

    it("Sends every showcase, without a reload, when only a tab's file changed", async () => {
      const host: HostInformation = { ..._host('first', [], 1), linkedFiles: [{ path: 'a.html', size: 1, text: true }] };
      let hash = 'aaaaaaaa';
      const hashFiles = async () => new Map([['a.html', hash]]);
      const built = await runBuild(host, _build('first'), new Map());
      const initial = {
        host: getShownHostInformation(host, { frames: built.frames, trusted: true }, await hashFiles()),
        frames: built.frames,
        issues: [],
        watched: built.watched,
      };
      const { watcher, record } = _watcher(initial, [{ passed: true, trusted: true, host, issues: [] }], { hashFiles });
      hash = 'bbbbbbbb';
      await watcher.update();
      expect(record.reloads).toBe(0);
      expect(watcher.getHost().showcases[0].tabs[0].source).toEqual({ kind: 'file', url: 'files/a.html?hash=bbbbbbbb', text: true });
      expect(record.events).toEqual([[SHOWCASES_EVENT, watcher.getHost().showcases]]);
    });

    it('Sends a showcase that stops building without its URL, with its issues, and the build errors as issues, without a reload', async () => {
      const host = _host('first', [], 2);
      const { watcher, record } = _watcher(await _initial(host), [{ passed: true, trusted: true, host, issues: [] }], {
        build: _build('first', ['README.md#2']),
      });
      await watcher.update();
      const issues = [{ severity: 'error', message: 'README.md#2 broke', path: 'README.md', line: 2 }];
      expect(record.reloads).toBe(0);
      expect(watcher.getFrames().has('README.md#2')).toBe(false);
      expect(watcher.getHost().showcases[1]).toMatchObject({ issues: [{ severity: 'error', message: 'broke', path: 'a.html' }], buildMark: true });
      expect(watcher.getHost().showcases[1].url).toBeUndefined();
      expect(watcher.getIssues()).toEqual(issues);
      expect(record.events).toEqual([
        [SHOWCASES_EVENT, watcher.getHost().showcases],
        [ISSUES_EVENT, issues],
      ]);
      expect(record.stderr).toBe('error: README.md:2: README.md#2 broke\n');
    });

    it('Watches the files the latest build gives, whenever they change', async () => {
      const host = _host('first', [], 1);
      const calls: [readonly string[], boolean][] = [];
      const builds = [_build('first', [], ['dist/a.js']), _build('first', [], ['dist/a.js']), _build('first', [], ['dist/b.js'])];
      let run = 0;
      const { watcher } = _watcher(await _initial(host), [{ passed: true, trusted: true, host, issues: [] }], {
        build: (built) => builds[run++](built),
        watch: (watched, matcher) => void calls.push([watched, matcher?.ignores('vendor/') ?? false]),
      });
      expect(watcher.getWatched()).toEqual([]);
      await watcher.update();
      await watcher.update();
      await watcher.update();
      // The second run gives the same files: nothing to change
      expect(calls).toEqual([
        [['dist/a.js'], true],
        [['dist/b.js'], true],
      ]);
      expect(watcher.getWatched()).toEqual(['dist/b.js']);
    });

    it("Keeps the previous files to watch along with a run's while a showcase doesn't build, and replaces them once every showcase builds", async () => {
      // A deleted dist/ is no longer among a failed build's reads; unwatching it would miss its rebuild (see AGENTS.md › serve watches ignored files)
      const host = _host('first', [], 1);
      const calls: (readonly string[])[] = [];
      const builds = [_build('first', ['README.md#1'], ['README.md']), _build('first', [], ['README.md', 'dist/b.js'])];
      let run = 0;
      const { watcher } = _watcher(await _initial(host, _build('first', [], ['README.md', 'dist/a.js'])), [{ passed: true, trusted: true, host, issues: [] }], {
        build: (built) => builds[run++](built),
        watch: (watched) => void calls.push(watched),
      });
      await watcher.update();
      expect(watcher.getWatched()).toEqual(['README.md', 'dist/a.js']);
      await watcher.update();
      expect(watcher.getWatched()).toEqual(['README.md', 'dist/b.js']);
      expect(calls).toEqual([['README.md', 'dist/b.js']]);
    });

    it('Keeps the files to watch when the check fails, or the build throws', async () => {
      const host = _host('first', [], 1);
      const initial = await _initial(host, _build('first', [], ['dist/a.js']));
      const calls: (readonly string[])[] = [];
      const { watcher } = _watcher(
        initial,
        [
          { passed: false, trusted: true, issues: [] },
          { passed: true, trusted: true, host, issues: [] },
        ],
        {
          build: () => Promise.reject(new Error('no configuration')),
          watch: (watched) => void calls.push(watched),
        },
      );
      await watcher.update();
      await watcher.update();
      expect(watcher.getWatched()).toEqual(['dist/a.js']);
      expect(calls).toEqual([]);
    });

    it('Keeps the last good data, and writes and sends the issues, when the check fails', async () => {
      const matcher = ignore().add('old/');
      const initial = await _initial(_host('first', [], 1));
      const issues = [{ severity: 'error' as const, message: 'Broken', path: 'showroom.json' }];
      const { watcher, record } = _watcher(initial, [{ passed: false, trusted: true, issues }], { matcher });
      await watcher.update();
      expect(record.reloads).toBe(0);
      expect(watcher.getHost()).toBe(initial.host);
      expect(watcher.getFrames()).toBe(initial.frames);
      expect(watcher.getMatcher()).toBe(matcher);
      expect(watcher.getIssues()).toEqual(issues);
      expect(record.events).toEqual([[ISSUES_EVENT, issues]]);
      expect(record.stderr).toBe('error: showroom.json: Broken\n');
    });

    it('Settles after every run, with the showcase frames served from then on, whatever its path', async () => {
      // D956 (.workflow/PLAN-P30-serve-memory.md): serve removes the source map folders no served frame refers to, so each path must settle
      const host = _host('first', [], 1);
      const initial = await _initial(host);
      const settled: ReadonlyMap<string, ShowcaseFrame>[] = [];
      const onSettled = (frames: ReadonlyMap<string, ShowcaseFrame>) => void settled.push(frames);
      const passed = { passed: true, trusted: true, host, issues: [] };
      // Built: the new frames
      const built = _watcher(initial, [passed], { build: _build('second'), onSettled });
      await built.watcher.update();
      expect(settled.at(-1)).toBe(built.watcher.getFrames());
      expect(settled.at(-1)!.get('README.md#1')!.files[0].content).toBe('second');
      // A build that throws, and a failed check: the previous frames
      const thrown = _watcher(initial, [passed], { build: () => Promise.reject(new Error('broken')), onSettled });
      await thrown.watcher.update();
      expect(settled.at(-1)).toBe(initial.frames);
      const failed = _watcher(initial, [{ passed: false, trusted: true, issues: [{ severity: 'error', message: 'bad' }] }], { onSettled });
      await failed.watcher.update();
      expect(settled.at(-1)).toBe(initial.frames);
      // Closed meanwhile: the frames served when it closed
      let release: (() => void) | undefined;
      const closing = _watcher(initial, [passed], {
        build: (next) => new Promise((done) => (release = () => void _build('third')(next).then(done))),
        onSettled,
      });
      const running = closing.watcher.update();
      await vi.waitFor(() => expect(release).toBeDefined());
      const closed = closing.watcher.close();
      release!();
      await Promise.all([running, closed]);
      expect(settled.at(-1)).toBe(initial.frames);
      expect(settled).toHaveLength(4);
    });

    it('Writes and sends the issues only when they changed', async () => {
      const warning = { severity: 'warning' as const, message: 'Several', path: 'README.md' };
      const { watcher, record } = _watcher(await _initial(_host('first')), [
        { passed: true, trusted: true, host: _host('first'), issues: [warning] },
        { passed: true, trusted: true, host: _host('first'), issues: [warning] },
        { passed: true, trusted: true, host: _host('first'), issues: [] },
      ]);
      await watcher.update();
      await watcher.update();
      expect(record.stderr).toBe('warning: README.md: Several\n');
      expect(record.events).toEqual([[ISSUES_EVENT, [warning]]]);
      await watcher.update();
      expect(record.checks).toBe(3);
      expect(record.events).toEqual([
        [ISSUES_EVENT, [warning]],
        [ISSUES_EVENT, []],
      ]);
    });

    it('Checks once after changes stop for the delay', async () => {
      vi.useFakeTimers();
      const { watcher, record } = _watcher(await _initial(_host('first')), [{ passed: true, trusted: true, host: _host('second'), issues: [] }], {
        delay: 100,
      });
      watcher.notify();
      await vi.advanceTimersByTimeAsync(60);
      watcher.notify();
      await vi.advanceTimersByTimeAsync(60);
      expect(record.checks).toBe(0);
      await vi.advanceTimersByTimeAsync(60);
      expect(record.checks).toBe(1);
      expect(record.reloads).toBe(1);
    });

    it('Waits twice as long after each change that aborts a run, up to its longest wait, and as long as before once a run ends', async () => {
      // D1330, D1333 (.workflow/PLAN-P47-change-bursts.md): an install rewriting the host's packages for a while kept restarting runs on blox
      vi.useFakeTimers();
      const { build, signals, release } = _waitingBuild();
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: true, host: _host('second', [], 1), issues: [] }], {
        build,
        delay: 1500,
      });
      void watcher.update();
      await vi.advanceTimersByTimeAsync(0);
      expect(signals).toHaveLength(1);
      // Each aborting change doubles the wait: 3 s, then 5 s at most
      expect(MAX_WATCH_DELAY).toBe(5000);
      for (const [index, wait] of [3000, 5000, 5000].entries()) {
        watcher.notify();
        expect(record.stdout.split('\n').at(-2)).toBe(`Changed again: restarting once changes stop for ${wait / 1000} s…`);
        // A change while waiting, with no run to abort, starts the same wait again, never a longer one
        await vi.advanceTimersByTimeAsync(1000);
        watcher.notify();
        await vi.advanceTimersByTimeAsync(wait - 1);
        expect(signals).toHaveLength(index + 1);
        await vi.advanceTimersByTimeAsync(1);
        expect(signals).toHaveLength(index + 2);
      }
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(record.reloads).toBe(1);
      // The run ended unaborted: the next one waits the delay, and the next abort doubles it from there
      watcher.notify();
      await vi.advanceTimersByTimeAsync(1500);
      expect(signals).toHaveLength(5);
      watcher.notify();
      expect(record.stdout.split('\n').at(-2)).toBe('Changed again: restarting once changes stop for 3 s…');
      expect(record.stdout.match(/Changed again/g)).toHaveLength(4);
      await watcher.close();
    });

    it('Checks again after a run that changes interrupted', async () => {
      // A change during a running check could be missed by it, so one more run follows
      let finish: () => void = () => undefined;
      const results = [_host('second'), _host('third')];
      let calls = 0;
      const { watcher, record } = _watcher(await _initial(_host('first')), [], {
        check: () =>
          new Promise<CheckResult>((done) => {
            const host = results[calls++];
            finish = () => done({ passed: true, trusted: true, host, issues: [] });
          }),
      });
      const first = watcher.update();
      const second = watcher.update();
      finish();
      await vi.waitFor(() => expect(calls).toBe(2));
      finish();
      await Promise.all([first, second]);
      expect(watcher.getHost().documentation[0].content).toBe('third');
      expect(record.reloads).toBe(2);
    });

    it('Stops checking once closed', async () => {
      vi.useFakeTimers();
      const { watcher, record } = _watcher(await _initial(_host('first')), [{ passed: true, trusted: true, host: _host('second'), issues: [] }], {
        delay: 100,
      });
      watcher.notify();
      await watcher.close();
      watcher.notify();
      await vi.advanceTimersByTimeAsync(200);
      expect(record.checks).toBe(0);
    });

    it('Aborts the run in progress on a change, changing nothing, and runs again once it has stopped and changes stop for the delay', async () => {
      // D1003, D1009: a run overlapping a host's build would otherwise swap in its transient errors; the aborted one's maps folder goes (D956)
      const host = _host('first', [], 1);
      const initial = await _initial(host);
      const { build, signals, release } = _waitingBuild();
      const settled: ReadonlyMap<string, ShowcaseFrame>[] = [];
      const { watcher, record } = _watcher(
        initial,
        [{ passed: true, trusted: true, host: _host('second', [], 1), issues: [{ severity: 'warning', message: 'w' }] }],
        {
          build,
          delay: 20,
          onSettled: (frames) => void settled.push(frames),
        },
      );
      const running = watcher.update();
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      watcher.notify();
      expect(signals[0].aborted).toBe(true);
      await running;
      // Nothing written, sent or swapped; settled with the frames still served, so a frames folder only the aborted run used is unused
      expect(record).toMatchObject({ reloads: 0, events: [], stderr: '' });
      expect(watcher.getHost().documentation[0].content).toBe('first');
      expect(settled).toEqual([initial.frames]);
      expect(getUnusedFramesFolders(['/cache/run-aborted'], settled[0])).toEqual(['/cache/run-aborted']);
      // The next run, after the delay, completes
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      expect(record.checks).toBe(2);
      release();
      await vi.waitFor(() => expect(record.reloads).toBe(1));
      expect(watcher.getHost().documentation[0].content).toBe('second');
      expect(record.stderr).toBe('warning: w\n');
    });

    it('Aborts a run during its check, which runs to its end and builds nothing', async () => {
      let finish: () => void = () => undefined;
      let builds = 0;
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [], {
        check: () => new Promise<CheckResult>((done) => (finish = () => done({ passed: true, trusted: true, host: _host('second', [], 1), issues: [] }))),
        build: async (host) => (builds++, _build('second')(host)),
        delay: 60_000,
      });
      const running = watcher.update();
      await Promise.resolve();
      watcher.notify();
      finish();
      await running;
      expect(builds).toBe(0);
      expect(record).toMatchObject({ reloads: 0, events: [], stderr: '' });
      await watcher.close();
    });

    it('Gives two changes during one aborted run one next run', async () => {
      const { build, signals, release } = _waitingBuild();
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: true, host: _host('second', [], 1), issues: [] }], {
        build,
        delay: 20,
      });
      const running = watcher.update();
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      watcher.notify();
      watcher.notify();
      await running;
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      release();
      await vi.waitFor(() => expect(record.reloads).toBe(1));
      await new Promise((done) => setTimeout(done, 60));
      expect(record.checks).toBe(2);
      expect(signals).toHaveLength(2);
      expect(record.stdout.match(/Changed again/g)).toHaveLength(1);
    });

    it('Tells the page and the terminal when a run starts and ends, once each for a run a change restarted, the end before the reload', async () => {
      // D1004, D1011: no "not running" between an aborted run and the next one, so the page doesn't flicker; and the reloaded page loads it ended
      const { build, signals, release } = _waitingBuild();
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: true, host: _host('second', [], 1), issues: [] }], {
        build,
        delay: 20,
      });
      expect(watcher.isRunning()).toBe(false);
      const running = watcher.update();
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      expect(watcher.isRunning()).toBe(true);
      watcher.notify();
      await running;
      expect(watcher.isRunning()).toBe(true);
      expect(record.runs).toEqual([true]);
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      release();
      await vi.waitFor(() => expect(record.reloads).toBe(1));
      expect(watcher.isRunning()).toBe(false);
      expect(record.runs).toEqual([true, false]);
      expect(record.order).toEqual([RUN_EVENT, RUN_EVENT, 'reload']);
      expect(record.stdout).toMatch(/^Updating after a change…\nChanged again: restarting once changes stop for 40 ms…\nUpdated in \d+\.\d s\.\n$/);
    });

    it('Ends a run after a failed check too, and keeps one in progress while a direct update waits for it', async () => {
      const failed = { passed: false, trusted: true, issues: [{ severity: 'error' as const, message: 'bad' }] };
      const { watcher, record } = _watcher(await _initial(_host('first')), [failed]);
      await Promise.all([watcher.update(), watcher.update()]);
      expect(record.checks).toBe(2);
      expect(record.runs).toEqual([true, false]);
      expect(record.stdout).toMatch(/^Updating after a change…\nUpdated in \d+\.\d s\.\n$/);
    });

    it('Writes "No issues." when the issues clear, and not when there were none already', async () => {
      // formatIssues([]) is empty, so the terminal would otherwise show nothing once the issues are fixed
      const warning = { severity: 'warning' as const, message: 'Several', path: 'README.md' };
      const { watcher, record } = _watcher(await _initial(_host('first')), [
        { passed: true, trusted: true, host: _host('first'), issues: [] },
        { passed: true, trusted: true, host: _host('first'), issues: [warning] },
        { passed: true, trusted: true, host: _host('first'), issues: [] },
        { passed: true, trusted: true, host: _host('first'), issues: [] },
      ]);
      for (let run = 0; run < 4; run++) await watcher.update();
      expect(record.stderr).toBe('warning: README.md: Several\nNo issues.\n');
    });

    it('Writes and tells nothing of runs once closed', async () => {
      const { build, signals } = _waitingBuild();
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: true, host: _host('second', [], 1), issues: [] }], {
        build,
      });
      const running = watcher.update();
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      await watcher.close();
      await running;
      expect(record.runs).toEqual([true]);
      expect(record.stdout).toBe('Updating after a change…\n');
    });
    it("Doesn't abort the run in progress on a direct update, which runs once it is done", async () => {
      const { build, signals, release } = _waitingBuild();
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: true, host: _host('second', [], 1), issues: [] }], {
        build,
      });
      const first = watcher.update();
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      const second = watcher.update();
      expect(signals[0].aborted).toBe(false);
      release();
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      release();
      await Promise.all([first, second]);
      expect(record.checks).toBe(2);
      expect(record.reloads).toBe(1);
    });

    it('Stops when closed once the showcase build in progress ends, not after the remaining ones', async () => {
      // D1005: a harness killing serve after a timeout must find its cache folder gone, so close() never waits for a whole run
      const { build, signals } = _waitingBuild();
      const { watcher, record } = _watcher(await _initial(_host('first', [], 1)), [{ passed: true, trusted: true, host: _host('second', [], 1), issues: [] }], {
        build,
      });
      const running = watcher.update();
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      await watcher.close();
      await running;
      expect(signals[0].aborted).toBe(true);
      expect(record).toMatchObject({ reloads: 0, events: [], stderr: '' });
    });

    it('Waits for a running run when closed, and sends nothing after it', async () => {
      // serve() removes its folders and closes the server only once the run is done, so the run never builds into a removed folder; this build
      // ignores its signal, as a showcase build in progress runs to its end
      let finish: () => void = () => undefined;
      let built = false;
      const { watcher, record } = _watcher(await _initial(_host('first')), [{ passed: true, trusted: true, host: _host('second'), issues: [] }], {
        build: (host) =>
          new Promise((done) => {
            finish = () => {
              built = true;
              void _build('first')(host).then(done);
            };
          }),
      });
      const running = watcher.update();
      await vi.waitFor(() => expect(record.checks).toBe(1));
      let closed = false;
      const closing = watcher.close().then(() => (closed = true));
      await Promise.resolve();
      expect(closed).toBe(false);
      finish();
      await Promise.all([running, closing]);
      expect(built).toBe(true);
      expect(record.reloads).toBe(0);
      expect(record.stderr).toBe('');
      expect(watcher.getHost().documentation[0].content).toBe('first');
    });
  });

  describe('createReadyHandler', () => {
    // The answer to READY_EVENT, given to a fake client: the page that just connected learns the run state and the issues, whatever it loaded.

    it('Answers the client alone with the run state and the current issues', () => {
      const issues = [{ severity: 'warning' as const, message: 'Several' }];
      const sent: [string, unknown][] = [];
      const handler = createReadyHandler({ isRunning: () => false, getIssues: () => issues });
      handler(undefined, { send: (event, data) => void sent.push([event, data]) });
      expect(READY_EVENT).toBe('showroom:ready');
      expect(sent).toEqual([
        [RUN_EVENT, { running: false }],
        [ISSUES_EVENT, issues],
      ]);
    });
  });

  it('Exits with 1, writing the issues, without serving, when the first check fails', async () => {
    let stdout = '';
    let stderr = '';
    const code = await serve({ root: _fixture('unknown-stack'), output: { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text) } });
    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toBe(
      'error: showroom.json: "project" has no "name", which a host repository without a stack adapter must give ("stack" "cobol" names no stack adapter; they are: dotnet, typescript)\n',
    );
  });

  it('Checks with the overriding output folder, without serving when it fails', async () => {
    let stderr = '';
    const root = _fixture('minimal');
    const code = await serve({ root, outDir: root, output: { stdout: () => undefined, stderr: (text) => (stderr += text) } });
    expect(code).toBe(1);
    expect(stderr).toBe(`error: Output folder "${root}" is the host repository's root\n`);
  });
});
