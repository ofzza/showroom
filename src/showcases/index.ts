/**
 * Showcase builds: building every showcase of a host repository into its showcase frame, in memory (its source maps on disk, when given a folder for
 * them), or its recording, with its showcase adapter, and adding the frame script to each showcase frame page; the host copy, synced before any build when a showcase adapter uses it; checking what showcase
 * adapters return, a recording's `runtime` check, and placing their errors in the documentation. Used by `check --showcases`, `serve` and `build`.
 * Node code, internal, never re-exported.
 */

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import type {
  ShowcaseAdapter,
  ShowcaseBuildFile,
  ShowcaseBuildIssue,
  ShowcaseBuildRequest,
  ShowcaseConsoleLine,
  ShowcaseRecording,
} from '../adapters/showcase/index.js';
import { findTsConfig } from '../adapters/showcase/ts/typecheck/index.js';
import {
  CACHED_SHOWCASE_ADAPTERS,
  createBuildCache,
  removeDeletedRootCaches,
  type BuildCache,
  type BuildCacheLookup,
  type CachedBuildResult,
} from '../build-cache/index.js';
import {
  createShowcaseAdapter,
  getShowcaseAdapterEnvironmentNames,
  loadCustomShowcaseAdapters,
  usesMermaidBundle,
} from '../adapters/showcase/registry/index.js';
import type { ShownIssue } from '../app/host/index.js';
import type { CheckIssue } from '../cli/check/index.js';
import { getShowcaseProject, resolveStack } from '../adapters/stack/resolve/index.js';
import { resolveOutputFolder } from '../cli/check/internal/index.js';
import { CONFIGURATION_FILE_NAME, type Configuration } from '../configuration/index.js';
import { getFrameScript } from '../frame/index.js';
import { createTargetsResolver } from '../targets/index.js';
import type { HostInformation, Showcase, VirtualFile } from '../host/index.js';
import { createRunSession, removeStaleRunFolders, type HostCopy, type RunSession } from '../host-copy/index.js';
import { getFolder } from '../markdown/index.js';
import { buildGroup } from './worker/index.js';
import type { BuildWorkerCloseError, BuildWorkerData, BuildWorkerJob, BuildWorkerMessage, BuildWorkerOutcome, BuildWorkerRequest } from './worker/index.js';

// #region Showcase frames

/**
 * Represents a file of a built showcase frame kept on disk instead of in memory (see BuildShowcasesOptions' `framesFolder`)
 */
export interface ShowcaseFrameDiskFile {
  /**
   * POSIX-style path of the file, relative to the showcase frame's folder
   */
  path: string;
  /**
   * Absolute path of the file on disk
   */
  disk: string;
  /**
   * Never set: the content is on disk
   */
  content?: undefined;
}

/**
 * Represents a file of a built showcase frame: its content in memory, or its path on disk
 */
export type ShowcaseFrameFile = ShowcaseBuildFile | ShowcaseFrameDiskFile;

/**
 * Checks if a showcase frame's file is kept on disk
 * @param file The file
 * @returns True if its content is on disk, not in memory
 */
export function isShowcaseFrameDiskFile(file: ShowcaseFrameFile): file is ShowcaseFrameDiskFile {
  return 'disk' in file && typeof file.disk === 'string';
}

/**
 * Extension of the source map files a showcase frame's files may hold, which buildShowcases() keeps on disk when given a folder for them
 */
export const SOURCE_MAP_EXTENSION = '.map';

/**
 * Represents a built showcase frame: its files, with the frame script in its page, in memory, or all on disk when they are kept there
 */
export interface ShowcaseFrame {
  /**
   * POSIX-style path of the showcase frame's folder, relative to the output folder (see getShowcaseFrameFolder())
   */
  folder: string;
  /**
   * POSIX-style path of the showcase frame's page among its files
   */
  page: string;
  /**
   * Files of the showcase frame, by POSIX-style path relative to its folder; in memory, the page's content is a string; kept on disk, every file is,
   * the page included (D1213)
   */
  files: ShowcaseFrameFile[];
  /**
   * Hash of the showcase frame's content, as getShowcaseFrameHash() gives it for its files as built (before any is kept on disk); buildShowcases()
   * always sets it, and it is computed from the files when left out, which must then all be in memory
   */
  hash?: string;
  /**
   * The whole SHA-256 of the showcase frame's content, of which `hash` is the first 8 digits (see getShowcaseFrameDigest()); buildShowcases() always
   * sets it, and a later run given this frame as a served one (BuildShowcasesOptions' `servedFrames`) reuses its files on disk when its own frame's
   * digest is the same (D1326, D1327)
   */
  digest?: string;
  /**
   * POSIX-style paths, relative to the host repository's root, of the files the build read
   */
  reads: string[];
  /**
   * True if its page loads the shared Mermaid bundle (see MERMAID_FOLDER): only a built-in showcase adapter's can (see usesMermaidBundle())
   */
  mermaid?: boolean;
}

/**
 * Name of the folder of the output folder holding every showcase frame
 */
export const SHOWCASE_FRAMES_FOLDER = 'showcases';

/**
 * Gets the folder of a showcase's showcase frame: `showcases/<documentation file's path>/<n>`, `<n>` being the showcase's position in its
 * documentation file (the part of its id after the last `#`)
 * @param showcase The showcase
 * @returns POSIX-style path of the folder, relative to the output folder
 */
export function getShowcaseFrameFolder(showcase: Pick<Showcase, 'id' | 'documentation'>): string {
  return `${SHOWCASE_FRAMES_FOLDER}/${showcase.documentation}/${showcase.id.slice(showcase.id.lastIndexOf('#') + 1)}`;
}

/**
 * Name of the query parameter of a showcase frame's URL carrying its content's hash (not `v`, which Vite's dev server treats as a dependency's
 * version, and serves as immutable)
 */
export const HASH_PARAMETER = 'hash';

/**
 * Gets the digest of a showcase frame's content: the SHA-256 of its files, sorted by path, each path and content preceded by its length in bytes
 * @param files Files of the showcase frame, its page with the frame script
 * @returns The hash, in hexadecimal, whole
 */
export function getShowcaseFrameDigest(files: readonly ShowcaseBuildFile[]): string {
  const hash = createHash('sha256');
  const encoder = new TextEncoder();
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    for (const part of [encoder.encode(file.path), typeof file.content === 'string' ? encoder.encode(file.content) : file.content]) {
      hash.update(`${part.byteLength}:`);
      hash.update(part);
    }
  }
  return hash.digest('hex');
}

/**
 * Gets the hash of a showcase frame's content, its URL's `?hash=`: the first 8 hexadecimal digits of its digest (see getShowcaseFrameDigest())
 * @param files Files of the showcase frame, its page with the frame script
 * @returns The first 8 hexadecimal digits of the digest
 */
export function getShowcaseFrameHash(files: readonly ShowcaseBuildFile[]): string {
  return getShowcaseFrameDigest(files).slice(0, 8);
}

/**
 * Gets the files on disk of a served showcase frame that a showcase frame built again can take instead of writing its own (D1326): the served
 * frame's, when it has the same folder and digest, and every file of it is on disk
 * @param served The showcase frame served in that folder, if any
 * @param folder POSIX-style path of the built showcase frame's folder
 * @param digest Digest of the built showcase frame's content (see getShowcaseFrameDigest())
 * @returns The served frame's files, or undefined when they can't be taken
 */
export function getReusableFrameFiles(served: ShowcaseFrame | undefined, folder: string, digest: string): ShowcaseFrameDiskFile[] | undefined {
  if (!served || served.folder !== folder || served.digest !== digest || !served.files.length) return undefined;
  const files = served.files.filter(isShowcaseFrameDiskFile);
  return files.length === served.files.length ? files : undefined;
}

/**
 * Gets the URL of a showcase frame's page, relative to the showroom's page, each path segment URL-encoded, with its content's hash as its query,
 * so a changed showcase frame gets a new URL, and a browser never shows a cached earlier page
 * @param frame The showcase frame
 * @returns The relative URL
 */
export function getShowcaseFrameUrl(frame: Pick<ShowcaseFrame, 'folder' | 'page' | 'files' | 'hash'>): string {
  const path = `${frame.folder}/${frame.page}`.split('/').map(encodeURIComponent).join('/');
  return `${path}?${HASH_PARAMETER}=${frame.hash ?? getShowcaseFrameHash(_getFilesInMemory(frame.files))}`;
}

