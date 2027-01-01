/**
 * The build cache: built-in showcase adapters' build results kept between runs, in the user's cache folder, one folder per host repository and one
 * generation per mode, reused instead of building a showcase again while its key and every file its build read are unchanged. Used by
 * buildShowcases() on the main thread, and by `showroom cache clear`. Node code, internal, never re-exported.
 */

import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deserialize, serialize } from 'node:v8';
import type { ShowcaseBuildFile, ShowcaseBuildIssue, ShowcaseBuildRequest } from '../adapters/showcase/index.js';
import { findAngular } from '../adapters/showcase/angular/compile/index.js';
import { findTsConfig, findTypeScript, readPackageJson, resolvePackage } from '../adapters/showcase/ts/typecheck/index.js';
import type { VirtualFile } from '../host/index.js';
import { getFolder } from '../markdown/index.js';
import { removeStaleRunFolders, removeTemporaryLeftovers, type RemoveStaleRunFoldersOptions } from '../host-copy/index.js';
import { getCacheFolder, getShowroomVersion as getOwnVersion } from '../processes/index.js';
import { hostname } from 'node:os';

// #region Folders

/**
 * Name of the build cache's folder in `showroom`'s folder of the user's cache folder (see getCacheFolder())
 */
export const BUILD_CACHE_FOLDER = 'builds';

/**
 * Gets the folder holding every host repository's build cache: `<user's cache folder>/showroom/builds`
 * @param cacheFolder `showroom`'s folder in the user's cache folder (see getCacheFolder())
 * @returns Its absolute path
 */
export function getBuildCacheRoot(cacheFolder: string = getCacheFolder()): string {
  return join(cacheFolder, BUILD_CACHE_FOLDER);
}

/**
 * Gets a host repository's build cache folder: `<user's cache folder>/showroom/builds/<hash of the root's absolute path>`, so a copy of a host
 * repository starts empty
 * @param root Path of the host repository's root
 * @param cacheFolder `showroom`'s folder in the user's cache folder (see getCacheFolder())
 * @returns Its absolute path
 */
export function getBuildCacheFolder(root: string, cacheFolder: string = getCacheFolder()): string {
  return join(getBuildCacheRoot(cacheFolder), createHash('sha256').update(resolve(root)).digest('hex').slice(0, 16));
}

/**
 * Name of the file in a host repository's build cache folder recording its root and the machine (D1199), written before its first entry
 */
export const ROOT_FILE = 'root.json';

/**
 * Writes a host repository's build cache folder's root file, if it has none yet
 * @param root Absolute path of the host repository's root
 * @param cacheFolder `showroom`'s cache folder (see getCacheFolder())
 */
export async function writeBuildCacheRoot(root: string, cacheFolder: string = getCacheFolder()): Promise<void> {
  const folder = getBuildCacheFolder(root, cacheFolder);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, ROOT_FILE), JSON.stringify({ root: resolve(root), host: hostname() }), { flag: 'wx' }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  });
}

/**
 * Removes the build caches of deleted host repositories (D1199, D1206): each host repository's folder whose root file names this machine and a root
 * that is gone (`ENOENT`, `ENOTDIR`) or isn't a folder; any other error, a folder without a root file, or another machine's, is kept
 * @param options `showroom`'s cache folder, and this machine's host name
 * @returns The absolute paths of the folders removed
 */
export async function removeDeletedRootCaches({ cacheFolder = getCacheFolder(), host = hostname() }: { cacheFolder?: string; host?: string } = {}): Promise<
  string[]
