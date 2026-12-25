import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Absolute path of this repository's root
 */
const _ROOT = fileURLToPath(new URL('.', import.meta.url));

/**
 * Test tiers beside `unit`, each a Vitest project of its own: real showcase adapter builds (`integration`), the command line on fixture copies
 * (`e2e`), and the dev server (`serve`)
 */
const _TIERS = ['integration', 'e2e', 'serve'] as const;

/**
 * Globs of the other tiers' test files, which the `unit` project leaves out although they end in `.test.*` too
 */
const _OTHER_TIERS = _TIERS.map((tier) => `src/**/*.${tier}.test.{js,jsx,ts,tsx}`);

/**
 * Absolute path of this clone's tests' cache folders, outside it (D1216 in .workflow/PLAN-P39-temporary-folders-and-serve-memory.md): in the user's
 * own cache folder, as `showroom`'s is, but apart from it (`showroom-tests/<hash of this clone's path>/`), so a test never touches the developer's
 * real cache, and `check` on this repository itself never sees a cache folder inside it (D1201)
 */
const _TEST_CACHE = join(
  process.env.XDG_CACHE_HOME && isAbsolute(process.env.XDG_CACHE_HOME)
    ? process.env.XDG_CACHE_HOME
    : process.platform === 'win32'
      ? (process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'))
      : process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Caches')
        : join(homedir(), '.cache'),
  'showroom-tests',
  createHash('sha256').update(_ROOT).digest('hex').slice(0, 16),
);

/**
 * Gets the environment variable naming a test project's own folder of this clone's tests' cache folders, where `useOwnCacheFolder()` makes the
 * folders it gives, created and removed by the project's global setup
 * @param project Name of the test project
 * @returns `SHOWROOM_TEST_CACHE`
 */
function _getTestCacheEnv(project: string): Record<string, string> {
  return { SHOWROOM_TEST_CACHE: join(_TEST_CACHE, project) };
}

/**
 * Gets the environment variables pointing a test project's OS temp folder into this repository, and its cache folder (`showroom`'s, and the user's
 * cache folder) into its own folder of this clone's tests' cache folders
 * @param tier Name of the test project
 * @returns `TMPDIR`, `TMP` and `TEMP`, all set to `node_modules/.cache/showroom-tests/tmp-<tier>/`; `SHOWROOM_TEST_CACHE`, and `XDG_CACHE_HOME`, set
 * to it; and `SHOWROOM_CACHE_DIR`, set to its `showroom/`
 */
function _getTemporaryFolderEnv(tier: string): Record<string, string> {
  const folder = join(_ROOT, 'node_modules', '.cache', 'showroom-tests', `tmp-${tier}`);
  const cache = _getTestCacheEnv(tier).SHOWROOM_TEST_CACHE;
  return { TMPDIR: folder, TMP: folder, TEMP: folder, SHOWROOM_TEST_CACHE: cache, XDG_CACHE_HOME: cache, SHOWROOM_CACHE_DIR: join(cache, 'showroom') };
}

export default defineConfig({
  test: {
    reporters: ['tree'],
    projects: [
      // Only defined when `VITEST_DEBUG=1`, so that an unfiltered run (plain `vitest`, CI, tools listing every project) does not run every test twice.
      // `vitest --project debug` without it fails with "No projects were found".
      ...(process.env.VITEST_DEBUG === '1'
        ? [
            {
              test: {
                name: 'debug',
                setupFiles: [],
                globalSetup: ['src/testing/setup/temporary-folder.ts'],
                env: _getTestCacheEnv('debug'),
                include: ['src/**/*.{test,unit.test,spec,unit.spec,debug,debug.test}.{js,jsx,ts,tsx}'],
                exclude: ['node_modules/**', 'dist/**'],
              },
            },
          ]
        : []),
      {
        // Test files are run twice: executed by the default pool for their runtime expectations, and type checked by `tsc` for their compile time
        // assertions. `include` and `typecheck.include` deliberately match the same files, which is why each test file is reported twice.
        // Type-only `*.test-d.*` / `*.spec-d.*` files are only type checked, and JavaScript files are only executed.
        test: {
          name: 'unit',
          setupFiles: [],
          globalSetup: ['src/testing/setup/temporary-folder.ts'],
          env: _getTestCacheEnv('unit'),
          include: ['src/**/*.{test,unit.test,spec,unit.spec}.{js,jsx,ts,tsx}'],
          exclude: ['node_modules/**', 'dist/**', ..._OTHER_TIERS],
          typecheck: {
            enabled: true,
            include: ['src/**/*.{test,unit.test,spec,unit.spec,test-d,spec-d}.{ts,tsx}'],
            exclude: ['node_modules/**', 'dist/**', ..._OTHER_TIERS],
            tsconfig: './tsconfig.json',
            // Vitest 5.0.1 documents, but does not apply, a default for this, but consumes it unguarded when spawning the checker
            spawnTimeout: 10000,
          },
        },
      },
      // The other test tiers, each told apart by its file name suffix: only executed, never type checked by Vitest (the `unit` project's `tsc` run
      // still reports type errors in them, as it checks the whole `tsconfig.json` program). Their OS temp folder is a folder of their own inside this
      // repository, and their cache folder one of their own outside it, created and removed by a global setup; every one of them also compiles
      // the showroom once per run, for the build workers (which run compiled code only), the builds and the dev servers; every one of them builds the shared Mermaid bundle once per hash of
      // what builds it, and the `integration` and `e2e` projects install the fixtures that carry a lockfile, once per lockfile.
      ..._TIERS.map((tier) => ({
        test: {
          name: tier,
          setupFiles: [],
          globalSetup: [
            'src/testing/setup/temporary-folder.ts',
            'src/testing/setup/app.ts',
            'src/testing/setup/mermaid.ts',
            ...(tier === 'integration' || tier === 'e2e' ? ['src/testing/setup/installs.ts'] : []),
          ],
          env: _getTemporaryFolderEnv(tier),
          include: [`src/**/*.${tier}.test.{js,jsx,ts,tsx}`],
          exclude: ['node_modules/**', 'dist/**'],
          testTimeout: 60000,
          hookTimeout: 60000,
        },
      })),
    ],
  },
});