/**
 * Gets a showcase frame's files, all in memory
 * @param files The files
 * @returns The same files; throws if any is kept on disk, whose content no hash may leave out
 */
function _getFilesInMemory(files: readonly ShowcaseFrameFile[]): ShowcaseBuildFile[] {
  return files.map((file) => {
    if (isShowcaseFrameDiskFile(file)) throw new Error(`The showcase frame's file ${file.path} is on disk, and its hash was not kept`);
    return file;
  });
}

/**
 * Gets the path a showcase frame's file is kept at on disk: `<folder>/<showcase frame's folder>/<file's path>`, each POSIX-style path joined segment
 * by segment
 * @param folder Absolute path of the folder holding the files kept on disk
 * @param frameFolder POSIX-style path of the showcase frame's folder (see getShowcaseFrameFolder())
 * @param path POSIX-style path of the file, relative to the showcase frame's folder
 * @returns The absolute path
 */
export function getShowcaseFrameDiskPath(folder: string, frameFolder: string, path: string): string {
  return join(folder, ...frameFolder.split('/'), ...path.split('/'));
}

/**
 * Keeps a showcase frame's files on disk (D1186, D1213): writes each file, its page included, to its path in a folder (see
 * getShowcaseFrameDiskPath()), and keeps only that path
 * @param folder Absolute path of the folder holding the files kept on disk
 * @param frameFolder POSIX-style path of the showcase frame's folder
 * @param files Files of the showcase frame, all in memory
 * @returns Its files, on disk; rejects if any can't be written, never keeping it in memory (D1203)
 */
export async function keepFilesOnDisk(folder: string, frameFolder: string, files: readonly ShowcaseBuildFile[]): Promise<ShowcaseFrameDiskFile[]> {
  return Promise.all(
    files.map(async (file): Promise<ShowcaseFrameDiskFile> => {
      const disk = getShowcaseFrameDiskPath(folder, frameFolder, file.path);
      await mkdir(dirname(disk), { recursive: true });
      await writeFile(disk, file.content);
      return { path: file.path, disk };
    }),
  );
}

// #endregion

// #region The shared Mermaid bundle

/**
 * Name of the output folder's folder holding the shared Mermaid bundle, beside the showcase frames' folder: emitted by `build`, and served by
 * `serve`, only while a showcase frame uses it
 */
export const MERMAID_FOLDER = 'mermaid';

/**
 * File name of the shared Mermaid bundle's entry point, which a showcase frame's page imports (`npm run build-mermaid` writes it)
 */
export const MERMAID_ENTRY_FILE = 'mermaid.js';

/**
 * Gets the folder of the shared Mermaid bundle inside the package: `dist/mermaid/`, beside the showroom's folder (see getAppDir()), which
 * `npm run build` fills, but a compilation alone (`tsc`) doesn't
 * @returns Path of the folder
 */
export function getMermaidDir(): string {
  return fileURLToPath(new URL('../mermaid/', import.meta.url));
}

/**
 * Gets the hash of the shared Mermaid bundle's entry point, which a page's URL of it carries, so a cached entry point never asks for chunks an
 * upgrade removed
 * @param mermaidDir Folder of the bundle
 * @returns The hash (as getShowcaseFrameHash() gives it for the file alone), or undefined if the bundle is missing
 */
export async function getMermaidHash(mermaidDir: string): Promise<string | undefined> {
  const content = await readFile(join(mermaidDir, MERMAID_ENTRY_FILE)).catch(() => undefined);
  return content && getShowcaseFrameHash([{ path: MERMAID_ENTRY_FILE, content }]);
}

/**
 * Gets the URL of the shared Mermaid bundle's entry point, relative to a showcase frame's page: up from the page's own folder (its showcase frame's
 * folder, then the page's folders) to the output folder's root, so it works in `serve`, in `build` and under any base path
 * @param showcase The showcase
 * @param page POSIX-style path of its page among its showcase frame's files
 * @param hash The hash of the bundle's entry point (see getMermaidHash()); none when the bundle is missing
 * @returns The relative URL, with the hash as its query when given
 */
export function getMermaidUrl(showcase: Pick<Showcase, 'id' | 'documentation'>, page: string, hash: string | undefined): string {
  const depth = getShowcaseFrameFolder(showcase).split('/').length + page.split('/').length - 1;
  return `${'../'.repeat(depth)}${MERMAID_FOLDER}/${MERMAID_ENTRY_FILE}${hash === undefined ? '' : `?${HASH_PARAMETER}=${hash}`}`;
}

/**
 * Module specifier a showcase frame's page imports the shared Mermaid bundle by (`import mermaid from 'showroom-mermaid'`), which the import map
 * buildShowcases() inserts into a showcase frame using the bundle resolves (see getMermaidImportMap())
 */
export const MERMAID_SPECIFIER = 'showroom-mermaid';

/**
 * Gets the import map mapping MERMAID_SPECIFIER to the shared Mermaid bundle's entry point, as an HTML element
 * @param url URL of the bundle's entry point, relative to the page (see getMermaidUrl())
 * @returns The `<script type="importmap">` element, its JSON never closing the element early
 */
export function getMermaidImportMap(url: string): string {
  const json = JSON.stringify({ imports: { [MERMAID_SPECIFIER]: url } }).replace(/</g, '\\u003c');
  return `<script type="importmap">${json}</script>`;
}

// #endregion

// #region Frame script insertion

/**
 * Finds the end of an HTML tag, skipping `>` inside quoted attribute values
 * @param html The HTML
 * @param start Index of the tag's `<`
 * @returns Index right after the tag's `>`, or -1 if the tag never ends
 */
function _getTagEnd(html: string, start: number): number {
  let quote: string | undefined;
  for (let index = start + 1; index < html.length; index++) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = undefined;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '>') {
      return index + 1;
    }
  }
  return -1;
}

/**
 * Skips whitespace and comments in HTML
 * @param html The HTML
 * @param start Index to start at
 * @returns Index of the first character that is neither, or the end of the HTML (also when a comment never ends)
 */
function _skipSpaceAndComments(html: string, start: number): number {
  let index = start;
  while (index < html.length) {
    if (/\s/.test(html[index])) {
      index++;
    } else if (html.startsWith('<!--', index)) {
      const end = html.indexOf('-->', index + 4);
      if (end < 0) return html.length;
      index = end + 3;
    } else {
      break;
    }
  }
  return index;
}

/**
 * Inserts a script into a showcase frame page, as early as it can run: after the page's prolog (a byte order mark, whitespace, comments, the
 * doctype, an optional `<html …>`, then an optional `<head …>`), and after a `<meta charset>` right after it; a page without one there gets
 * `<meta charset="utf-8">` before the script. The script never goes before the doctype.
 * @param html The page
 * @param script Source text of the script
 * @param after HTML inserted right after the script (e.g. an import map, see getMermaidImportMap()); none if not given
 * @returns The page with the script
 */
export function insertFrameScript(html: string, script: string, after = ''): string {
  let at = html.charCodeAt(0) === 0xfeff ? 1 : 0;
  /**
   * Moves past a tag at the next position that isn't whitespace or a comment, if it matches
   * @param pattern Pattern of the tag's start
   * @returns True if it moved
   */
  const skipTag = (pattern: RegExp): boolean => {
    const start = _skipSpaceAndComments(html, at);
    if (!pattern.test(html.slice(start, start + 10))) return false;
    const end = _getTagEnd(html, start);
    if (end < 0) return false;
    at = end;
    return true;
  };
  skipTag(/^<!doctype/i);
  skipTag(/^<html(?=[\s/>]|$)/i);
  skipTag(/^<head(?=[\s/>]|$)/i);
  let charset = '<meta charset="utf-8">';
  const start = _skipSpaceAndComments(html, at);
  if (/^<meta\s/i.test(html.slice(start, start + 6))) {
    const end = _getTagEnd(html, start);
    if (end >= 0 && /\scharset\s*=/i.test(html.slice(start, end))) {
      at = end;
      charset = '';
    }
  }
  return `${html.slice(0, at)}${charset}<script>${script}</script>${after}${html.slice(at)}`;
}