> {
  const removed: string[] = [];
  const builds = getBuildCacheRoot(cacheFolder);
  for (const name of await readdir(builds).catch(() => [] as string[])) {
    const folder = join(builds, name);
    let recorded: { root?: unknown; host?: unknown };
    try {
      recorded = JSON.parse(await readFile(join(folder, ROOT_FILE), 'utf8')) as typeof recorded;
    } catch (_err) {
      continue;
    }
    if (typeof recorded.root !== 'string' || recorded.host !== host) continue;
    const gone = await stat(recorded.root).then(
      (stats) => !stats.isDirectory(),
      (err: NodeJS.ErrnoException) => err.code === 'ENOENT' || err.code === 'ENOTDIR',
    );
    if (!gone) continue;
    try {
      await rm(folder, { recursive: true, force: true, maxRetries: 3 });
      removed.push(folder);
    } catch (_err) {
      // Left for the next sweep
    }
  }
  return removed;
}

/**
 * Represents the options of clearing `showroom`'s cache folder (`showroom cache clear`)
 */
export type ClearCacheOptions = ({ root: string; all?: false } | { all: true }) &
  Omit<RemoveStaleRunFoldersOptions, 'all' | 'cacheFolder'> & {
    /**
     * `showroom`'s cache folder; the current one if not given (see getCacheFolder())
     */
    cacheFolder?: string;
    /**
     * The OS temp folder, the user's id and the platform, for the leftovers of earlier versions (see removeTemporaryLeftovers())
     */
    leftovers?: Parameters<typeof removeTemporaryLeftovers>[0];
  };

/**
 * Clears `showroom`'s cache folder: empties the build cache of a host repository, or with `all` every host repository's; removes the stale run
 * folders (see removeStaleRunFolders()), and the build caches of deleted host repositories (see removeDeletedRootCaches()); with `all`, also every
 * run folder not known to be alive and the OS temp folder's leftovers of earlier versions (see removeTemporaryLeftovers())
 * @param options What to clear, and where
 * @returns A line for each kind of thing removed
 */
export async function clearCache(options: ClearCacheOptions): Promise<string[]> {
  const { cacheFolder = getCacheFolder(), leftovers, ...judge } = options;
  const lines = [`Emptied the build cache: ${await clearBuildCache(options.all ? { all: true, cacheFolder } : { root: options.root, cacheFolder })}`];
  const deleted = options.all ? [] : await removeDeletedRootCaches({ cacheFolder, ...(judge.identity ? { host: judge.identity.host } : {}) });
  if (deleted.length) lines.push(`Removed the build caches of ${deleted.length} deleted host ${deleted.length === 1 ? 'repository' : 'repositories'}`);
  const runs = await removeStaleRunFolders({ ...judge, cacheFolder, all: options.all === true });
  if (runs.length) lines.push(`Removed ${runs.length} stale run ${runs.length === 1 ? 'folder' : 'folders'} from ${cacheFolder}`);
  if (options.all) {
    const removed = await removeTemporaryLeftovers(leftovers);
    if (removed.length)
      lines.push(`Removed ${removed.length} temporary ${removed.length === 1 ? 'folder' : 'folders'} of earlier versions from ${dirname(removed[0])}`);
  }
  return lines;
}

/**
 * Empties the build cache: a host repository's, or every host repository's
 * @param options The host repository's root, or `all`; and `showroom`'s folder in the user's cache folder
 * @returns The folder removed
 */
export async function clearBuildCache(options: { root: string; all?: false; cacheFolder?: string } | { all: true; cacheFolder?: string }): Promise<string> {
  const folder = options.all ? getBuildCacheRoot(options.cacheFolder) : getBuildCacheFolder(options.root, options.cacheFolder);
  await rm(folder, { recursive: true, force: true });
  return folder;
}

// #endregion

// #region What is cached

/**
 * Showcase adapters whose showcases are cached: the built-in ones that aren't recorded and use no host copy
 */
export const CACHED_SHOWCASE_ADAPTERS: readonly string[] = ['ts', 'react', 'angular', 'html', 'jsonschema'];

/**
 * Represents a showcase adapter's checked build result, as an entry of the build cache holds it: its page and files, the files it read, its checks,
 * its issues (warnings only: a result with an error is never cached), and the warnings about what was left out of it
 */
