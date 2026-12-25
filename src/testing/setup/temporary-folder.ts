/**
 * Global setup of every test project: creates the temporary folder the `integration`, `e2e` and `serve` projects' `TMPDIR`, `TMP` and `TEMP` point
 * at, and every project's own folder of this clone's tests' cache folders (`SHOWROOM_TEST_CACHE`), both set in `vite.config.ts`, emptied first of
 * what a killed run left there, and removes them once their tests are done
 */

import { mkdir, rm, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { TestProject } from 'vitest/node';

/**
 * Creates the project's temporary folder and cache folder, empty
 * @param project The test project
 * @returns The teardown, removing the folders
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const { TMPDIR, SHOWROOM_TEST_CACHE } = project.config.env;
  if (!SHOWROOM_TEST_CACHE) throw new Error(`The test project "${project.name}" sets no SHOWROOM_TEST_CACHE`);
  const folders = [TMPDIR, SHOWROOM_TEST_CACHE].filter((folder): folder is string => !!folder);
  for (const folder of folders) {
    await rm(folder, { recursive: true, force: true });
    await mkdir(folder, { recursive: true });
  }
  return async () => {
    for (const folder of folders) await rm(folder, { recursive: true, force: true });
    // The clone's folder and `showroom-tests/` once empty, so a finished run leaves nothing outside the repository; another project's still running
    // keeps them (ENOTEMPTY)
    for (const parent of [dirname(SHOWROOM_TEST_CACHE), dirname(dirname(SHOWROOM_TEST_CACHE))]) await rmdir(parent).catch(() => undefined);
  };
}