// #endregion

// #region Build results

/**
 * Checks if a path in a build result is a relative, POSIX-style path: not empty, with no `\`, drive letter, leading `/`, empty segment, `.` or `..`
 * @param path The path
 * @returns True if it is one
 */
export function isValidBuildPath(path: unknown): path is string {
  if (typeof path !== 'string' || !path || path.includes('\\') || /^[a-z]:/i.test(path)) return false;
  return path.split('/').every((segment) => segment && segment !== '.' && segment !== '..');
}

/**
 * Checks if a line in a build error is one: a whole number from 1
 * @param line The line
 * @returns True if it is one
 */
function _isLine(line: unknown): line is number {
  return typeof line === 'number' && Number.isInteger(line) && line >= 1;
}

/**
 * Represents a showcase adapter's build result, once checked: its checks and issues (empty when it has none), with its page and files, or its
 * recording, unless an error of the build itself (one naming no check) prevented building it; and warnings about what was left out of it
 */
type _CheckedResult =
  | {
      page?: string;
      files?: ShowcaseBuildFile[];
      recording?: ShowcaseRecording;
      reads: string[];
      outsideReads?: string[];
      checks: string[];
      issues: ShowcaseBuildIssue[];
      warnings: string[];
      problem?: undefined;
    }
  | { problem: string };

/**
 * Name of the check of a recording, which `showroom` adds, and a showcase adapter can't list
 */
export const RUNTIME_CHECK = 'runtime';

/**
 * Levels of a recording's lines
 */
const _RECORDING_LEVELS: readonly unknown[] = ['log', 'info', 'warn', 'error', 'debug'];

/**
 * Most characters of a standard error line a failed recording's reasons quote, before an ellipsis
 */
export const RECORDING_FAILURE_QUOTE_LENGTH = 160;

/**
 * Checks if a value is a count: a whole number from 0
 * @param value The value
 * @returns True if it is one
 */
function _isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Checks a recording's shape: its lines (each with a level and a text), its dropped counts, and how it ended (an exit code, a signal or the time
 * limit, exactly one)
 * @param value The recording
 * @returns The problem with it, if any
 */
export function checkRecording(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return '"recording" must be an object';
  const { lines, dropped, droppedWarnings, droppedErrors, cut, exitCode, signal, timedOut, timeLimit } = value as Record<string, unknown>;
  const isLine = (line: unknown) =>
    typeof line === 'object' &&
    line !== null &&
    _RECORDING_LEVELS.includes((line as ShowcaseConsoleLine).level) &&
    typeof (line as ShowcaseConsoleLine).text === 'string';
  if (!Array.isArray(lines) || !lines.every(isLine)) return '"recording.lines" must be a list of lines, each with a level and a text';
  if (!_isCount(dropped)) return '"recording.dropped" must be a whole number from 0';
  for (const [name, count] of [
    ['droppedWarnings', droppedWarnings],
    ['droppedErrors', droppedErrors],
  ] as const) {
    if (count !== undefined && !_isCount(count)) return `"recording.${name}" must be a whole number from 0`;
  }
  if (cut !== undefined && typeof cut !== 'boolean') return '"recording.cut" must be a boolean';
  if (exitCode !== undefined && !(typeof exitCode === 'number' && Number.isInteger(exitCode))) return '"recording.exitCode" must be a whole number';
  if (signal !== undefined && typeof signal !== 'string') return '"recording.signal" must be a string';
  if (timedOut !== undefined && timedOut !== true) return '"recording.timedOut" must be true, if given';
  if (timeLimit !== undefined && !(typeof timeLimit === 'number' && timeLimit > 0)) return '"recording.timeLimit" must be a positive number';
  if ([exitCode, signal, timedOut].filter((end) => end !== undefined).length !== 1) {
    return 'a recording must end in exactly one of "exitCode", "signal" and "timedOut"';
  }
  return undefined;
}

/**
 * Gets why a recording failed: a non-zero exit code, a signal, the time limit, or anything written to standard error (its `error` lines, dropped
 * ones included, quoting the first one kept (the only one, the first, or the first kept), cut at RECORDING_FAILURE_QUOTE_LENGTH characters)
 * @param recording The recording
 * @returns The reasons, joined, or undefined if it didn't fail
 */
export function getRecordingFailure(recording: ShowcaseRecording): string | undefined {
  const reasons: string[] = [];
  if (recording.timedOut) {
    reasons.push(recording.timeLimit === undefined ? 'stopped by the time limit' : `stopped after the ${recording.timeLimit / 1000} s time limit`);
  } else if (recording.signal !== undefined) {
    reasons.push(`ended by signal ${recording.signal}`);
  } else if (recording.exitCode !== 0) {
    reasons.push(`exited with code ${recording.exitCode}`);
  }
  const errors = recording.lines.filter((line) => line.level === 'error').length + (recording.droppedErrors ?? 0);
  if (errors) {
    const first = recording.lines.find((line) => line.level === 'error')?.text.trim();
    const quote = first ? (first.length > RECORDING_FAILURE_QUOTE_LENGTH ? `${first.slice(0, RECORDING_FAILURE_QUOTE_LENGTH)}…` : first) : undefined;
    const which = errors === 1 ? ':' : recording.droppedErrors ? ', the first kept:' : ', the first:';
    reasons.push(`wrote ${errors} ${errors === 1 ? 'line' : 'lines'} to standard error${quote ? `${which} "${quote}"` : ''}`);
  }
  return reasons.length ? reasons.join(', and ') : undefined;
}

/**
 * Checks if a value is a list of distinct, non-empty strings
 * @param value The value
 * @returns True if it is one
 */
function _isNameList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((name) => typeof name === 'string' && !!name) && new Set(value).size === value.length;
}

/**
 * Checks if a value is a build issue: an object with a severity (`error` or `warning`), a message, and a check that is a string, if it has one
 * @param value The value
 * @returns True if it is one
 */
function _isBuildIssue(value: unknown): value is ShowcaseBuildIssue {
  if (typeof value !== 'object' || value === null) return false;
  const { severity, message, check } = value as Record<string, unknown>;
  return (severity === 'error' || severity === 'warning') && typeof message === 'string' && (check === undefined || typeof check === 'string');
}

/**
 * Checks a showcase adapter's build result: its reads; its outside reads, absolute paths; its checks, distinct non-empty names, never `runtime`; its issues, each with a severity, a message, and
 * a check among the checks, if it names one; its files, or its recording from a recorded showcase adapter, left out exactly when an error names no
 * check. Files have valid, unique (case-insensitively) paths, string or byte content, and a page among them that is an `.html` or `.htm` file; a
 * recording has its shape (see checkRecording()). A recorded showcase adapter's files, and another's recording, are left out, with a warning.
 * @param result The build result, as the showcase adapter returned it
 * @param recorded True if the showcase adapter declares `recorded`
 * @returns The result, its page's content decoded as UTF-8 when given as bytes; or the problem with it
 */
