/**
 * Tests of the host copy and the run session: what is copied, syncing both sides, links and virtual files, the run folder, and run()
 */

import { lstat, mkdir, readdir, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLiveProcessCount, getProcessIdentity, getRegisteredRunFolders, getShowroomVersion, OWNER_FILE } from '../processes/index.js';
import { createScratchFolder, type ScratchFolder } from '../testing/index.js';
import { createCopyFilter, createRunSession, HostCopy, removeStaleRunFolders, removeTemporaryLeftovers, STOP_FILES } from './index.js';

/**
 * Writes files into a folder, creating the folders leading to them
 * @param folder Absolute path of the folder
 * @param files Contents by POSIX-style path
 */
async function _write(folder: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(folder, path, '..'), { recursive: true });
    await writeFile(join(folder, path), content);
  }
}

/**
 * Lists a folder's entries, recursively, without following links
 * @param folder Absolute path of the folder
 * @returns POSIX-style paths, sorted, folders ending in `/`, links in `->` and their target
 */
async function _list(folder: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (path: string) => {
    for (const entry of await readdir(join(folder, path), { withFileTypes: true })) {
      const entryPath = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) found.push(`${entryPath} -> ${await readlink(join(folder, entryPath))}`);
      else if (entry.isDirectory()) {
        found.push(`${entryPath}/`);
        await walk(entryPath);
      } else found.push(entryPath);
    }
  };
  await walk('');
  return found.sort();
}