export interface CachedBuildResult {
  page: string;
  files: ShowcaseBuildFile[];
  reads: string[];
  checks: string[];
  issues: ShowcaseBuildIssue[];
  warnings: string[];
}

// #endregion

// #region Key

/**
 * Version of the entries' format, in every key, so a `showroom` writing them differently never reads an older one
 */
const _FORMAT = 3;

/**
 * Names of the lockfiles in the key, in every folder from a documentation file's up to the file system's root
 */
export const LOCKFILES: readonly string[] = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml'];

/**
 * Gets what a build uses of its request, for the build cache's key: the showcase adapter's name, the showcase's id, kind, entry point,
 * documentation file, options and included files; its own folder's virtual files (each one's path, content and whether it is named); the path of
 * every virtual file of the host repository; the mode, the project, the stack and the targets (their browsers, queries and sources, so a changed
 * or moved config, or new `caniuse-lite` data, rebuilds). Never a line, an offset, the views, tabs or `overlay`, the
 * scratch folder or the root's absolute path.
 * @param request The build request
 * @returns The projection, a plain value
 */
export function getBuildCacheRequest(request: Omit<ShowcaseBuildRequest, 'hostCopy' | 'showcaseFolder'>): unknown {
  const { showcase, options, virtualFiles, hostVirtualFiles, mode, project, stack, targets } = request;
  return {
    adapter: showcase.adapter,
    id: showcase.id,
    kind: showcase.kind,
    entry: showcase.entry,
    documentation: showcase.documentation,
    options: options ?? null,
    include: showcase.include,
    virtualFiles: virtualFiles.map(({ path, content, named }) => ({ path, content, named })),
    hostVirtualFiles: hostVirtualFiles.map(({ path }) => path).sort(),
    mode,
    project,
    stack,
    targets,
  };
}

/**
 * Turns a value into JSON with every object's keys sorted, so equal values give equal text
 * @param value The value
 * @returns The JSON
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}

/**
 * Gets the SHA-256 of a text or bytes, in hexadecimal
 * @param content The content
 * @returns The hash
 */