export function checkBuildResult(result: unknown, recorded = false): _CheckedResult {
  if (typeof result !== 'object' || result === null) return { problem: 'it is not an object' };
  const { page, files, recording, reads = [], outsideReads = [], checks = [], issues = [] } = result as Record<string, unknown>;
  if (!Array.isArray(reads) || !reads.every((path) => typeof path === 'string')) return { problem: '"reads" must be a list of paths' };
  if (!Array.isArray(outsideReads) || !outsideReads.every((path) => typeof path === 'string' && isAbsolute(path))) {
    return { problem: '"outsideReads" must be a list of absolute paths' };
  }
  const outside = outsideReads.length ? { outsideReads } : {};
  if (!_isNameList(checks)) return { problem: '"checks" must be a list of distinct, non-empty names' };
  if (checks.includes(RUNTIME_CHECK)) return { problem: `"checks" can't list "${RUNTIME_CHECK}", which showroom adds for a recording` };
  if (!Array.isArray(issues) || !issues.every(_isBuildIssue)) {
    return { problem: '"issues" must be a list of build issues, each with a severity ("error" or "warning") and a message' };
  }
  const unlisted = issues.find((issue) => issue.check !== undefined && !checks.includes(issue.check));
  if (unlisted) return { problem: `an issue names the check "${unlisted.check}", which "checks" doesn't list` };
  if (recording !== undefined) {
    const problem = checkRecording(recording);
    if (problem) return { problem };
  }
  if (issues.some((issue) => issue.severity === 'error' && issue.check === undefined)) {
    if (files !== undefined || page !== undefined) return { problem: 'an error naming no check means there are no files: leave out "page" and "files"' };
    if (recording !== undefined) return { problem: 'an error naming no check means there is no recording: leave out "recording"' };
    return { reads, ...outside, checks, issues, warnings: [] };
  }
  if (recorded) {
    if (recording === undefined) return { problem: 'a recorded showcase adapter must return a "recording", unless an error names no check' };
    const warnings = files !== undefined || page !== undefined ? ['a recorded showcase adapter\'s "page" and "files" are left out'] : [];
    return { recording: recording as ShowcaseRecording, reads, ...outside, checks, issues, warnings };
  }
  const warnings = recording === undefined ? [] : ['the "recording" of a showcase adapter that isn\'t recorded is left out'];
  if (!Array.isArray(files)) return { problem: '"files" must be a list of files, unless an error names no check' };
  const seen = new Set<string>();
  for (const file of files as Record<string, unknown>[]) {
    if (typeof file !== 'object' || file === null || !isValidBuildPath(file.path)) {
      return { problem: `invalid file path ${JSON.stringify((file as Record<string, unknown> | null)?.path)}: use a relative, POSIX-style path` };
    }
    if (seen.has(file.path.toLowerCase())) return { problem: `the file path "${file.path}" is not unique` };
    seen.add(file.path.toLowerCase());
    if (typeof file.content !== 'string' && !(file.content instanceof Uint8Array)) return { problem: `the file "${file.path}" has no content` };
  }
  if (typeof page !== 'string' || !(files as ShowcaseBuildFile[]).some((file) => file.path === page)) {
    return { problem: `the page ${JSON.stringify(page)} is not among the files` };
  }
  if (!/\.html?$/i.test(page)) return { problem: `the page "${page}" must be an .html or .htm file` };
  const decoded = (files as ShowcaseBuildFile[]).map((file) =>
    file.path === page && typeof file.content !== 'string' ? { path: file.path, content: new TextDecoder().decode(file.content) } : file,
  );
  return { page, files: decoded, reads, ...outside, checks, issues, warnings };
}

// #endregion

// #region Build errors

/**
 * Gets the check issue of a showcase's build issue, placed where it is: in a virtual file, at its documentation file's fence's line plus the
 * issue's line; in a real file, there; otherwise (no path, or an invalid one), at the showcase's entry point. Its message names the showcase and
 * its entry point's location, then its check, if it names one (`type check: …`), and it keeps its severity and its check.
 * @param showcase The showcase
 * @param virtualFiles Virtual files of the host repository
 * @param issue The build issue
 * @returns The check issue
 */
export function getBuildIssue(showcase: Showcase, virtualFiles: VirtualFile[], issue: ShowcaseBuildIssue): CheckIssue {
  const { severity, check } = issue;
  const message = `Showcase ${showcase.id} (${showcase.documentation}:${showcase.line}): ${check === undefined ? '' : `${check}: `}${issue.message}`;
  const line = _isLine(issue.line) ? issue.line : undefined;
  const checked = check === undefined ? {} : { check };
  if (isValidBuildPath(issue.path)) {
    const virtualFile = virtualFiles.find((file) => file.path === issue.path);
    if (virtualFile) {
      return { severity, message, path: virtualFile.documentation, line: virtualFile.line + (line ?? 0), ...checked };
    }
    return { severity, message, path: issue.path, ...(line ? { line } : {}), ...checked };
  }
  return { severity, message, path: showcase.documentation, line: showcase.line, ...checked };
}

/**
 * Gets the shown issue of a showcase's build issue, as the showcase adapter reported it, for the showroom: its own message, without the command line's
 * prefix; its path and line where its path is valid (a virtual file's own), otherwise at the showcase's entry point, with no line
 * @param showcase The showcase
 * @param issue The build issue
 * @returns The shown issue
 */
export function getShownIssue(showcase: Pick<Showcase, 'entry'>, issue: ShowcaseBuildIssue): ShownIssue {
  const { severity, message, check } = issue;
  const checked = check === undefined ? {} : { check };
  if (!isValidBuildPath(issue.path)) return { severity, message, ...checked, path: showcase.entry };
  return { severity, message, ...checked, path: issue.path, ...(_isLine(issue.line) ? { line: issue.line } : {}) };
}

// #endregion

// #region Build workers

/**
 * Gets the URL of the build worker module of the compiled `showroom` beside a showroom's folder: `<showroom>/../showcases/worker/main.js`, so a
 * compiled tree's own (the package's, or the tests' compiled showroom) is used
 * @param appDir Folder of the compiled showroom (see getAppDir()); this module's own compiled tree's if not given
 * @returns The module's URL
 */
export function getBuildWorkerModule(appDir?: string): URL {
  return appDir === undefined ? new URL('./worker/main.js', import.meta.url) : new URL('../showcases/worker/main.js', pathToFileURL(join(appDir, '/')));
}

/**
 * Weight an `angular` showcase counts for when ordering the groups (its compile beside its bundle); any other showcase counts 1
 */
export const ANGULAR_SHOWCASE_WEIGHT = 3;

/**
 * Showcase adapters whose showcases parse TypeScript with the nearest tsconfig: `angular` always, `ts` and `react` unless `typeCheck` is off
 */
const _TYPESCRIPT_ADAPTERS: readonly string[] = ['ts', 'react', 'angular'];

/**
 * Gets the key of a showcase's build group: the showcases of one showcase adapter with one nearest tsconfig share their parsed source files, so they
 * are never split across build workers; showcases parsing no TypeScript (`html`, `jsonschema`, `typeCheck` off, custom showcase adapters') make one
 * group per showcase adapter
 * @param root Absolute path of the host repository's root
 * @param showcase The showcase
 * @param find Finds the nearest tsconfig (see findTsConfig()); the tests replace it
 * @returns The key
 */
export function getBuildGroupKey(
  root: string,
  showcase: Pick<Showcase, 'adapter' | 'documentation' | 'options'>,
  find: (root: string, folder: string) => string | undefined = findTsConfig,
): string {
  const { adapter, options } = showcase;
  const parses = _TYPESCRIPT_ADAPTERS.includes(adapter) && (adapter === 'angular' || (options as { typeCheck?: unknown } | undefined)?.typeCheck !== false);
  if (!parses) return adapter;
  return `${adapter}\0${find(root, join(root, ...getFolder(showcase.documentation).split('/').filter(Boolean))) ?? ''}`;
}

/**
 * Represents a group of showcases built by one build worker, one after another
 */
export interface BuildGroup {
  /**
   * Name of the showcase adapter of its showcases
   */
  adapter: string;
  /**
   * Indices of its showcases in the run, in order
   */
  indices: number[];
  /**
   * Its weight: its showcases' count, an `angular` showcase counting ANGULAR_SHOWCASE_WEIGHT
   */
  weight: number;
}

/**
 * Groups showcases by their key, in the order the build workers take the groups: largest first, by weight, then by their first showcase
 * @param showcases The showcases, each with its index in the run, its showcase adapter's name and its key (see getBuildGroupKey())
 * @returns The groups
 */
export function getBuildGroups(showcases: readonly { index: number; adapter: string; key: string }[]): BuildGroup[] {
  const groups = new Map<string, BuildGroup>();
  for (const { index, adapter, key } of showcases) {
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { adapter, indices: [], weight: 0 }));
    group.indices.push(index);
    group.weight += adapter === 'angular' ? ANGULAR_SHOWCASE_WEIGHT : 1;
  }
  return [...groups.values()].sort((a, b) => b.weight - a.weight || a.indices[0] - b.indices[0]);
}

/**
 * Number of build workers alive in this process
 */
let _liveBuildWorkers = 0;

/**
 * Gets the number of build workers alive in this process: started, and not yet exited
 * @returns The count
 */
export function getLiveBuildWorkerCount(): number {
  return _liveBuildWorkers;
}

/**
 * Represents what _runGroupsOnMain() needs
 */
