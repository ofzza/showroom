/**
 * Tests of the build cache
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { ShowcaseBuildRequest } from '../adapters/showcase/index.js';
import type { Showcase, VirtualFile } from '../host/index.js';
import { getCacheFolder } from '../processes/index.js';
import { createScratchFolder, createTestProject, type ScratchFolder } from '../testing/index.js';
import {
  BUILD_CACHE_FOLDER,
  CACHED_SHOWCASE_ADAPTERS,
  clearBuildCache,
  clearCache,
  removeDeletedRootCaches,
  ROOT_FILE,
  writeBuildCacheRoot,
  createBuildCache,
  getBuildCacheFolder,
  getBuildCacheRequest,
  getBuildCacheRoot,
  getOwnToolVersions,
  getShowroomBuildHash,
  getShowroomVersion,
  getToolVersions,
  stableStringify,
  type CachedBuildResult,
} from './index.js';

/**
 * Waits long enough for a file written before to be older than a build cache created after
 * @returns Once waited
 */
function _settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

/**
 * Gets a showcase of the scratch host repository
 * @param overrides What differs from a linked `html` showcase of `docs/README.md`
 * @returns The showcase
 */
function _showcase(overrides: Partial<Showcase> = {}): Showcase {
  return {
    id: 'docs/README.md#1',
    documentation: 'docs/README.md',
    line: 3,
    offset: 10,
    kind: 'link',
    display: 'block',
    adapter: 'html',
    entry: 'docs/page.html',
    include: [],
    tabs: [],
    views: [{ name: 'demo' }],
    ...overrides,
  } as Showcase;
}

/**
 * Gets a build request of a showcase
 * @param root Absolute path of the host repository's root
 * @param showcase The showcase
 * @param virtualFiles Every virtual file of the host repository
 * @returns The request
 */
function _request(root: string, showcase: Showcase = _showcase(), virtualFiles: VirtualFile[] = []): Omit<ShowcaseBuildRequest, 'hostCopy' | 'showcaseFolder'> {
  return {
    root,
    showcase,
    options: undefined,
    virtualFiles: virtualFiles.filter((file) => file.path.startsWith('docs/')),
    hostVirtualFiles: virtualFiles,
    mode: 'production',
    scratchFolder: join(root, 'scratch'),
    targets: {},
    project: createTestProject(),
    stack: 'typescript',
  };
}

/**
 * Gets a build result to cache
 * @param overrides What differs from a page reading `docs/page.html`
 * @returns The result
 */
function _result(overrides: Partial<CachedBuildResult> = {}): CachedBuildResult {
  return {
    page: 'index.html',
    files: [
      { path: 'index.html', content: '<p>page</p>' },
      { path: 'a.bin', content: new Uint8Array([1, 2, 3]) },
    ],
    reads: ['docs/page.html'],
    checks: [],
    issues: [],
    warnings: [],
    ...overrides,
  };
}

