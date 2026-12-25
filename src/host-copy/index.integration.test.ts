/**
 * Integration tests of the run session's owner file: a process killed with SIGKILL leaves its run folder, which the next sweep removes.
 */

import { execFile } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, inject, it } from 'vitest';
import { OWNER_FILE } from '../processes/index.js';
import { createScratchFolder } from '../testing/index.js';
import { removeStaleRunFolders } from './index.js';

describe('host-copy (integration)', () => {
  // Runs the compiled showroom (`inject('appDir')`: a child process loads its modules with Node itself) in a child process that makes a run session
  // in a scratch cache folder, hands out Vite's folder and kills itself with SIGKILL, as a crash or `kill -9` would (D1183, D1207 in
  // .workflow/PLAN-P39-temporary-folders-and-serve-memory.md); then sweeps the cache folder as the next start would.

  it('Sweeps the run folder a process killed with SIGKILL left behind', async () => {
    const scratch = await createScratchFolder('killed-');
    try {
      const module = pathToFileURL(join(inject('appDir'), '..', 'host-copy', 'index.js')).href;
      const script = [
        `const { createRunSession } = await import(${JSON.stringify(module)});`,
        'const session = createRunSession();',
        "await session.getOwnFolder('vite');",
        'console.log(await session.getFolder());',
        "process.kill(process.pid, 'SIGKILL');",
      ].join('\n');
      const folder = await new Promise<string>((resolve) => {
        execFile(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, SHOWROOM_CACHE_DIR: scratch.path } }, (_error, stdout) =>
          resolve(stdout.trim()),
        );
      });
      expect(folder.startsWith(join(scratch.path, 'run-'))).toBe(true);
      // Nothing cleaned up: the whole run folder is left, its owner file naming the killed process
      expect((await readdir(folder)).sort()).toEqual(expect.arrayContaining([OWNER_FILE, 'vite']));
      expect(await removeStaleRunFolders({ cacheFolder: scratch.path })).toEqual([folder]);
      expect(await readdir(scratch.path)).toEqual([]);
    } finally {
      await scratch.remove();
    }
  });
});