interface _GroupsOnMainOptions {
  /**
   * The groups, in the order to build them (see getBuildGroups())
   */
  groups: readonly BuildGroup[];
  /**
   * Every showcase's job, by its index
   */
  jobs: ReadonlyMap<number, _Job>;
  /**
   * The custom showcase adapters loaded on the main thread, each one object for the run
   */
  custom: ReadonlyMap<string, ShowcaseAdapter>;
  /**
   * Stops the groups before the next build once aborted
   */
  signal: AbortSignal | undefined;
  /**
   * Hands a showcase's outcome on, as it comes
   */
  deliver: (index: number, outcome: BuildWorkerOutcome) => void;
}

/**
 * Builds the groups on the main thread, one after another, as a build worker would (D1223, D1224): a built-in showcase adapter created for each group
 * and closed at its end, so its parsed source files go with it, a custom one the run's own; each outcome delivered as it is, never copied
 * @param options The groups, their jobs, and where their outcomes go
 * @returns The errors of closing the built-in showcase adapters
 */
async function _runGroupsOnMain({ groups, jobs, custom, signal, deliver }: _GroupsOnMainOptions): Promise<BuildWorkerCloseError[]> {
  const closeErrors: BuildWorkerCloseError[] = [];
  for (const group of groups) {
    if (signal?.aborted) break;
    const own = custom.get(group.adapter);
    closeErrors.push(
      ...(await buildGroup({
        name: group.adapter,
        adapter: own ?? createShowcaseAdapter(group.adapter) ?? `Showcase adapter "${group.adapter}" is not available`,
        close: own === undefined,
        jobs: group.indices.map((index) => jobs.get(index)!),
        isAborted: () => signal?.aborted === true,
        build: (adapter, { request }) => adapter.build(request),
        post: deliver,
      })),
    );
  }
  return closeErrors;
}

/**
 * Represents what _runBuildWorkers() needs
 */
interface _BuildWorkersOptions {
  /**
   * Number of build workers to start, at most
   */
  count: number;
  /**
   * The groups, in the order they are taken
   */
  groups: BuildGroup[];
  /**
   * Each showcase's job, by its index in the run
   */
  jobs: Map<number, BuildWorkerJob>;
  /**
   * The build worker module
   */
  module: URL;
  /**
   * What every build request of the run shares (the abort flag is made here)
   */
  data: Omit<BuildWorkerData, 'abortFlag'>;
  /**
   * The run's signal
   */
  signal?: AbortSignal;
  /**
   * Called with each showcase's outcome, as it comes
   */
  deliver: (index: number, outcome: BuildWorkerOutcome) => void;
}

/**
 * Builds the groups in build workers: starts up to as many as asked (never more than the groups), each taking the next group once it is done with
 * one, until none is left or the run is aborted (each then stops before its group's next showcase); then closes each one and terminates it. A build
 * worker that stops on its own fails the showcases of its group it didn't build; a group no build worker is left to take fails whole.
 * @param options What to build, and where to
 * @returns The errors of closing the showcase adapters in the build workers, resolved once every build worker has exited
 */
async function _runBuildWorkers({ count, groups, jobs, module, data, signal, deliver }: _BuildWorkersOptions): Promise<BuildWorkerCloseError[]> {
  const queue = [...groups];
  const closeErrors: BuildWorkerCloseError[] = [];
  const workers = new Set<Worker>();
  // Shared with every build worker, so each sees the abort before its next showcase's build at once (a message could come after it)
  const abortFlag = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  const abort = () => {
    Atomics.store(abortFlag, 0, 1);
  };
  signal?.addEventListener('abort', abort);
  let lastFailure: string | undefined;

  /**
   * Runs one build worker until no group is left, the run is aborted, or it stops on its own
   */
  const runOne = async (): Promise<void> => {
    const worker = new Worker(module, { workerData: { ...data, abortFlag } satisfies BuildWorkerData });
    _liveBuildWorkers++;
    workers.add(worker);
    // Every message, and the build worker's end, settles the step it waits for
    let step: { message: (message: BuildWorkerMessage) => void; stop: (reason: string) => void } | undefined;
    let stopped: string | undefined;
    const exited = new Promise<void>((done) =>
      worker.once('exit', (code) => {
        _liveBuildWorkers--;
        workers.delete(worker);
        stopped ??= `it exited with code ${code}`;
        step?.stop(stopped);
        done();
      }),
    );
    worker.on('error', (err) => {
      stopped = err.message;
      step?.stop(stopped);
    });
    worker.on('message', (message: BuildWorkerMessage) => step?.message(message));
    try {
      while (queue.length && !signal?.aborted && stopped === undefined) {
        const group = queue.shift()!;
        const pending = new Set(group.indices);
        const done = await new Promise<string | undefined>((resolve) => {
          step = {
            message: (message) => {
              if (message.type === 'outcome') {
                pending.delete(message.index);
                const { type: _type, index, ...outcome } = message;
                deliver(index, outcome as BuildWorkerOutcome);
              } else if (message.type === 'group-done') {
                closeErrors.push(...message.closeErrors);
                resolve(undefined);
              }
            },
            stop: resolve,
          };
          if (stopped !== undefined) resolve(stopped);
          else worker.postMessage({ type: 'group', adapter: group.adapter, jobs: group.indices.map((index) => jobs.get(index)!) } satisfies BuildWorkerRequest);
        });
        step = undefined;
        if (done !== undefined) {
          lastFailure = done;
          // The showcases it didn't build fail, unless the run is aborted, which rejects anyway
          if (!signal?.aborted) for (const index of pending) deliver(index, { error: `its build worker stopped: ${done}` });
        }
      }
      // Close its showcase adapters
      if (stopped === undefined) {
        await new Promise<void>((resolve) => {
          step = {
            message: (message) => {
              if (message.type !== 'closed') return;
              closeErrors.push(...message.closeErrors);
              resolve();
            },
            stop: () => resolve(),
          };
          worker.postMessage({ type: 'close' } satisfies BuildWorkerRequest);
        });
        step = undefined;
      }
    } finally {
      await worker.terminate();
      await exited;
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(count, groups.length) }, runOne));
    // Groups no build worker was left to take fail whole, unless the run is aborted
    if (!signal?.aborted) {
      for (const group of queue) for (const index of group.indices) deliver(index, { error: `no build worker was left to build it: ${lastFailure}` });
    }
  } finally {
    signal?.removeEventListener('abort', abort);
  }
  return closeErrors;
}

// #endregion

// #region Build

/**
 * Represents the options of building the showcases
 */
export interface BuildShowcasesOptions {
  /**
   * Path of the host repository's root
   */
  root: string;
  /**
   * Host information of a passed check, with the showcases' validated options
   */
  host: HostInformation;
  /**
   * Configuration of the host repository, listing its custom showcase adapters
   */
  configuration: Configuration;
  /**
   * Mode to build in: `development` in `serve`, `production` (the default) in `build` and `check --showcases`
   */
  mode?: 'development' | 'production';
  /**
   * True if the host repository's code may run, as the check decided (see CheckResult's `trusted`); `false` by default: no showcase is built, no
   * custom showcase adapter loaded, and nothing is reported, as the check warned already
   */
  trust?: boolean;
  /**
   * The run session holding the host copy and the showcases' own folders, kept across `serve`'s runs; one of its own, removed at the end, if not
   * given
   */
  session?: RunSession;
  /**
   * Output folder given on the command line, overriding the configuration's, which the host copy leaves out
   */
  outDir?: string;
  /**
   * Folder of the shared Mermaid bundle, whose entry point's hash the import map of a showcase frame using it carries (see getMermaidImportMap());
   * the package's if not given (see getMermaidDir())
   */
  mermaidDir?: string;
  /**
   * Absolute path of a folder to keep the showcase frames' files in, on disk, instead of in memory (see keepFilesOnDisk()), each written as soon as
   * its build reaches the main thread (D1202); `serve` gives one of its own per run, and `build` one it copies them into the output folder from
   * (D1217), so they never fill its memory. Left out, every file stays in memory.
   */
  framesFolder?: string;
  /**
   * The showcase frames served before this run (internal, `serve`'s): with `framesFolder`, a showcase frame whose folder and digest equal a served
   * one's, all of whose files are on disk, takes its files instead of writing its own (see getReusableFrameFiles(), D1326); its folder is the
   * caller's to keep until it no longer serves them
   */
  servedFrames?: ReadonlyMap<string, ShowcaseFrame>;
  /**
   * Stops the run once aborted (internal, `serve`'s, never given to a showcase adapter): no further showcase is built, a recorded showcase's program
   * in progress is killed (see RunSession's createShowcaseHostCopy()), the showcase adapters are closed and the scratch folder removed, and it rejects
   * with the signal's reason; the showcase build in progress runs to its end (one per build worker)
   */
  signal?: AbortSignal;
  /**
   * Number of build workers (a positive integer), overriding the configuration's `workers`; `1` by default: every showcase is built on the main
   * thread, one after another. With more, the showcases of showcase adapters declaring neither `hostCopy` nor `recorded` are built in up to that many
   * worker threads, never more than their groups (see getBuildGroupKey()), the others on the main thread meanwhile
   */
  workers?: number;
  /**
   * URL of the build worker module (internal, for the tests, which run `src/` uncompiled): the compiled one beside this module by default (see
   * getBuildWorkerModule())
   */
  workerModule?: URL;
  /**
   * True to use the build cache (see createBuildCache()), unless the configuration's `cache` is `false`; off if not given. Only built-in showcase
   * adapters' showcases that aren't recorded are cached (see CACHED_SHOWCASE_ADAPTERS), and only with trust; after a run that looked each of them
   * up (not aborted), the mode's entries it didn't use are removed
   */
  cache?: boolean;
}