describe('host-copy', () => {
  // Tests the copy filter on hand-written paths, HostCopy on a scratch host repository copied into a scratch folder, and the run session in a
  // scratch cache folder, running Node.js.

  describe('Copy filter', () => {
    // Tests createCopyFilter() on hand-written contents and paths.

    it('Copies what any content copies, never the output folder, and .git only when asked', () => {
      const copies = createCopyFilter(
        [
          { exclude: ['bin/', 'obj/', '*.log'], git: false },
          { exclude: ['obj/', 'node_modules/'], git: true },
        ],
        'showroom',
      );
      expect(copies('src/a.cs', false)).toBe(true);
      expect(copies('bin', true)).toBe(true);
      expect(copies('obj', true)).toBe(false);
      expect(copies('x.log', false)).toBe(true);
      expect(copies('.git', true)).toBe(true);
      expect(copies('showroom', true)).toBe(false);
      expect(copies('showroom/index.html', false)).toBe(false);
      const one = createCopyFilter([{ exclude: ['bin/'], git: false }]);
      expect(one('.git', true)).toBe(false);
      expect(one('.git/config', false)).toBe(false);
      expect(one('bin', true)).toBe(false);
      expect(one('bin', false)).toBe(true);
    });
  });

  describe('Host copy', () => {
    // Tests HostCopy.sync() on a scratch host repository (`host/`) and a scratch host copy (`copy/`).

    let scratch: ScratchFolder;
    let host: string;
    let copy: HostCopy;
    const contents = [{ exclude: ['bin/', 'secret.txt'], git: false }];
    beforeEach(async () => {
      scratch = await createScratchFolder('host-copy-');
      host = join(scratch.path, 'host');
      await _write(host, { 'README.md': '# Host', 'src/a.cs': 'a', 'bin/out.dll': 'x', 'secret.txt': 's', 'showroom/index.html': 'o', '.git/HEAD': 'h' });
      await mkdir(join(scratch.path, 'copy'));
      copy = new HostCopy(host, join(scratch.path, 'copy'));
    });
    afterEach(() => scratch.remove());

    it('Copies what the contents copy, and writes the virtual files', async () => {
      await copy.sync(contents, [{ path: 'src/README.showcase-1.cs', content: 'v' }], 'showroom');
      expect(await _list(copy.folder)).toEqual(['README.md', 'src/', 'src/README.showcase-1.cs', 'src/a.cs']);
      expect(await readFile(join(copy.folder, 'src', 'README.showcase-1.cs'), 'utf8')).toBe('v');
    });

    it('Syncs changes on both sides, keeping what the contents leave out', async () => {
      await copy.sync(contents, [{ path: 'v.cs', content: 'v' }], 'showroom');
      // The host repository changes: an edit, a new file, a deleted file
      await writeFile(join(host, 'src', 'a.cs'), 'a, edited');
      await writeFile(join(host, 'src', 'b.cs'), 'b');
      await rm(join(host, 'README.md'));
      // The host copy changes: a build's output, an edit, a stray file, and a virtual file no longer there
      await _write(copy.folder, { 'bin/Debug/x.dll': 'built', 'stray.txt': 'stray' });
      await copy.sync(contents, [{ path: 'w.cs', content: 'w' }], 'showroom');
      expect(await _list(copy.folder)).toEqual(['bin/', 'bin/Debug/', 'bin/Debug/x.dll', 'src/', 'src/a.cs', 'src/b.cs', 'w.cs']);
      expect(await readFile(join(copy.folder, 'src', 'a.cs'), 'utf8')).toBe('a, edited');
      // An edit made in the host copy is undone
      await writeFile(join(copy.folder, 'src', 'b.cs'), 'b, changed in the copy');
      await copy.sync(contents, [{ path: 'w.cs', content: 'w2' }], 'showroom');
      expect(await readFile(join(copy.folder, 'src', 'b.cs'), 'utf8')).toBe('b');
      expect(await readFile(join(copy.folder, 'w.cs'), 'utf8')).toBe('w2');
    });

    it('Keeps links inside the root, makes absolute ones relative, and leaves out those leading outside it', async () => {
      await mkdir(join(scratch.path, 'outside'));
      await symlink('../README.md', join(host, 'src', 'relative.md'));
      await symlink(join(host, 'src', 'a.cs'), join(host, 'absolute.cs'));
      await symlink(join(scratch.path, 'outside'), join(host, 'out'));
      await symlink('../../outside', join(host, 'src', 'up'));
      await copy.sync(contents, [], 'showroom');
      expect(await _list(copy.folder)).toEqual(['README.md', 'absolute.cs -> src/a.cs', 'src/', 'src/a.cs', 'src/relative.md -> ../README.md']);
    });

    it('Never writes a virtual file through a link', async () => {
      await symlink(join(scratch.path, 'elsewhere'), join(copy.folder, 'docs'));
      await mkdir(join(scratch.path, 'elsewhere'));
      // A link the host repository doesn't have is removed first, so a folder of the host repository's takes its place
      await mkdir(join(host, 'docs'));
      await copy.sync(contents, [{ path: 'docs/v.cs', content: 'v' }]);
      expect((await lstat(join(copy.folder, 'docs'))).isDirectory()).toBe(true);
      expect(await readdir(join(scratch.path, 'elsewhere'))).toEqual([]);
      // A link of the host repository's own on the way is refused
      await rm(join(host, 'docs'), { recursive: true });
      await symlink('src', join(host, 'docs'));
      await expect(copy.sync(contents, [{ path: 'docs/v.cs', content: 'v' }])).rejects.toThrow('"docs" isn\'t a folder');
      expect(await readdir(join(host, 'src'))).toEqual(['a.cs']);
    });
  });

  describe('Run session', () => {
    // Tests createRunSession() in a scratch cache folder: its run folder, owner file and stop files, its folders, and disposing.

    let scratch: ScratchFolder;
    beforeEach(async () => (scratch = await createScratchFolder('run-session-')));
    afterEach(() => scratch.remove());

    it('Makes its run folder when first needed, with its owner file and stop files, its other folders when first needed, and removes it', async () => {
      const session = createRunSession({ cacheFolder: join(scratch.path, 'cache') });
      expect(await readdir(scratch.path)).toEqual([]);
      const folder = await session.getFolder();
      expect(await session.getFolder()).toBe(folder);
      // D1183, D1195 (.workflow/PLAN-P39-temporary-folders-and-serve-memory.md): the host copy's folders only when a showcase adapter needs them
      expect((await readdir(folder)).sort()).toEqual([OWNER_FILE, ...Object.keys(STOP_FILES)].sort());
      expect(JSON.parse(await readFile(join(folder, OWNER_FILE), 'utf8'))).toEqual({ ...getProcessIdentity(), version: getShowroomVersion() });
      expect(await readFile(join(folder, 'global.json'), 'utf8')).toBe('{}\n');
      const showcase = await session.getShowcaseFolder('README.md#1');
      expect(await session.getShowcaseFolder('README.md#1')).toBe(showcase);
      expect(await session.getShowcaseFolder('README.md#2')).not.toBe(showcase);
      expect(await session.getOwnFolder('scratch')).toBe(join(folder, 'scratch'));
      await session.getHostCopy(scratch.path);
      expect((await readdir(folder)).filter((name) => !name.includes('.'))).toEqual(expect.arrayContaining(['copy', 'scratch', 'showcases']));
      // Without Vite's folder, it is removed whole (D1214)
      await session.dispose();
      expect(await readdir(join(scratch.path, 'cache'))).toEqual([]);
    });

    it("Leaves its owner file once Vite's folder was handed out, registered for the command line's clean-up likewise", async () => {
      // D1200, D1214: Vite's late optimizer output goes with the folder at the next sweep
      const session = createRunSession({ cacheFolder: join(scratch.path, 'cache') });
      const vite = await session.getOwnFolder('vite');
      const folder = await session.getFolder();
      expect(vite).toBe(join(folder, 'vite'));
      expect(getRegisteredRunFolders()).toContain(folder);
      await session.dispose();
      expect(await readdir(folder)).toEqual([OWNER_FILE]);
      expect(getRegisteredRunFolders()).not.toContain(folder);
    });
  });

  describe('Stale run folders', () => {
    // Tests removeStaleRunFolders() on run folders written into a scratch cache folder by hand, with a given identity, liveness and start times, so
    // no real process is judged (D1183, D1192, D1193, D1205, D1207 in .workflow/PLAN-P39-temporary-folders-and-serve-memory.md).

    let scratch: ScratchFolder;
    beforeEach(async () => (scratch = await createScratchFolder('stale-')));
    afterEach(() => scratch.remove());

    const identity = { pid: 1, start: '100', host: 'here', boot: 'boot-1' };
    const owner = (pid: number, changes: object = {}) => ({ ...identity, pid, ...changes });

    /**
     * Writes run folders, each with an owner file, or none, and a file in it
     * @param folders Owner files by folder name (null for none)
     */
    async function write(folders: Record<string, object | null>): Promise<void> {
      for (const [name, value] of Object.entries(folders)) {
        await mkdir(join(scratch.path, name, 'vite'), { recursive: true });
        if (value !== null) await writeFile(join(scratch.path, name, OWNER_FILE), JSON.stringify(value));
      }
    }

    const judge = {
      identity,
      isAlive: (pid: number) => pid < 100,
      getStart: (pid: number) => (pid === 2 ? '100' : pid === 3 ? '999' : null),
    };

    it("Removes this machine's run folders whose process is gone, or whose PID another process took, and keeps every other", async () => {
      await write({
        'run-gone00': owner(500),
        'run-alive0': owner(2),
        'run-reused': owner(3),
        'run-noproc': owner(4),
        'run-unknwn': owner(5, { start: null }),
        'run-otherh': owner(500, { host: 'there' }),
        'run-otherb': owner(500, { boot: 'boot-2' }),
        'run-noown0': null,
        'run-badown': { pid: 'x' },
        'not-a-run0': owner(500),
      });
      await writeFile(join(scratch.path, 'run-file00'), '');
      const removed = await removeStaleRunFolders({ cacheFolder: scratch.path, ...judge });
      expect(removed.sort()).toEqual([join(scratch.path, 'run-gone00'), join(scratch.path, 'run-reused')]);
      expect((await readdir(scratch.path)).sort()).toEqual(
        ['not-a-run0', 'run-alive0', 'run-badown', 'run-file00', 'run-noown0', 'run-noproc', 'run-otherb', 'run-otherh', 'run-unknwn'].sort(),
      );
    });

    it("Also removes, with all, another machine's and those without a valid owner file, never one whose process may be alive", async () => {
      await write({ 'run-alive0': owner(2), 'run-unknwn': owner(5, { start: null }), 'run-otherh': owner(500, { host: 'there' }), 'run-noown0': null });
      await symlink(join(scratch.path, 'run-noown0'), join(scratch.path, 'run-link00'));
      await removeStaleRunFolders({ cacheFolder: scratch.path, all: true, ...judge });
      expect((await readdir(scratch.path)).sort()).toEqual(['run-alive0', 'run-link00', 'run-unknwn']);
    });

    it('Removes nothing from a cache folder that is missing', async () => {
      expect(await removeStaleRunFolders({ cacheFolder: join(scratch.path, 'missing'), ...judge })).toEqual([]);
    });
  });

  describe('Temporary leftovers', () => {
    // Tests removeTemporaryLeftovers() on folders written into a scratch folder standing for the OS temp folder, with a given user's id and platform
    // (D1184, D1196, D1211).

    let scratch: ScratchFolder;
    beforeEach(async () => (scratch = await createScratchFolder('leftovers-')));
    afterEach(() => scratch.remove());

    it("Removes the user's folders named as earlier versions named theirs, and nothing else", async () => {
      const names = ['showroom-abc123', 'showroom-showcases-def456', 'showroom-run-ghi789', 'tsshowcase-jkl012', 'showroom-notes', 'showroom-abc1234'];
      for (const name of names) await mkdir(join(scratch.path, name));
      await writeFile(join(scratch.path, 'showroom-file12'), '');
      await symlink(join(scratch.path, 'showroom-notes'), join(scratch.path, 'showroom-lnk123'));
      const uid = (await lstat(scratch.path)).uid;
      expect(await removeTemporaryLeftovers({ tmpFolder: scratch.path, uid: uid + 1, platform: 'linux' })).toEqual([]);
      const removed = await removeTemporaryLeftovers({ tmpFolder: scratch.path, uid, platform: 'linux' });
      expect(removed.length).toBe(4);
      expect((await readdir(scratch.path)).sort()).toEqual(['showroom-abc1234', 'showroom-file12', 'showroom-lnk123', 'showroom-notes']);
    });

    it('Ignores the owner on Windows, where a folder has no owner id', async () => {
      await mkdir(join(scratch.path, 'showroom-abc123'));
      expect(await removeTemporaryLeftovers({ tmpFolder: scratch.path, uid: -1, platform: 'win32' })).toEqual([join(scratch.path, 'showroom-abc123')]);
    });
  });

  describe('Run session, running', () => {
    // Tests run() with Node.js in a scratch cache folder (a showcase's stopped by its run's signal).

    let scratch: ScratchFolder;
    beforeEach(async () => (scratch = await createScratchFolder('run-session-')));
    afterEach(() => scratch.remove());

    it("Runs a command in the host copy, from the documentation file's folder, passing --pass-env's names to build steps only", async () => {
      const host = join(scratch.path, 'host');
      await _write(host, { 'docs/README.md': '# Docs' });
      const session = createRunSession({ cacheFolder: join(scratch.path, 'cache'), passEnv: ['SHOWROOM_TEST_PASSED'] });
      process.env.SHOWROOM_TEST_PASSED = 'passed';
      try {
        const copy = await session.getHostCopy(host);
        await copy.sync([{ exclude: [], git: false }], []);
        const hostCopy = session.createShowcaseHostCopy(copy, { root: host, folder: 'docs' });
        expect(hostCopy.root).toBe(copy.folder);
        const script = "console.log(process.cwd()); console.log(process.env.SHOWROOM_TEST_PASSED ?? 'none'); console.log(process.env.OWN)";
        const run = await hostCopy.run('node', ['-e', script], { phase: 'run', env: { OWN: 'own', TMPDIR: 'mine' } });
        expect(run.recording.lines.map((line) => line.text)).toEqual(['docs', 'none', 'own']);
        const build = await hostCopy.run('node', ['-e', script], { phase: 'build', cwd: '.' });
        expect(build.stdout).toBe('.\npassed\nundefined');
        await expect(hostCopy.run('node', [], { phase: 'run', cwd: '../..' })).rejects.toThrow('"cwd" leads outside the host copy');
        await expect(hostCopy.run('node', [], { phase: 'later' } as never)).rejects.toThrow('"phase" must be "build" or "run"');
        await expect(hostCopy.run('showroom-missing-command', [], { phase: 'run' })).rejects.toThrow('Command "showroom-missing-command" not found');
        await expect(hostCopy.run('../node', [], { phase: 'run' })).rejects.toThrow('not found');
        // A time limit no longer than its phase's
        const limited = await hostCopy.run('node', ['-e', 'setInterval(() => {}, 1000)'], { phase: 'run', timeLimit: 300 });
        expect(limited.recording).toMatchObject({ timedOut: true, timeLimit: 300 });
        // Outside the host copy, in the run folder (a host check's)
        const outside = await session.run('node', ['-e', 'console.log(process.cwd())'], { phase: 'build' }, { root: host });
        expect(outside.stdout).toBe('<run>');
      } finally {
        delete process.env.SHOWROOM_TEST_PASSED;
        await session.dispose();
      }
    });

    it("Kills a run phase's process once its run is aborted, refusing to start one after, but lets a build step run to its end", async () => {
      // D1008, D1010 (PLAN-P31-serve-runs.md): serve's aborted run stops a recorded showcase's program at once; a build step killed midway could
      // leave the showcase's own folder half written, so it is never stopped
      const host = join(scratch.path, 'host');
      await _write(host, { 'README.md': '# Host' });
      const session = createRunSession({ cacheFolder: join(scratch.path, 'cache') });
      try {
        const copy = await session.getHostCopy(host);
        await copy.sync([{ exclude: [], git: false }], []);
        const controller = new AbortController();
        const hostCopy = session.createShowcaseHostCopy(copy, { root: host, folder: '.', signal: controller.signal });
        const script = "console.log('started'); setTimeout(() => console.log('ended'), 600)";
        const running = hostCopy.run('node', ['-e', 'console.log("started"); setInterval(() => {}, 1000)'], { phase: 'run' });
        const building = hostCopy.run('node', ['-e', script], { phase: 'build' });
        await new Promise((done) => setTimeout(done, 300));
        expect(getLiveProcessCount()).toBe(2);
        controller.abort();
        const run = await running;
        expect(run.recording).toMatchObject({ timedOut: true });
        expect((await building).stdout).toBe('started\nended');
        await expect(hostCopy.run('node', ['-e', ''], { phase: 'run' })).rejects.toThrow('run(): the run was stopped');
        expect((await hostCopy.run('node', ['-e', 'console.log(1)'], { phase: 'build' })).stdout).toBe('1');
        expect(getLiveProcessCount()).toBe(0);
      } finally {
        await session.dispose();
      }
    });
  });
});