function _hash(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * The folder `showroom`'s own modules are in: `dist/` when compiled, `src/` in the tests
 */
const _OWN_FOLDER = fileURLToPath(new URL('../', import.meta.url));

/**
 * Folders of `showroom`'s own modules its build hash leaves out: the showroom's and the shared Mermaid bundle's
 */
const _UNHASHED_FOLDERS: readonly string[] = ['app', 'mermaid'];

/**
 * `showroom`'s build hash, computed once per process
 */
let _ownHash: Promise<string> | undefined;

/**
 * Gets `showroom`'s build hash: the SHA-256 of its compiled modules (the package's `.js` files outside `app/` and `mermaid/`; in the tests, `src/`'s
 * `.ts` files outside `app/`), each path and content preceded by its length, computed once per process
 * @returns The hash
 */
export function getShowroomBuildHash(): Promise<string> {
  _ownHash ??= (async () => {
    const extension = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
    const hash = createHash('sha256');
    const entries = await readdir(_OWN_FOLDER, { recursive: true, withFileTypes: true });
    const paths = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
      .map((entry) => relative(_OWN_FOLDER, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .filter((path) => !_UNHASHED_FOLDERS.includes(path.split('/')[0]))
      .sort();
    for (const path of paths) {
      const content = await readFile(join(_OWN_FOLDER, ...path.split('/')));
      hash.update(`${Buffer.byteLength(path)}:${path}${content.byteLength}:`);
      hash.update(content);
    }
    return hash.digest('hex');
  })();
  return _ownHash;
}

/**
 * Gets `showroom`'s own version, from its `package.json`
 * @returns The version, or an empty string if it can't be read
 */
export function getShowroomVersion(): string {
  return getOwnVersion();
}

/**
 * Gets the version of a package a folder resolves
 * @param folder Absolute path of the folder
 * @param name The package's name
 * @returns Its version, or null if it isn't found or has none
 */
function _getVersion(folder: string, name: string): string | null {
  const found = resolvePackage(folder, name);
  const version = found === undefined ? undefined : readPackageJson(found)?.version;
  return typeof version === 'string' ? version : null;
}

/**
 * Gets the versions in a showcase's key of the host's tools its showcase adapter builds with, found from its documentation file's folder: for
 * `angular`, every Angular package's and the TypeScript its `@angular/compiler-cli` resolves; for `ts` and `react`, TypeScript's (and React's)
 * @param adapter Name of the showcase adapter
 * @param folder Absolute path of the documentation file's folder
 * @returns The versions, by package name (null for one not found)
 */
export function getToolVersions(adapter: string, folder: string): Record<string, string | null> {
  if (adapter === 'angular') {
    const found = findAngular(folder);
    return {
      ...Object.fromEntries(Object.entries(found.packages).map(([name, value]) => [name, value?.version ?? null])),
      typescript: found.typeScript?.version ?? null,
    };
  }
  if (adapter === 'ts' || adapter === 'react') {
    return {
      typescript: findTypeScript(folder)?.version ?? null,
      ...(adapter === 'react' ? { react: _getVersion(folder, 'react'), 'react-dom': _getVersion(folder, 'react-dom') } : {}),
    };
  }
  return {};
}

/**
 * Gets the versions of the bundler `showroom` builds with, and of `@ofzza/tsschema`, which its own ranges leave free, resolved from its own folder
 * @returns The versions, by package name (null for one not found)
 */
export function getOwnToolVersions(): Record<string, string | null> {
  const vite = resolvePackage(_OWN_FOLDER, 'vite');
  return {
    vite: _getVersion(_OWN_FOLDER, 'vite'),
    rolldown: vite === undefined ? null : _getVersion(vite, 'rolldown'),
    '@ofzza/tsschema': _getVersion(_OWN_FOLDER, '@ofzza/tsschema'),
  };
}

// #endregion

// #region The cache

/**
 * Represents the head of an entry of the build cache, as stored: an entry's file holds its length (4 bytes, big-endian), the head, then the checked
 * build result (its texts as UTF-8 bytes, _StoredResult), each serialized with `node:v8`, so a lookup reads the head alone, and the result (with its source maps, in development mode) is read
 * only when it is used
 */
interface _EntryHead {
  /**
   * The key it was stored under, whole
   */
  key: string;
  /**
   * The files the build read, each with the hash of its content then (null for a missing one): relative to the root, POSIX-style, or absolute
   */
  reads: [string, string | null][];
}

/**
 * Represents a file of a checked build result, as an entry of the build cache stores it: a text as its UTF-8 bytes, as `node:v8` would store it as
 * UTF-16, two bytes a character, once it holds a character outside Latin-1 (most bundles and source maps do: on blox, a development cache of 3.3 GB
 * of files took 6.7 GB); a text that isn't well-formed (a lone surrogate) stays a string, as UTF-8 can't hold it
 */
interface _StoredFile {
  /**
   * POSIX-style path of the file, relative to the showcase frame's folder
   */
  path: string;
  /**
   * Its content: bytes, a text's UTF-8 bytes, or a text that isn't well-formed
   */
  content: string | Uint8Array;
  /**
   * Whether its bytes are a text's
   */
  text: boolean;
}

/**
 * Represents a checked build result, as an entry of the build cache stores it, its texts as UTF-8 bytes
 */
interface _StoredResult extends Omit<CachedBuildResult, 'files'> {
  files: _StoredFile[];
}

/**
 * Turns a checked build result into what an entry stores, each well-formed text as its UTF-8 bytes
 * @param result The checked build result
 * @returns What the entry stores
 */
function _toStoredResult(result: CachedBuildResult): _StoredResult {
  const encoder = new TextEncoder();
  return {
    ...result,
    files: result.files.map(({ path, content }) =>
      typeof content === 'string' && content.isWellFormed() ? { path, content: encoder.encode(content), text: true } : { path, content, text: false },
    ),
  };
}

/**
 * Turns what an entry stores back into the checked build result: its texts decoded (a byte order mark kept), its bytes a plain Uint8Array
 * @param stored What the entry stores
 * @returns The checked build result
 */
function _fromStoredResult(stored: _StoredResult): CachedBuildResult {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  return {
    ...stored,
    files: stored.files.map(({ path, content, text }) => {
      if (typeof content === 'string') return { path, content };
      // node:v8 gives a Buffer back, a Uint8Array of its own prototype
      const bytes = new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
      return { path, content: text ? decoder.decode(bytes) : bytes };
    }),
  };
}

/**
 * Reads an entry's head
 * @param path Path of the entry's file
 * @returns Its head
 */
async function _readEntryHead(path: string): Promise<_EntryHead> {
  const file = await open(path, 'r');
  try {
    const length = Buffer.alloc(4);
    if ((await file.read(length, 0, 4, 0)).bytesRead !== 4) throw new Error('An entry too short');
    const head = Buffer.alloc(length.readUInt32BE(0));
    if ((await file.read(head, 0, head.length, 4)).bytesRead !== head.length) throw new Error('An entry too short');
    return deserialize(head) as _EntryHead;
  } finally {
    await file.close();
  }
}

/**
 * Represents the options of a run's build cache
 */
export interface BuildCacheOptions {
  /**
   * Absolute path of the host repository's root
   */
  root: string;
  /**
   * Mode the run builds in: each has an entries' generation of its own
   */
  mode: 'development' | 'production';
  /**
   * Every virtual file of the host repository: a read naming one is its documentation file's
   */
  virtualFiles: readonly VirtualFile[];
  /**
   * `showroom`'s folder in the user's cache folder (see getCacheFolder()); the current one if not given
   */
  cacheFolder?: string;
}

/**
 * Represents a showcase looked up in the build cache: its key, the files its build reads that its result can't name, and whether it is a hit (its
 * cached build result read by `load()`, when it is used)
 */
export interface BuildCacheLookup {
  /**
   * Its key, to store its build result under on a miss
   */
  key: string;
  /**
   * Absolute paths of the files its showcase adapter's build reads that its result can't name (the nearest tsconfig, which Vite reads too)
   */
  implicitReads: string[];
  /**
   * True when its entry's key and every file its build read are unchanged
   */
  hit: boolean;
}

/**
 * Represents a run's build cache
 */
export interface BuildCache {
  /**
   * Looks a showcase up: its key, and a hit while its key and every file its build read are unchanged, reading only its entry's head; a miss when
   * anything can't be read (an entry another run removed, or one written in another format)
   * @param request The showcase's build request
   * @returns Its key, and whether it is a hit, its entry's result left unread
   */
  lookup(request: Omit<ShowcaseBuildRequest, 'hostCopy' | 'showcaseFolder'>): Promise<BuildCacheLookup>;
  /**
   * Reads a hit's cached build result, its bytes as plain `Uint8Array`s; read only when it is used, so a run never holds every hit's result at once
   * @param lookup The showcase's lookup
   * @returns Its cached build result, or undefined for a miss, or an entry that can't be read any more (another run removed it)
   */
  load(lookup: BuildCacheLookup): Promise<CachedBuildResult | undefined>;
  /**
   * Stores a showcase's checked build result under its key, unless it has an error, or a file it read changed since the run started; an entry
   * is written to a temporary file and renamed into place, and failing to write it fails nothing
   * @param lookup The showcase's lookup, a miss
   * @param result Its checked build result
   * @param outsideReads Absolute paths of the files its build read outside the host repository's root
   */
  store(lookup: BuildCacheLookup, result: CachedBuildResult, outsideReads?: readonly string[]): Promise<void>;
  /**
   * Removes the mode's entries the run didn't use (looked up as a hit, or stored); called after a run that looked up every cacheable showcase
   */
  prune(): Promise<void>;
}

/**
 * Age of a temporary entry file after which pruning removes it, as the run writing it is gone (in milliseconds)
 */
const _TEMPORARY_AGE = 60 * 60 * 1000;

/**
 * Extension of an entry's file
 */
const _ENTRY_EXTENSION = '.entry';

/**
 * Creates a run's build cache. It reads each file's content once per run, and the environment of each documentation file's folder once per run.
 * @param options The host repository, the mode, the virtual files and the cache folder
 * @returns The build cache
 */
export function createBuildCache({ root, mode, virtualFiles, cacheFolder }: BuildCacheOptions): BuildCache {
  const folder = join(getBuildCacheFolder(root, cacheFolder), mode);
  let rootWritten: Promise<void> | undefined;
  const writeRoot = () => (rootWritten ??= writeBuildCacheRoot(root, cacheFolder));
  const started = Date.now();
  const used = new Set<string>();
  const hashes = new Map<string, Promise<string | null>>();
  const lockfiles = new Map<string, Promise<[string, string | null][]>>();
  const environments = new Map<string, Promise<string>>();
  const documentationOf = new Map(virtualFiles.map((file) => [file.path, file.documentation]));

  /**
   * Gets the absolute path of a read: a virtual file's documentation file's, a path relative to the root, or an absolute path as it is
   */
  const toAbsolute = (path: string): string => (isAbsolute(path) ? path : join(root, ...(documentationOf.get(path) ?? path).split('/')));

  /**
   * Gets the hash of a file's content, once per run
   */
  const hashFile = (path: string): Promise<string | null> => {
    const absolute = toAbsolute(path);
    let hash = hashes.get(absolute);
    if (!hash) {
      hash = readFile(absolute).then(_hash, () => null);
      hashes.set(absolute, hash);
    }
    return hash;
  };

  /**
   * Gets the lockfiles of a folder and of every folder above it, each with its content's hash, once per folder per run
   */
  const getLockfiles = (from: string): Promise<[string, string | null][]> => {
    let found = lockfiles.get(from);
    if (!found) {
      const parent = dirname(from);
      found = (async () => {
        const own = await Promise.all(LOCKFILES.map(async (name): Promise<[string, string | null]> => [join(from, name), await hashFile(join(from, name))]));
        return [...own.filter(([, hash]) => hash !== null), ...(parent === from ? [] : await getLockfiles(parent))];
      })();
      lockfiles.set(from, found);
    }
    return found;
  };

  /**
   * Gets the environment of a showcase adapter's showcases in a documentation file's folder, as text in their key: the format, Node's version,
   * `showroom`'s version and build hash, its bundler's versions, the lockfiles and the host's tools' versions
   */
  const getEnvironment = (adapter: string, documentationFolder: string): Promise<string> => {
    const id = `${adapter}\0${documentationFolder}`;
    let environment = environments.get(id);
    if (!environment) {
      const from = join(root, ...documentationFolder.split('/').filter(Boolean));
      environment = (async () =>
        stableStringify({
          format: _FORMAT,
          node: process.versions.node,
          showroom: getShowroomVersion(),
          build: await getShowroomBuildHash(),
          tools: { ...getOwnToolVersions(), ...getToolVersions(adapter, from) },
          lockfiles: (await getLockfiles(from)).map(([path, hash]) => [relative(root, path).split(sep).join('/'), hash]),
        }))();
      environments.set(id, environment);
    }
    return environment;
  };

  /**
   * Gets the files a showcase adapter's build reads that its result can't name: the nearest tsconfig, which Vite reads too, for `ts`, `react` and
   * `angular`
   */
  const getImplicitReads = (adapter: string, documentation: string): string[] => {
    if (adapter !== 'ts' && adapter !== 'react' && adapter !== 'angular') return [];
    const tsconfig = findTsConfig(root, join(root, ...getFolder(documentation).split('/').filter(Boolean)));
    return tsconfig === undefined ? [] : [tsconfig];
  };

  /**
   * Gets an entry's file
   */
  const getEntryPath = (key: string): string => join(folder, `${_hash(key)}${_ENTRY_EXTENSION}`);

  /**
   * Gets every read's hash now
   */
  const hashReads = (paths: readonly string[]): Promise<[string, string | null][]> =>
    Promise.all([...new Set(paths)].map(async (path): Promise<[string, string | null]> => [path, await hashFile(path)]));

  return {
    async lookup(request) {
      const { showcase } = request;
      const environment = await getEnvironment(showcase.adapter, getFolder(showcase.documentation));
      const key = `${environment}\n${stableStringify(getBuildCacheRequest(request))}`;
      const implicitReads = getImplicitReads(showcase.adapter, showcase.documentation);
      const miss = { key, implicitReads, hit: false };
      const path = getEntryPath(key);
      try {
        const entry = await _readEntryHead(path);
        if (entry.key !== key) return miss;
        // A nearer tsconfig made since is a file the entry never read
        if (!implicitReads.every((read) => entry.reads.some(([path]) => path === read))) return miss;
        const current = await hashReads(entry.reads.map(([read]) => read));
        if (current.some(([, hash], index) => hash !== entry.reads[index][1])) return miss;
        used.add(path);
        return { ...miss, hit: true };
      } catch (_err) {
        return miss;
      }
    },

    async load({ key, hit }) {
      if (!hit) return undefined;
      try {
        const content = await readFile(getEntryPath(key));
        const length = content.readUInt32BE(0);
        if ((deserialize(content.subarray(4, 4 + length)) as _EntryHead).key !== key) return undefined;
        return _fromStoredResult(deserialize(content.subarray(4 + length)) as _StoredResult);
      } catch (_err) {
        return undefined;
      }
    },

    async store({ key, implicitReads }, result, outsideReads = []) {
      if (result.issues.some((issue) => issue.severity === 'error')) return;
      const paths = [...new Set([...result.reads, ...outsideReads, ...implicitReads])];
      const path = getEntryPath(key);
      try {
        // A file changed since the run started may have changed after the build read it: its hash now would be wrong
        for (const read of paths) {
          const changed = await stat(toAbsolute(read)).then(
            (stats) => stats.mtimeMs > started,
            () => false,
          );
          if (changed) return;
        }
        const head = serialize({ key, reads: await hashReads(paths) } satisfies _EntryHead);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(head.length, 0);
        await mkdir(folder, { recursive: true });
        await writeRoot();
        const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
        await writeFile(temporary, Buffer.concat([length, head, serialize(_toStoredResult(result))]));
        try {
          await rename(temporary, path);
        } catch (err) {
          await rm(temporary, { force: true });
          throw err;
        }
        used.add(path);
      } catch (_err) {
        // A build cache that can't be written fails nothing
      }
    },

    async prune() {
      let names: string[];
      try {
        names = await readdir(folder);
      } catch (_err) {
        return;
      }
      await Promise.all(
        names.map(async (name) => {
          const path = join(folder, name);
          try {
            if (name.endsWith(_ENTRY_EXTENSION)) {
              if (!used.has(path)) await rm(path, { force: true });
            } else if (name.endsWith('.tmp') && Date.now() - (await stat(path)).mtimeMs > _TEMPORARY_AGE) {
              await rm(path, { force: true });
            }
          } catch (_err) {
            // Another run removed it
          }
        }),
      );
    },
  };
}

// #endregion