/**
 * Represents the outcome of building the showcases
 */
export interface BuildShowcasesResult {
  /**
   * The showcase frames of the showcases that built, by showcase id: those whose result has files, whether their checks found errors or not
   */
  frames: Map<string, ShowcaseFrame>;
  /**
   * The errors of the showcases that have any, of their build or their checks, by showcase id, each placed where it is in the documentation
   */
  errors: Map<string, CheckIssue[]>;
  /**
   * The warnings of the showcases, built or not, in showcase order, each placed where it is in the documentation; they fail nothing
   */
  warnings: CheckIssue[];
  /**
   * The issues of each showcase, built or not, errors and warnings, by showcase id, as the showroom shows them (see getShownIssue()); empty for a
   * showcase without issues
   */
  shownIssues: Map<string, ShownIssue[]>;
  /**
   * The checks each showcase's build ran to completion, by showcase id (empty for a showcase whose build ran none); `runtime` for a recording
   */
  checks: Map<string, string[]>;
  /**
   * The recordings of the recorded showcases that built, by showcase id
   */
  recordings: Map<string, ShowcaseRecording>;
  /**
   * The issues of the run that belong to no single showcase: a custom showcase adapter that doesn't load, one failing to close; the targets'
   * warnings, once per source and key (see createTargetsResolver())
   */
  issues: CheckIssue[];
  /**
   * POSIX-style paths, relative to the host repository's root, of the files to watch for changes: every showcase's reads, whether it built or not,
   * and the custom showcase adapter modules `showroom.json` lists; sorted, without duplicates
   */
  watched: string[];
}

/**
 * Gets every issue of building the showcases, in one list: the run's own issues first, then each showcase's build errors, in showcase order, then
 * the build warnings
 * @param result The outcome of buildShowcases()
 * @returns The issues; none if every showcase built without warnings
 */
export function getBuildShowcasesIssues(result: Pick<BuildShowcasesResult, 'errors' | 'issues' | 'warnings'>): CheckIssue[] {
  return [...result.issues, ...[...result.errors.values()].flat(), ...result.warnings];
}

/**
 * Gets a custom showcase adapter module's path as `showroom.json` lists it, relative to the host repository's root, in POSIX style
 * @param root Absolute path of the host repository's root
 * @param path Path of the module, as listed
 * @returns The POSIX-style path, or undefined for one outside the host repository
 */
function _getModulePath(root: string, path: string): string | undefined {
  const relativePath = relative(root, resolve(root, path));
  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) return undefined;
  return relativePath.split(sep).join('/');
}

/**
 * Represents a showcase ready to build: its index in the run, its showcase adapter, and its build request, without the host copy and the
 * showcase's own folder, which only the main thread gives
 */
interface _Job {
  index: number;
  showcase: Showcase;
  adapter: ShowcaseAdapter;
  request: Omit<ShowcaseBuildRequest, 'hostCopy' | 'showcaseFolder'>;
}

/**
 * Represents how a showcase's build came out: a build worker's outcome (its result, the error it threw, or why its result couldn't be passed back),
 * or why it couldn't be built at all
 */
/**
 * Sweeps `showroom`'s cache folder, as `serve`, `build` and `check()` with showcases do at their start, without being awaited (D1209): the stale run
 * folders (see removeStaleRunFolders()) and the build caches of deleted host repositories (see removeDeletedRootCaches()); its errors are silent
 * @returns Resolves once done
 */
export function sweepCacheFolder(): Promise<void> {
  return Promise.allSettled([removeStaleRunFolders(), removeDeletedRootCaches()]).then(() => undefined);
}

type _Outcome = BuildWorkerOutcome | { failure: string } | { cached: CachedBuildResult };

/**
 * Represents a showcase's build once settled (see buildShowcases()): why it failed, or its checked result without its files, and its showcase frame,
 * or why its files couldn't be written
 */
type _Settled =
  { fail: string } | { checked: Omit<Extract<_CheckedResult, { problem?: undefined }>, 'page' | 'files'>; frame?: ShowcaseFrame; frameError?: string };

/**
 * Builds every showcase of a host repository with its showcase adapter, each with a scratch folder of its own inside one temporary folder per run
 * (removed afterwards), and adds the frame script to each showcase frame page. The showcases of showcase adapters declaring neither `hostCopy` nor
 * `recorded` are built by whole groups (see getBuildGroupKey(), getBuildGroups()), each built-in showcase adapter created for its group and closed
 * at its end: with one build worker (the default), on the main thread, one group after another, then the others; with more, in build workers, the
 * others on the main thread meanwhile. What follows each build is done on the main thread, in the showcases' order, so the outcome is the same. Custom showcase adapters are loaded again, so the run gets fresh showcase adapter
 * objects, each closed at its end (on the main thread, and in each build worker building their showcases). When a showcase adapter with showcases
 * to build uses the host copy, the host copy is synced first, before any build. A recording's failure is an error of its `runtime` check. A showcase
 * that doesn't build never stops the others. The files to watch are the custom showcase adapter modules, every showcase's included files (an
 * included virtual file's documentation file), and the files each build read. Without trust, it builds nothing and loads nothing: every showcase has
 * no checks and no issues, and the files to watch are the custom showcase adapter modules and the included files. A built-in showcase adapter's
 * showcase frame that uses the shared Mermaid bundle gets its import map right after the frame script, the bundle's entry point's hash read once per
 * run. Given a folder for them, the showcase frames' source maps are written there as each showcase is finished, and only their paths kept. Given a
 * signal, an aborted run stops before the next showcase's build (the ones in progress run to their end), cleans up, and rejects with the signal's
 * reason. With the build cache, each cacheable showcase is looked up first, on the main thread, and only built on a miss; what follows a cached
 * build is done as for a fresh one, and a fresh build without errors is stored.
 * @param options What to build
 * @returns The showcase frames and recordings of the showcases that built, the errors and warnings of each (placed, and as shown), the checks each
 * ran, and the run's own issues; rejects once its signal is aborted
 */