describe('build-cache', () => {
  // Tests the build cache's folders, its key and the build cache itself, on scratch host repositories and scratch cache folders (each test's own,
  // given as `cacheFolder`), with hand-written build requests and results.

  let scratch: ScratchFolder;
  let root: string;
  let cacheFolder: string;

  beforeEach(async () => {
    scratch = await createScratchFolder('build-cache-');
    root = join(scratch.path, 'host');
    cacheFolder = join(scratch.path, 'cache', 'showroom');
    await mkdir(join(root, 'docs'), { recursive: true });
    await writeFile(join(root, 'docs', 'README.md'), '# Docs\n');
    await writeFile(join(root, 'docs', 'page.html'), '<p>page</p>');
  });

  afterEach(async () => {
    await scratch.remove();
  });

  describe('Folders', () => {
    // Where the build cache lives, by platform and by host repository (D1146, D1166 in .workflow/SPEC-S22-build-performance.md).

    it("Keeps each host repository's build cache in the user's cache folder, by its root's path, on every platform", () => {
      // getCacheFolder() picks the user's cache folder by platform; the build cache is always inside it
      const folders = (['linux', 'darwin', 'win32'] as const).map((platform) => getCacheFolder({}, platform, '/home/me'));
      expect(new Set(folders).size).toBe(3);
      for (const folder of folders) {
        expect(getBuildCacheRoot(folder)).toBe(join(folder, BUILD_CACHE_FOLDER));
        expect(getBuildCacheFolder('/a/host', folder)).toMatch(
          new RegExp(`^${getBuildCacheRoot(folder).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}[\\\\/][0-9a-f]{16}$`),
        );
      }
      expect(getBuildCacheFolder('/a/host', cacheFolder)).toBe(getBuildCacheFolder('/a/host/', cacheFolder));
      expect(getBuildCacheFolder('/a/host', cacheFolder)).not.toBe(getBuildCacheFolder('/a/copy', cacheFolder));
    });

    it("Clears a host repository's build cache, or every one's", async () => {
      const [a, b] = [getBuildCacheFolder('/a', cacheFolder), getBuildCacheFolder('/b', cacheFolder)];
      for (const folder of [a, b]) await mkdir(join(folder, 'production'), { recursive: true });
      expect(await clearBuildCache({ root: '/a', cacheFolder })).toBe(a);
      expect(await readdir(getBuildCacheRoot(cacheFolder))).toEqual([b.slice(getBuildCacheRoot(cacheFolder).length + 1)]);
      expect(await clearBuildCache({ all: true, cacheFolder })).toBe(getBuildCacheRoot(cacheFolder));
      expect(await readdir(cacheFolder)).toEqual([]);
    });

    it("Records a host repository's root and machine before its first entry, and keeps the first record", async () => {
      // D1199, D1206 (.workflow/PLAN-P39-temporary-folders-and-serve-memory.md)
      await _settle();
      const run = createBuildCache({ root, mode: 'production', virtualFiles: [], cacheFolder });
      await run.store(await run.lookup(_request(root)), _result());
      const folder = getBuildCacheFolder(root, cacheFolder);
      expect((await readdir(folder)).sort()).toEqual(['production', ROOT_FILE]);
      expect(JSON.parse(await readFile(join(folder, ROOT_FILE), 'utf8'))).toEqual({ root, host: hostname() });
      await writeFile(join(folder, ROOT_FILE), '{"root":"/kept","host":"kept"}');
      await writeBuildCacheRoot(root, cacheFolder);
      expect(await readFile(join(folder, ROOT_FILE), 'utf8')).toBe('{"root":"/kept","host":"kept"}');
    });

    it("Removes the build caches of this machine's deleted host repositories, and keeps every other", async () => {
      const record = async (name: string, recorded: object | null) => {
        const folder = join(getBuildCacheRoot(cacheFolder), name);
        await mkdir(join(folder, 'production'), { recursive: true });
        if (recorded) await writeFile(join(folder, ROOT_FILE), JSON.stringify(recorded));
        return folder;
      };
      await writeFile(join(scratch.path, 'file'), '');
      const gone = await record('gone', { root: join(scratch.path, 'gone'), host: 'here' });
      const file = await record('file', { root: join(scratch.path, 'file'), host: 'here' });
      const under = await record('under', { root: join(scratch.path, 'file', 'below'), host: 'here' });
      await record('alive', { root, host: 'here' });
      await record('other', { root: join(scratch.path, 'gone'), host: 'there' });
      await record('unrecorded', null);
      expect((await removeDeletedRootCaches({ cacheFolder, host: 'here' })).sort()).toEqual([file, gone, under].sort());
      expect((await readdir(getBuildCacheRoot(cacheFolder))).sort()).toEqual(['alive', 'other', 'unrecorded']);
      expect(await removeDeletedRootCaches({ cacheFolder: join(scratch.path, 'missing'), host: 'here' })).toEqual([]);
    });

    it('Clears the cache folder: a line for the build cache emptied, and one for each kind of thing removed', async () => {
      const identity = { pid: 1, start: null, host: 'here', boot: null };
      const judge = { identity, isAlive: () => false, getStart: () => null };
      await mkdir(join(getBuildCacheRoot(cacheFolder), 'gone'), { recursive: true });
      await writeFile(join(getBuildCacheRoot(cacheFolder), 'gone', ROOT_FILE), JSON.stringify({ root: join(scratch.path, 'gone'), host: 'here' }));
      await mkdir(join(cacheFolder, 'run-abc123'));
      await writeFile(join(cacheFolder, 'run-abc123', 'owner.json'), JSON.stringify({ ...identity, pid: 7 }));
      expect(await clearCache({ root, cacheFolder, ...judge })).toEqual([
        `Emptied the build cache: ${getBuildCacheFolder(root, cacheFolder)}`,
        'Removed the build caches of 1 deleted host repository',
        `Removed 1 stale run folder from ${cacheFolder}`,
      ]);
      expect(await clearCache({ root, cacheFolder, ...judge })).toEqual([`Emptied the build cache: ${getBuildCacheFolder(root, cacheFolder)}`]);
      const leftovers = join(scratch.path, 'tmp');
      await mkdir(join(leftovers, 'showroom-abc123'), { recursive: true });
      await mkdir(join(cacheFolder, 'run-noown1'));
      expect(await clearCache({ all: true, cacheFolder, ...judge, leftovers: { tmpFolder: leftovers, platform: 'win32' } })).toEqual([
        `Emptied the build cache: ${getBuildCacheRoot(cacheFolder)}`,
        `Removed 1 stale run folder from ${cacheFolder}`,
        `Removed 1 temporary folder of earlier versions from ${leftovers}`,
      ]);
    });
  });

  describe('Key', () => {
    // What the key holds of a build request (D1160 in .workflow/SPEC-S22-build-performance.md), and of the environment.

    it('Holds what a build uses of its request, and nothing else', () => {
      const own: VirtualFile = { path: 'docs/README.showcase-1.ts', named: false, content: 'x', documentation: 'docs/README.md', line: 4, offset: 20 };
      const other: VirtualFile = { path: 'other/README.showcase-1.ts', named: true, content: 'y', documentation: 'other/README.md', line: 2, offset: 5 };
      const projection = getBuildCacheRequest(_request(root, _showcase({ options: { a: 1 }, include: ['docs/a.css'] }), [other, own]));
      expect(projection).toEqual({
        adapter: 'html',
        id: 'docs/README.md#1',
        kind: 'link',
        entry: 'docs/page.html',
        documentation: 'docs/README.md',
        options: null,
        include: ['docs/a.css'],
        virtualFiles: [{ path: own.path, content: 'x', named: false }],
        hostVirtualFiles: [own.path, other.path],
        mode: 'production',
        project: createTestProject(),
        stack: 'typescript',
        targets: {},
      });
      // Lines, offsets, views, tabs, `overlay`, the scratch folder and the root's path are left out
      const moved = getBuildCacheRequest({
        ..._request('/elsewhere', _showcase({ line: 9, offset: 99, views: [], tabs: [], overlay: 'all', include: ['docs/a.css'] }), [
          { ...other, content: 'changed', line: 7 },
          { ...own, line: 8, offset: 30 },
        ]),
        scratchFolder: '/tmp/x',
      });
      expect(stableStringify(moved)).toBe(stableStringify({ ...(projection as object) }));
    });

    it('Keys the targets whole: a changed list, other queries or a moved source give another key', () => {
      const list = { browsers: ['chrome 120'], queries: ['chrome >= 120'], source: '.browserslistrc' };
      const key = (targets: object) => stableStringify(getBuildCacheRequest({ ..._request(root, _showcase(), []), targets }));
      const base = key({ css: list });
      expect(key({ css: { ...list } })).toBe(base);
      for (const other of [
        { css: { ...list, browsers: ['chrome 121'] } },
        { css: { ...list, queries: ['chrome > 119'] } },
        { css: { ...list, source: 'docs/.browserslistrc' } },
        { js: list },
        {},
      ]) {
        expect(key(other)).not.toBe(base);
      }
    });

    it('Turns equal values into equal text, whatever their keys order', () => {
      expect(stableStringify({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: null } })).toBe(stableStringify({ a: { c: null, d: [2, { e: 0, f: 1 }] }, b: 1 }));
    });

    it("Gets showroom's version, build hash and tool versions", async () => {
      expect(getShowroomVersion()).toMatch(/^\d+\.\d+\.\d+/);
      const hash = await getShowroomBuildHash();
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(await getShowroomBuildHash()).toBe(hash);
      expect(getOwnToolVersions()).toEqual({ vite: expect.stringMatching(/^8\./), rolldown: expect.any(String), '@ofzza/tsschema': '0.1.0-alpha.7' });
      expect(getToolVersions('ts', root)).toEqual({ typescript: expect.stringMatching(/^\d/) });
      expect(Object.keys(getToolVersions('react', root))).toEqual(['typescript', 'react', 'react-dom']);
      expect(getToolVersions('angular', root)).toMatchObject({ '@angular/core': expect.stringMatching(/^\d/), typescript: expect.stringMatching(/^\d/) });
      expect(getToolVersions('html', root)).toEqual({});
      expect(CACHED_SHOWCASE_ADAPTERS).toEqual(['ts', 'react', 'angular', 'html', 'jsonschema']);
    });
  });

  describe('Lookups and entries', () => {
    // A run's build cache storing, looking up and pruning entries; each case makes a fresh one per run, as buildShowcases() does.

    /**
     * Creates a run's build cache in the test's cache folder
     */
    const create = async (mode: 'development' | 'production' = 'production', virtualFiles: VirtualFile[] = []) => {
      await _settle();
      return createBuildCache({ root, mode, virtualFiles, cacheFolder });
    };

    it('Misses, stores, then hits, loading the same result, its bytes a plain Uint8Array', async () => {
      const first = await create();
      const miss = await first.lookup(_request(root));
      expect(miss.hit).toBe(false);
      expect(await first.load(miss)).toBeUndefined();
      await first.store(miss, _result());
      const run = await create();
      const hit = await run.lookup(_request(root));
      expect([hit.key, hit.hit]).toEqual([miss.key, true]);
      const loaded = await run.load(hit);
      expect(loaded).toEqual(_result());
      expect(Object.getPrototypeOf(loaded!.files[1].content)).toBe(Uint8Array.prototype);
    });

    it('Stores texts as UTF-8 bytes, loading them back whole: characters outside Latin-1, a byte order mark, a lone surrogate', async () => {
      // node:v8 stores a string holding any character outside Latin-1 as UTF-16: blox's development cache took 6.7 GB for 3.3 GB of files
      const text = 'ɵɵdefineComponent… → ❤ 😀 '.repeat(10000);
      const files = [
        { path: 'index.html', content: text },
        { path: 'bom.js', content: '\uFEFFconst a = 1;' },
        { path: 'lone.js', content: 'const a = "\uD83D";' },
        { path: 'a.bin', content: new Uint8Array([0xef, 0xbb, 0xbf, 0xff]) },
      ];
      const run = await create();
      await run.store(await run.lookup(_request(root)), _result({ files }));
      const folder = join(getBuildCacheFolder(root, cacheFolder), 'production');
      const [name] = await readdir(folder);
      const { size } = await stat(join(folder, name));
      const utf8 = Buffer.byteLength(text);
      expect(size).toBeGreaterThan(utf8);
      expect(size).toBeLessThan(utf8 * 1.1);
      const again = await create();
      const loaded = await again.load(await again.lookup(_request(root)));
      expect(loaded).toEqual(_result({ files }));
      expect(Object.getPrototypeOf(loaded!.files[3].content)).toBe(Uint8Array.prototype);
    });

    it("Looks up by an entry's head alone, loading its result only when asked, and none from an entry removed since", async () => {
      // A run with build workers looks every showcase up first: holding every hit's result then (blox's source maps, 4 GB in development mode) ran
      // out of heap, so a lookup reads only the head before the result in the entry's file
      const run = await create();
      await run.store(await run.lookup(_request(root)), _result({ files: [{ path: 'page.html', content: 'x'.repeat(100000) }] }));
      const folder = join(getBuildCacheFolder(root, cacheFolder), 'production');
      const [name] = await readdir(folder);
      const content = await readFile(join(folder, name));
      const head = content.readUInt32BE(0);
      expect(head).toBeLessThan(content.length / 10);
      // Its result cut off: still a hit, as the head is whole
      await writeFile(join(folder, name), content.subarray(0, 4 + head));
      const again = await create();
      const hit = await again.lookup(_request(root));
      expect(hit.hit).toBe(true);
      expect(await again.load(hit)).toBeUndefined();
      await writeFile(join(folder, name), content);
      expect(await again.load(hit)).toEqual(_result({ files: [{ path: 'page.html', content: 'x'.repeat(100000) }] }));
      await rm(join(folder, name));
      expect(await again.load(hit)).toBeUndefined();
    });

    it('Misses once a file the build read changes, goes missing or appears', async () => {
      await writeFile(join(root, 'docs', 'gone.ts'), 'a');
      const run = await create();
      await run.store(await run.lookup(_request(root)), _result({ reads: ['docs/page.html', 'docs/gone.ts', 'docs/new.ts'] }));
      expect((await (await create()).lookup(_request(root))).hit).toBe(true);
      await writeFile(join(root, 'docs', 'new.ts'), 'b');
      expect((await (await create()).lookup(_request(root))).hit).toBe(false);
      await rm(join(root, 'docs', 'new.ts'));
      expect((await (await create()).lookup(_request(root))).hit).toBe(true);
      await rm(join(root, 'docs', 'gone.ts'));
      expect((await (await create()).lookup(_request(root))).hit).toBe(false);
    });

    it('Checks a read naming a virtual file by its documentation file, and a read outside the root by its absolute path', async () => {
      const virtual: VirtualFile = { path: 'docs/README.showcase-1.ts', named: false, content: 'x', documentation: 'docs/README.md', line: 1, offset: 0 };
      const outside = join(scratch.path, 'base.json');
      await writeFile(outside, '{}');
      const run = await create('production', [virtual]);
      await run.store(await run.lookup(_request(root, undefined, [virtual])), _result({ reads: [virtual.path] }), [outside]);
      expect((await (await create('production', [virtual])).lookup(_request(root, undefined, [virtual]))).hit).toBe(true);
      await writeFile(join(root, 'docs', 'README.md'), '# Changed prose\n');
      const again = await create('production', [virtual]);
      const miss = await again.lookup(_request(root, undefined, [virtual]));
      expect(miss.hit).toBe(false);
      await again.store(miss, _result({ reads: [virtual.path] }), [outside]);
      await writeFile(outside, '{"extends":"x"}');
      expect((await (await create('production', [virtual])).lookup(_request(root, undefined, [virtual]))).hit).toBe(false);
    });

    it("Misses on a new lockfile in the documentation file's folder, and on a changed request", async () => {
      const run = await create();
      await run.store(await run.lookup(_request(root)), _result());
      expect((await (await create()).lookup({ ..._request(root), options: { other: true } })).hit).toBe(false);
      await writeFile(join(root, 'docs', 'package-lock.json'), '{}');
      expect((await (await create()).lookup(_request(root))).hit).toBe(false);
    });

    it('Reads the nearest tsconfig of a ts showcase, missing once a nearer one appears', async () => {
      // D1178 in .workflow/SPEC-S22-build-performance.md: Vite reads it even without the type check
      await writeFile(join(root, 'tsconfig.json'), '{}');
      const showcase = _showcase({ adapter: 'ts', entry: 'docs/a.ts' });
      const run = await create();
      const miss = await run.lookup(_request(root, showcase));
      expect(miss.implicitReads).toEqual([join(root, 'tsconfig.json')]);
      await run.store(miss, _result({ reads: ['docs/README.md'] }));
      expect((await (await create()).lookup(_request(root, showcase))).hit).toBe(true);
      await writeFile(join(root, 'tsconfig.json'), '{"compilerOptions":{"jsx":"react-jsx"}}');
      const again = await create();
      const changed = await again.lookup(_request(root, showcase));
      expect(changed.hit).toBe(false);
      await again.store(changed, _result({ reads: ['docs/README.md'] }));
      await writeFile(join(root, 'docs', 'tsconfig.json'), '{}');
      expect((await (await create()).lookup(_request(root, showcase))).hit).toBe(false);
    });

    it('Never stores a result with an error, and stores one with warnings', async () => {
      const run = await create();
      const lookup = await run.lookup(_request(root));
      await run.store(lookup, _result({ checks: ['type check'], issues: [{ severity: 'error', message: 'TS1', check: 'type check' }] }));
      expect((await (await create()).lookup(_request(root))).hit).toBe(false);
      const warned = _result({ issues: [{ severity: 'warning', message: 'careful' }], warnings: ['left out'] });
      await run.store(lookup, warned);
      const next = await create();
      expect(await next.load(await next.lookup(_request(root)))).toEqual(warned);
    });

    it('Never stores a result one of whose read files changed after the run started', async () => {
      // D1179: the build may have read it before it changed
      const run = await create();
      const lookup = await run.lookup(_request(root));
      await _settle();
      const later = new Date(Date.now() + 1000);
      await utimes(join(root, 'docs', 'page.html'), later, later);
      await run.store(lookup, _result());
      expect(await readdir(getBuildCacheFolder(root, cacheFolder)).catch(() => [])).toEqual([]);
    });

    it('Misses when another run removed the entry, or its file holds something else', async () => {
      const run = await create();
      const lookup = await run.lookup(_request(root));
      await run.store(lookup, _result());
      const folder = join(getBuildCacheFolder(root, cacheFolder), 'production');
      const [name] = await readdir(folder);
      await writeFile(join(folder, name), 'not an entry');
      expect((await (await create()).lookup(_request(root))).hit).toBe(false);
      await rm(folder, { recursive: true });
      expect((await (await create()).lookup(_request(root))).hit).toBe(false);
    });

    it("Prunes the mode's entries a run didn't use, never another mode's, and old temporary files", async () => {
      // D1157: one generation per mode
      const other = _showcase({ id: 'docs/README.md#2' });
      for (const mode of ['production', 'development'] as const) {
        const run = await create(mode);
        for (const showcase of [_showcase(), other]) await run.store(await run.lookup({ ..._request(root, showcase), mode }), _result());
      }
      const production = join(getBuildCacheFolder(root, cacheFolder), 'production');
      const old = join(production, 'x.entry.1.ab.tmp');
      const fresh = join(production, 'y.entry.1.cd.tmp');
      await writeFile(old, '');
      await writeFile(fresh, '');
      const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
      await utimes(old, past, past);
      const run = await create();
      expect((await run.lookup(_request(root))).hit).toBe(true);
      await run.prune();
      expect((await readdir(production)).sort()).toEqual([(await readdir(production)).find((name) => name.endsWith('.entry'))!, 'y.entry.1.cd.tmp'].sort());
      expect(await readdir(production)).toHaveLength(2);
      expect(await readdir(join(getBuildCacheFolder(root, cacheFolder), 'development'))).toHaveLength(2);
      expect((await (await create()).lookup(_request(root))).hit).toBe(true);
      expect((await (await create()).lookup(_request(root, other))).hit).toBe(false);
    });
  });
});