export async function buildShowcases({
  root,
  host,
  configuration,
  mode = 'production',
  trust = false,
  session,
  outDir,
  mermaidDir = getMermaidDir(),
  framesFolder,
  servedFrames,
  signal,
  workers = configuration.workers ?? 1,
  workerModule = getBuildWorkerModule(),
  cache = false,
}: BuildShowcasesOptions): Promise<BuildShowcasesResult> {
  signal?.throwIfAborted();
  const issues: CheckIssue[] = [];
  const errors = new Map<string, CheckIssue[]>();
  const warnings: CheckIssue[] = [];
  const checks = new Map<string, string[]>();
  const shownIssues = new Map<string, ShownIssue[]>();
  const frames = new Map<string, ShowcaseFrame>();
  const servedByFolder = new Map([...(servedFrames?.values() ?? [])].map((frame) => [frame.folder, frame]));
  const recordings = new Map<string, ShowcaseRecording>();
  const absoluteRoot = resolve(root);
  const script = getFrameScript();
  const listed = configuration.customShowcaseAdapters ?? {};
  // The stack, whose name showcase adapters are given, with the project (the host information's, merged already)
  const stack = resolveStack(configuration);
  const watched = new Set(Object.values(listed).flatMap((path) => _getModulePath(absoluteRoot, path) ?? []));
  let mermaidHash: Promise<string | undefined> | undefined;
  const done = (): BuildShowcasesResult => ({ frames, recordings, errors, warnings, shownIssues, checks, issues, watched: [...watched].sort() });

  // Without trust, nothing is built or loaded
  if (!trust) {
    for (const showcase of host.showcases) {
      checks.set(showcase.id, []);
      shownIssues.set(showcase.id, []);
      for (const path of showcase.include) watched.add(host.virtualFiles.find((file) => file.path === path)?.documentation ?? path);
    }
    return done();
  }

  // Load the custom showcase adapters, and create the built-in ones in use
  const custom = await loadCustomShowcaseAdapters(root, listed);
  issues.push(...custom.errors.map((message) => ({ severity: 'error' as const, message, path: CONFIGURATION_FILE_NAME })));
  const adapters = new Map<string, ShowcaseAdapter>(custom.adapters);
  for (const showcase of host.showcases) {
    if (adapters.has(showcase.adapter)) continue;
    const adapter = createShowcaseAdapter(showcase.adapter);
    if (adapter) adapters.set(showcase.adapter, adapter);
  }

  const owned = session === undefined;
  const runSession = session ?? createRunSession();
  const scratch = await mkdtemp(join(await runSession.getOwnFolder('scratch'), 'run-'));
  const project = getShowcaseProject(configuration, stack, host.project);
  // The errors of closing the showcase adapters, reported once per showcase adapter, whether it closed on the main thread or in a build worker
  const closeErrors = new Map<string, string>();
  // The build cache, and each cacheable showcase's lookup, by its index
  const buildCache: BuildCache | undefined =
    cache && configuration.cache !== false ? createBuildCache({ root: absoluteRoot, mode, virtualFiles: host.virtualFiles }) : undefined;
  const lookups = new Map<number, BuildCacheLookup>();
  try {
    // The host copy, synced before any build, when a showcase adapter with showcases to build uses it
    const contents = [...new Set(host.showcases.flatMap((showcase) => adapters.get(showcase.adapter)?.hostCopy ?? []))];
    let hostCopy: HostCopy | undefined;
    let hostCopyError: string | undefined;
    if (contents.length) {
      try {
        const outputFolder = resolveOutputFolder(absoluteRoot, configuration, outDir);
        hostCopy = await runSession.getHostCopy(absoluteRoot);
        await hostCopy.sync(contents, host.virtualFiles, 'error' in outputFolder ? undefined : outputFolder.relativePath);
      } catch (err) {
        hostCopy = undefined;
        hostCopyError = (err as Error).message;
      }
    }

    // The showcases' targets, each folder's resolved once per run, from browserslist's caches cleared afresh
    const targets = createTargetsResolver({ root: absoluteRoot, targets: configuration.targets });

    /**
     * Gets a showcase ready to build: watches its included files and its browserslist config, resolves its targets, and gets its job, or why it
     * can't be built
     * @param index Its index in the run
     * @param showcase The showcase
     * @returns Its job, or its outcome when it can't be built
     */
    const prepare = (index: number, showcase: Showcase): _Job | { failure: string } => {
      checks.set(showcase.id, []);
      shownIssues.set(showcase.id, []);
      // Its included files are watched, whatever its showcase adapter and whether it builds: a virtual one by its documentation file
      for (const path of showcase.include) {
        watched.add(host.virtualFiles.find((file) => file.path === path)?.documentation ?? path);
      }
      // Its targets, whatever its showcase adapter (D1249); its browserslist config watched before any failure (D1253)
      const resolution = targets.resolve(showcase.documentation);
      if (resolution.watch !== undefined) watched.add(resolution.watch);
      // Its showcase adapter, and the host copy where it uses one
      const adapter = adapters.get(showcase.adapter);
      if (!adapter) return { failure: `Showcase adapter "${showcase.adapter}" is not available` };
      if (adapter.hostCopy && !hostCopy) return { failure: `The host copy could not be made: ${hostCopyError ?? 'unknown error'}` };
      if (resolution.error !== undefined) return { failure: resolution.error };
      const folder = getFolder(showcase.documentation);
      return {
        index,
        showcase,
        adapter,
        request: {
          root: absoluteRoot,
          showcase: { ...showcase },
          options: showcase.options,
          virtualFiles: host.virtualFiles.filter((file) => getFolder(file.path) === folder),
          hostVirtualFiles: [...host.virtualFiles],
          mode,
          // By its index in the whole run, wherever it is built
          scratchFolder: join(scratch, String(index + 1)),
          project,
          stack: stack.name,
          targets: resolution.targets,
        },
      };
    };

    /**
     * Looks a showcase up in the build cache, when it is cacheable: a built-in showcase adapter's that isn't recorded
     * @param job The showcase's job
     * @returns Its cached build result on a hit
     */
    const lookUp = async ({ index, showcase, request }: _Job): Promise<boolean> => {
      if (!buildCache || !CACHED_SHOWCASE_ADAPTERS.includes(showcase.adapter) || custom.adapters.has(showcase.adapter)) return false;
      const lookup = await buildCache.lookup(request);
      lookups.set(index, lookup);
      return lookup.hit;
    };

    /**
     * Reads a hit's cached build result, when its turn comes, so the run holds one hit's result at a time; builds the showcase on the main thread
     * when its entry can't be read any more (another run removed it)
     * @param job The showcase's job, a hit
     * @returns How its build came out
     */
    const loadHit = async (job: _Job): Promise<_Outcome> => {
      const cached = await buildCache?.load(lookups.get(job.index)!);
      return cached ? { cached } : buildOnMain(job);
    };

    /**
     * Builds a showcase on the main thread, giving it the host copy and its own folder where its showcase adapter uses them
     * @param job The showcase's job
     * @returns How its build came out
     */
    const buildOnMain = async ({ showcase, adapter, request }: _Job): Promise<_Outcome> => {
      await mkdir(request.scratchFolder);
      try {
        const result = await adapter.build({
          ...request,
          ...(adapter.hostCopy && hostCopy
            ? {
                hostCopy: runSession.createShowcaseHostCopy(hostCopy, {
                  root: absoluteRoot,
                  folder: getFolder(showcase.documentation),
                  names: custom.adapters.has(showcase.adapter) ? [] : getShowcaseAdapterEnvironmentNames(showcase.adapter),
                  signal,
                }),
              }
            : {}),
          ...(adapter.hostCopy || adapter.recorded ? { showcaseFolder: await runSession.getShowcaseFolder(showcase.id) } : {}),
        });
        return { result };
      } catch (err) {
        return { error: (err as Error).message };
      }
    };

    /**
     * Settles a showcase's build as soon as it reaches the main thread, in any order (D1202): checks its result, stores a fresh one in the build
     * cache, and makes its showcase frame (the frame script, the Mermaid import map, its hash), writing its files to the frames folder when given,
     * so a run's showcase frames never wait in memory for the showcases before them; its files are then dropped
     * @param index Its index in the run
     * @param outcome How its build came out
     * @returns What finish() needs
     */
    const settle = async (index: number, outcome: _Outcome): Promise<_Settled> => {
      const showcase = host.showcases[index];
      if ('failure' in outcome) return { fail: outcome.failure };
      if ('error' in outcome) return { fail: `Showcase adapter "${showcase.adapter}" failed to build the showcase: ${outcome.error}` };
      if ('problem' in outcome) return { fail: `Showcase adapter "${showcase.adapter}" returned an invalid build result: ${outcome.problem}` };
      const checked: _CheckedResult =
        'cached' in outcome ? outcome.cached : checkBuildResult(outcome.result, adapters.get(showcase.adapter)?.recorded === true);
      if (checked.problem !== undefined) return { fail: `Showcase adapter "${showcase.adapter}" returned an invalid build result: ${checked.problem}` };
      // A fresh build looked up and missed is stored, unless it has an error
      const lookup = lookups.get(index);
      if (buildCache && lookup && 'result' in outcome && checked.page !== undefined && checked.files !== undefined && checked.recording === undefined) {
        const { page, files, reads, checks: ran, issues: found, warnings: left } = checked;
        await buildCache.store(lookup, { page, files, reads, checks: ran, issues: found, warnings: left }, checked.outsideReads);
      }
      const { page, files, ...rest } = checked;
      if (rest.recording !== undefined || page === undefined || files === undefined) return { checked: rest };
      // Only a built-in showcase adapter's showcase frames may use the shared Mermaid bundle, through its import map
      const mermaid = !custom.adapters.has(showcase.adapter) && usesMermaidBundle(showcase.adapter);
      mermaidHash ??= mermaid ? getMermaidHash(mermaidDir) : undefined;
      const importMap = mermaid ? getMermaidImportMap(getMermaidUrl(showcase, page, await mermaidHash)) : '';
      const scripted = files.map((file) =>
        file.path === page ? { path: file.path, content: insertFrameScript(file.content as string, script, importMap) } : file,
      );
      // Its hash is of its files as built, so its URL is the same whether they are kept on disk or not
      const frameFolder = getShowcaseFrameFolder(showcase);
      const digest = getShowcaseFrameDigest(scripted);
      const hash = digest.slice(0, 8);
      let kept: ShowcaseFrameFile[] = scripted;
      if (framesFolder !== undefined) {
        // A frame served with the same content keeps its files, written by an earlier run (D1326)
        const reused = getReusableFrameFiles(servedByFolder.get(frameFolder), frameFolder, digest);
        try {
          kept = reused ?? (await keepFilesOnDisk(framesFolder, frameFolder, scripted));
        } catch (err) {
          return { checked: rest, frameError: (err as Error).message };
        }
      }
      return {
        checked: rest,
        frame: { folder: frameFolder, page, files: kept, hash, digest, reads: checked.reads, ...(mermaid ? { mermaid } : {}) },
      };
    };

    /**
     * Does what follows a showcase's settled build, in the showcases' order: its issues placed, its checks, the files it read watched, and its
     * showcase frame or its recording
     * @param index Its index in the run
     * @param settled Its settled build (see settle())
     */
    const finish = (index: number, settled: _Settled): void => {
      const showcase = host.showcases[index];
      const add = (issue: ShowcaseBuildIssue) => {
        const placed = getBuildIssue(showcase, host.virtualFiles, issue);
        shownIssues.get(showcase.id)!.push(getShownIssue(showcase, issue));
        if (issue.severity === 'warning') warnings.push(placed);
        else errors.set(showcase.id, [...(errors.get(showcase.id) ?? []), placed]);
      };
      const fail = (message: string) => add({ severity: 'error', message });
      if ('fail' in settled) return fail(settled.fail);
      const { checked } = settled;
      checked.reads.forEach((path) => watched.add(path));
      checks.set(showcase.id, checked.checks);
      checked.warnings.forEach((message) => add({ severity: 'warning', message: `Showcase adapter "${showcase.adapter}": ${message}` }));
      checked.issues.forEach(add);
      if (checked.recording !== undefined) {
        // The recording ran to its end: its runtime check fails when it did
        recordings.set(showcase.id, checked.recording);
        checks.set(showcase.id, [...checked.checks, RUNTIME_CHECK]);
        const failure = getRecordingFailure(checked.recording);
        if (failure) add({ severity: 'error', message: `The recording failed: it ${failure}`, check: RUNTIME_CHECK });
      } else if (settled.frameError !== undefined) {
        fail(`The showcase frame's files could not be written: ${settled.frameError}`);
      } else if (settled.frame) {
        frames.set(showcase.id, settled.frame);
      }
    };

    // Every showcase ready first; the outcomes, as they come, finished strictly in the showcases' order
    const prepared = host.showcases.map((showcase, index) => prepare(index, showcase));
    // The targets' warnings, once per source and key, the run's own, placed at their source (D1251)
    issues.push(...targets.warnings.map(({ message, path }) => ({ severity: 'warning' as const, message, path })));
    // A build is settled as soon as it is delivered; a hit is delivered as its job, its cached build result read only when its turn comes
    const settled = new Map<number, Promise<_Settled | { hit: _Job }>>();
    let next = 0;
    let finishing = Promise.resolve();
    const deliver = (index: number, outcome: _Outcome | { hit: _Job }) => {
      const settling = 'hit' in outcome ? Promise.resolve(outcome) : settle(index, outcome);
      // Its rejection is the finishing's, once its turn comes
      settling.catch(() => undefined);
      settled.set(index, settling);
      finishing = finishing.then(async () => {
        for (let ready = settled.get(next); ready; ready = settled.get(next)) {
          settled.delete(next);
          const index = next++;
          const value = await ready;
          finish(index, 'hit' in value ? await settle(index, await loadHit(value.hit)) : value);
        }
      });
    };
    const onMain: _Job[] = [];
    const inWorkers: _Job[] = [];
    // The build cache's lookups first, so only the misses are built
    const hits = await Promise.all(prepared.map((job) => ('failure' in job ? false : lookUp(job))));
    signal?.throwIfAborted();
    for (const [index, job] of prepared.entries()) {
      if ('failure' in job) deliver(index, job);
      else if (hits[index]) deliver(index, { hit: job });
      else if (job.adapter.hostCopy || job.adapter.recorded) onMain.push(job);
      else inWorkers.push(job);
    }

    // The build workers' groups, their scratch folders made here, as on the main thread
    const groups = getBuildGroups(
      inWorkers.map(({ index, showcase }) => ({ index, adapter: showcase.adapter, key: getBuildGroupKey(absoluteRoot, showcase) })),
    );
    await Promise.all(inWorkers.map(({ request }) => mkdir(request.scratchFolder)));
    // With one build worker, the groups are built on the main thread, each built-in showcase adapter for its group alone (D1223, D1224)
    const building: Promise<BuildWorkerCloseError[]> =
      workers <= 1
        ? _runGroupsOnMain({
            groups,
            jobs: new Map(inWorkers.map((job) => [job.index, job])),
            custom: custom.adapters,
            signal,
            deliver,
          })
        : _runBuildWorkers({
            count: workers,
            groups,
            jobs: new Map(
              inWorkers.map(({ index, request: { root: _root, mode: _mode, project: _project, stack: _stack, hostVirtualFiles: _host, ...request } }) => [
                index,
                { index, request },
              ]),
            ),
            module: workerModule,
            data: {
              root: absoluteRoot,
              mode,
              project,
              stack: stack.name,
              hostVirtualFiles: host.virtualFiles,
              customShowcaseAdapters: Object.fromEntries([...custom.adapters.keys()].map((name) => [name, listed[name]])),
            },
            signal,
            deliver,
          });
    // The main thread's own showcases meanwhile (after the groups, with one build worker), one after another, stopping before each build; the
    // build workers are always waited for
    const ownBuilds = (async () => {
      if (workers <= 1) await building.catch(() => undefined);
      for (const job of onMain) {
        signal?.throwIfAborted();
        deliver(job.index, await buildOnMain(job));
      }
    })();
    const [own, built] = await Promise.allSettled([ownBuilds, building]);
    // Every outcome is delivered by now
    const [finished] = await Promise.allSettled([finishing]);
    if (built.status === 'fulfilled') for (const { name, message } of built.value) if (!closeErrors.has(name)) closeErrors.set(name, message);
    signal?.throwIfAborted();
    for (const settled of [own, built, finished]) if (settled.status === 'rejected') throw settled.reason;
    // Even when the showcase it aborted during was the last one, an aborted run rejects
    signal?.throwIfAborted();
    // Every cacheable showcase was looked up: the mode's entries the run didn't use go
    await buildCache?.prune();
  } finally {
    // Let every showcase adapter clean up
    for (const [name, adapter] of adapters) {
      try {
        await adapter.close?.();
      } catch (err) {
        if (!closeErrors.has(name)) closeErrors.set(name, (err as Error).message);
      }
    }
    for (const [name, message] of closeErrors) issues.push({ severity: 'error', message: `Showcase adapter "${name}" failed to close: ${message}` });
    await rm(scratch, { recursive: true, force: true });
    if (owned) await runSession.dispose();
  }
  return done();
}

// #endregion
