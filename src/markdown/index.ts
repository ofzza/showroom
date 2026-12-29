/**
 * Markdown: parsing documentation files' Markdown, the showcase marker's grammar, finding showcases, virtual files and links in the syntax tree, and
 * resolving relative links. Node-free, so both `check` and the showroom can use it; internal, never re-exported.
 */

import GithubSlugger from 'github-slugger';
import JSON5 from 'json5';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { parseSelectors } from '../excerpts/index.js';
import type { DocumentationFile, Showcase, ShowcaseSourceView, ShowcaseTab, ShowcaseView, ShowcaseViewName, VirtualFile } from '../host/index.js';

// #region Paths

/**
 * Checks if a path names a Markdown file: only files with the `.md` extension are, in any case (as Node's `extname()` sees it, so `.md` alone is
 * a name, not an extension)
 * @param path Path of a file
 * @returns True if the path names a Markdown file
 */
export function isMarkdownPath(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 && name.slice(dot).toLowerCase() === '.md';
}

/**
 * Gets the folder of a POSIX-style path relative to the host repository's root
 * @param path Path of a file
 * @returns Path of the file's folder, or an empty string for a file in the root
 */
export function getFolder(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), 0));
}

/**
 * Gets the path of a file relative to another file's folder, as a link from that file would write it, without a leading `./`
 * @param from POSIX-style path of the file the path is written in, relative to the host repository's root
 * @param to POSIX-style path of the file, relative to the host repository's root
 * @returns The relative path (e.g. `clock.css`, `styles/clock.css`, `../shared/theme.css`)
 */
export function getRelativePath(from: string, to: string): string {
  const folder = getFolder(from).split('/').filter(Boolean);
  const target = to.split('/');
  let common = 0;
  while (common < folder.length && common < target.length - 1 && folder[common] === target[common]) common++;
  return [...folder.slice(common).map(() => '..'), ...target.slice(common)].join('/');
}

/**
 * Checks if a URL is absolute: it has a scheme (e.g. `https:`, `mailto:`), or is protocol-relative (`//`)
 * @param url URL
 * @returns True if the URL is absolute
 */
export function isAbsoluteUrl(url: string): boolean {
  return /^[a-z][a-z\d+.-]*:/i.test(url) || url.startsWith('//');
}

/**
 * Represents a relative link's target, split into its parts and URL-decoded
 */
export interface LinkTarget {
  /**
   * Path of the target, URL-decoded; empty for a fragment-only link
   */
  path: string;
  /**
   * Fragment of the target, URL-decoded, without the `#`, or undefined if it has none (or an empty one)
   */
  anchor?: string;
  /**
   * True if the target has a query (`?…`), which is dropped from the path
   */
  query: boolean;
  /**
   * True if the target has a fragment (`#…`), even an empty one
   */
  fragment: boolean;
}

/**
 * Splits a relative link's target into its path and fragment, dropping any query, and URL-decodes them
 * @param href The link's target, as written in the Markdown
 * @returns The parts of the target, or undefined if it can't be URL-decoded
 */
export function splitLink(href: string): LinkTarget | undefined {
  const hashIndex = href.indexOf('#');
  const beforeHash = hashIndex < 0 ? href : href.slice(0, hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  try {
    const path = decodeURIComponent(queryIndex < 0 ? beforeHash : beforeHash.slice(0, queryIndex));
    const anchor = hashIndex < 0 || hashIndex === href.length - 1 ? undefined : decodeURIComponent(href.slice(hashIndex + 1));
    return { path, ...(anchor !== undefined ? { anchor } : {}), query: queryIndex >= 0, fragment: hashIndex >= 0 };
  } catch (_err) {
    return undefined;
  }
}

/**
 * Represents a path resolved against the host repository's root
 */
export interface ResolvedPath {
  /**
   * POSIX-style path, relative to the host repository's root (an empty string for the root itself)
   */
  path: string;
  /**
   * True if the path, as written, can only name a folder (it ends with `/`, `.` or `..`)
   */
  isFolder: boolean;
}

/**
 * Resolves a (URL-decoded) relative path written in a file: against the file's folder, or against the root for a path starting with `/`
 * @param from POSIX-style path of the file holding the path, relative to the host repository's root
 * @param path The path, as written (without query or fragment)
 * @returns The resolved path, or undefined if it leads outside the host repository
 */
export function resolvePath(from: string, path: string): ResolvedPath | undefined {
  const segments = path.startsWith('/') ? [] : getFolder(from).split('/').filter(Boolean);
  const parts = path.split('/');
  for (const part of parts) {
    if (part === '..') {
      if (!segments.length) {
        return undefined;
      }
      segments.pop();
    } else if (part !== '' && part !== '.') {
      segments.push(part);
    }
  }
  const last = parts[parts.length - 1];
  return { path: segments.join('/'), isFolder: last === '' || last === '.' || last === '..' };
}

/**
 * Finds a documentation file by its path: an exact match first, otherwise a case-insensitive one
 * @param documentation Documentation files
 * @param path POSIX-style path relative to the host repository's root
 * @returns The documentation file, or undefined if none has this path
 */
export function findDocumentationFile<TFile extends Pick<DocumentationFile, 'path'>>(documentation: readonly TFile[], path: string): TFile | undefined {
  const lowerCase = path.toLowerCase();
  return documentation.find((file) => file.path === path) ?? documentation.find((file) => file.path.toLowerCase() === lowerCase);
}

/**
 * Finds the `README` of a folder among the documentation files, matching the folder's path case-insensitively
 * @param documentation Documentation files
 * @param folder POSIX-style path of the folder relative to the host repository's root, or an empty string for the root
 * @returns The folder's `README`, or undefined if it has none among the documentation files
 */
export function findFolderReadme<TFile extends Pick<DocumentationFile, 'path' | 'kind'>>(documentation: readonly TFile[], folder: string): TFile | undefined {
  const lowerCase = folder.toLowerCase();
  return documentation.find((file) => file.kind === 'readme' && getFolder(file.path).toLowerCase() === lowerCase);
}

/**
 * Finds the documentation file a resolved path leads to, as the showroom's links resolve it: a documentation file by its path (unless the path can
 * only name a folder), else the folder's `README`
 * @param documentation Documentation files
 * @param resolved The path, resolved against the host repository's root
 * @returns The documentation file, or undefined if the path leads to none
 */
export function findDocumentationTarget<TFile extends Pick<DocumentationFile, 'path' | 'kind'>>(
  documentation: readonly TFile[],
  resolved: ResolvedPath,
): TFile | undefined {
  return (!resolved.isFolder ? findDocumentationFile(documentation, resolved.path) : undefined) ?? findFolderReadme(documentation, resolved.path);
}

// #endregion

// #region Embedded pages

/**
 * The keyword a link's title holds to embed the documentation file it links to: case-sensitive, as the showcase marker's keyword is
 */
export const EMBED_KEYWORD = 'embed';

/**
 * Gets the prefix of an embedded page's heading ids: `embed-`, its path lower-cased with each run of characters other than letters and digits a
 * `-` (none at its ends), then `-`; e.g. `embed-docs-b-md-` for `docs/b.md`
 * @param path POSIX-style path of the embedded page, relative to the host repository's root
 * @returns The prefix
 */
export function getEmbedIdPrefix(path: string): string {
  return `embed-${path
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')}-`;
}

// #endregion

// #region Showcase markers

/**
 * The showcase marker's keyword
 */
export const SHOWCASE_KEYWORD = 'showcase';

/**
 * The showcase views' names, in the order the documentation lists them
 */
export const SHOWCASE_VIEWS: readonly ShowcaseViewName[] = ['markdown', 'source', 'demo', 'console', 'none'];

/**
 * Checks if a showcase view is a `source` view
 * @param view The view
 * @returns True for a `source` view
 */
export function isSourceView(view: ShowcaseView): view is ShowcaseSourceView {
  return typeof view === 'object';
}

/**
 * Gets a showcase view's name
 * @param view The view
 * @returns Its name (`source` for any `source` view)
 */
export function getViewName(view: ShowcaseView): ShowcaseViewName {
  return isSourceView(view) ? 'source' : view;
}

/**
 * Gets the showcase view a view's name stands for, for a showcase or virtual file: `source` shows its own file in full
 * @param name The view's name
 * @param path POSIX-style path of the showcase's entry point (or of the virtual file), relative to the host repository's root
 * @returns The view
 */
export function toShowcaseView(name: ShowcaseViewName, path: string): ShowcaseView {
  return name === 'source' ? { kind: 'source', path } : name;
}

/**
 * Writes a showcase view as a marker's `view=` would: its name, and for a `source` view, the file it names (`:<path>`, relative to the documentation
 * file's folder) unless it is the showcase's own, and its selectors (`#<selectors>`)
 * @param view The view
 * @param documentation POSIX-style path of the documentation file, relative to the host repository's root
 * @param own POSIX-style path of the showcase's entry point (or of the virtual file), relative to the host repository's root
 * @returns The view, as written (e.g. `source:lib.ts#setup`)
 */
export function formatView(view: ShowcaseView, documentation: string, own: string): string {
  if (!isSourceView(view)) return view;
  return `source${view.path === own ? '' : `:${getRelativePath(documentation, view.path)}`}${view.excerpt ? `#${view.excerpt.selectors}` : ''}`;
}

/**
 * Checks a list of showcase views' names, as `showroom.json`'s `showcaseViews` or a showcase adapter's `defaultViews` gives it: at least one, each a
 * showcase view's name (never naming a file or an excerpt, which only a marker's `view=` can), none repeated, and `none` alone
 * @param views The list to check
 * @returns The problem with the list, or undefined if it is a valid list of showcase views' names
 */
export function checkShowcaseViews(views: readonly unknown[]): string | undefined {
  if (!views.length) return 'no views';
  const seen = new Set<unknown>();
  for (const view of views) {
    if (typeof view === 'string' && /^source[:#]/.test(view)) {
      return `"${view}" names a file or an excerpt, which only a showcase marker's "view=" can; use "source"`;
    }
    if (!SHOWCASE_VIEWS.includes(view as ShowcaseViewName)) {
      return `unknown view ${typeof view === 'string' ? `"${view}"` : String(view)}; the views are: ${SHOWCASE_VIEWS.join(', ')}`;
    }
    if (seen.has(view)) return `repeated view "${view as string}"`;
    seen.add(view);
  }
  if (views.length > 1 && views.includes('none')) return 'the view "none" can\'t be combined with other views';
  return undefined;
}

/**
 * Checks an `overlay` setting, as a marker's `overlay=` or `showroom.json`'s `overlay` gives it: `auto`, `all` or a selector, not empty nor
 * whitespace alone, and never `auto` or `all` in another case (D1064)
 * @param value The setting
 * @returns The problem with the setting, or undefined if it is valid
 */
export function checkOverlaySetting(value: string): string | undefined {
  if (!value.trim()) return 'the setting is empty; use "auto", "all" or a selector';
  const lower = value.trim().toLowerCase();
  if ((lower === 'auto' || lower === 'all') && value !== lower) return `"${value}" is not a setting; write "${lower}" in lower case`;
  return undefined;
}

/**
 * Represents a showcase view as a marker writes it: a view's name, or a `source` view naming a file (its path URL-decoded, as written, relative to
 * the documentation file's folder) or an excerpt (its selectors, as written)
 */
export type ShowcaseMarkerView = ShowcaseViewName | { kind: 'source'; path?: string; selectors?: string };

/**
 * Represents a parsed showcase marker
 */
export interface ShowcaseMarker {
  /**
   * Name of the showcase adapter, or undefined for a naked marker
   */
  adapter?: string;
  /**
   * True if the marker has options, in parentheses after the adapter's name
   */
  hasOptions: boolean;
  /**
   * The options, parsed from JSON5, if the marker has them
   */
  options?: unknown;
  /**
   * Name given by the `file` key, if the marker has one
   */
  file?: string;
  /**
   * How a linked showcase is shown, if the marker says it with the `inline` or `block` key
   */
  display?: 'inline' | 'block';
  /**
   * Paths the `include` key lists, URL-decoded, as written (relative to the documentation file's folder), without its keywords, if the marker has
   * one (empty if it lists keywords alone)
   */
  include?: string[];
  /**
   * What the `include` key lists, in its order: its keywords (`source`, `markdown`) and its paths, as `include` holds them, if the marker has one
   */
  tabs?: ShowcaseTab[];
  /**
   * Showcase views the `view` key lists, in its order, as written, if the marker has one
   */
  views?: ShowcaseMarkerView[];
  /**
   * The `overlay` key's value as written (`auto`, `all` or a selector), or true for the bare key, if the marker has it
   */
  overlay?: string | true;
}

/**
 * Keys a showcase marker can have after its adapter and options
 */
const _MARKER_KEYS = ['file', 'anchor', 'inline', 'block', 'include', 'view', 'overlay'];

/**
 * Pattern of a showcase adapter's name
 */
export const SHOWCASE_ADAPTER_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Checks if a word is a showcase marker's start: `showcase`, or a word starting with `showcase=`
 * @param word A word of an info string or a title
 * @returns True if the word starts a showcase marker
 */
export function isShowcaseMarker(word: string): boolean {
  return word === SHOWCASE_KEYWORD || word.startsWith(`${SHOWCASE_KEYWORD}=`);
}

/**
 * Parses a showcase marker: `showcase`, `showcase=<adapter>` or `showcase=<adapter>(<JSON5 options>)`, followed by space-separated keys
 * (`file=<name>`; `inline` or `block`; `include=<path>,<path>`; `view=<view>,<view>`, each `source` view optionally naming a file, `source:<path>`,
 * and an excerpt, `#<selectors>`; `overlay`, or `overlay=<setting>`, `auto`, `all` or a selector, everything after its first `=`; `anchor=<name>` is
 * reserved). Keys are checked on their own here; where each may be used is the scan's (and, for `overlay`, the views', `check`'s) to check
 * @param text The marker and its keys
 * @returns The marker, or the error that prevents parsing it
 */
export function parseShowcaseMarker(text: string): { marker: ShowcaseMarker; error?: undefined } | { marker?: undefined; error: string } {
  const quoted = `"${text.trim()}"`;
  let rest = text.trim();
  if (!rest.startsWith(SHOWCASE_KEYWORD)) {
    return { error: `Not a showcase marker: ${quoted}` };
  }
  rest = rest.slice(SHOWCASE_KEYWORD.length);
  const marker: ShowcaseMarker = { hasOptions: false };

  // The adapter's name, and its options
  if (rest.startsWith('=')) {
    const name = /^=([^\s(]*)/.exec(rest)![1];
    if (!SHOWCASE_ADAPTER_NAME.test(name)) {
      return { error: `Invalid showcase adapter name "${name}" in showcase marker ${quoted}: use lower-case letters, digits and "-", starting with a letter` };
    }
    marker.adapter = name;
    rest = rest.slice(name.length + 1);
    if (rest.startsWith('(')) {
      const options = _parseOptions(rest);
      if ('error' in options) {
        return { error: `${options.error} in showcase marker ${quoted}` };
      }
      marker.hasOptions = true;
      marker.options = options.value;
      rest = options.rest;
    }
  }
  if (rest && !/^\s/.test(rest)) {
    return { error: `Invalid showcase marker ${quoted}` };
  }

  // The keys
  const seen = new Set<string>();
  for (const word of rest.trim().split(/\s+/).filter(Boolean)) {
    const equals = word.indexOf('=');
    const key = equals < 0 ? word : word.slice(0, equals);
    const value = equals < 0 ? '' : word.slice(equals + 1);
    if (!_MARKER_KEYS.includes(key)) {
      return { error: `Unknown key "${key}" in showcase marker ${quoted}` };
    }
    if (seen.has(key)) {
      return { error: `Repeated key "${key}" in showcase marker ${quoted}` };
    }
    seen.add(key);
    if (key === 'anchor') {
      return { error: `The key "anchor" is reserved for later, in showcase marker ${quoted}` };
    }
    if (key === 'inline' || key === 'block') {
      if (equals >= 0) {
        return { error: `The key "${key}" takes no value in showcase marker ${quoted}` };
      }
      if (marker.display) {
        return { error: `The keys "inline" and "block" can't be used together, in showcase marker ${quoted}` };
      }
      marker.display = key;
      continue;
    }
    if (key === 'overlay') {
      if (equals < 0) {
        marker.overlay = true;
        continue;
      }
      if (!value) {
        return { error: `The key "overlay" needs a value ("overlay=auto", "overlay=all" or "overlay=<selector>") in showcase marker ${quoted}` };
      }
      const problem = checkOverlaySetting(value);
      if (problem) {
        return { error: `The key "overlay": ${problem}, in showcase marker ${quoted}` };
      }
      marker.overlay = value;
      continue;
    }
    if (key === 'include') {
      const include = _parseInclude(value);
      if ('error' in include) {
        return { error: `${include.error} in showcase marker ${quoted}` };
      }
      marker.include = include.tabs.flatMap((tab) => (tab.kind === 'file' ? [tab.path] : []));
      marker.tabs = include.tabs;
      continue;
    }
    if (key === 'view') {
      if (!value) {
        return { error: `The key "view" needs views ("view=<view>,<view>") in showcase marker ${quoted}` };
      }
      const views = _parseViews(value);
      if ('error' in views) {
        return { error: `${views.error[0].toUpperCase()}${views.error.slice(1)}, in showcase marker ${quoted}` };
      }
      marker.views = views.views;
      continue;
    }
    if (!value) {
      return { error: `The key "file" needs a name ("file=<name>") in showcase marker ${quoted}` };
    }
    marker.file = value;
  }
  return { marker };
}

/**
 * Parses the value of a showcase marker's `view` key: comma-separated views, each a view's name, or a `source` view naming a file (`source:<path>`,
 * the path judged on its raw text as `include=`'s are, then URL-decoded) and an excerpt (`#<selectors>`, split off at the item's first `#`, its
 * syntax checked); `source` views may repeat, every other view is listed once, and `none` alone
 * @param value The key's value, after `view=`
 * @returns The views, in their order, as written, or the problem that prevents parsing them
 */
function _parseViews(value: string): { views: ShowcaseMarkerView[] } | { error: string } {
  const views: ShowcaseMarkerView[] = [];
  for (const raw of value.split(',')) {
    if (!raw) return { error: `empty view in "view=${value}"` };
    const hash = raw.indexOf('#');
    const head = hash < 0 ? raw : raw.slice(0, hash);
    if (head !== 'source' && !head.startsWith('source:')) {
      if (hash >= 0 && SHOWCASE_VIEWS.includes(head as ShowcaseViewName)) return { error: `the view "${head}" takes no excerpt, only "source" does: "${raw}"` };
      const problem = checkShowcaseViews([raw]);
      if (problem) return { error: problem };
      if (views.includes(raw as ShowcaseViewName)) return { error: `repeated view "${raw}"` };
      views.push(raw as ShowcaseViewName);
      continue;
    }
    const view: { kind: 'source'; path?: string; selectors?: string } = { kind: 'source' };
    if (head !== 'source') {
      const written = head.slice('source:'.length);
      if (!written) return { error: `"${raw}" names no file: use "source:<path>"` };
      if (written.includes('?') || written.startsWith('/')) {
        return { error: `invalid path in "${raw}": use a path relative to the documentation file's folder, with no "?" or "#"` };
      }
      try {
        view.path = decodeURIComponent(written);
      } catch (_err) {
        return { error: `the path in "${raw}" can't be URL-decoded` };
      }
    }
    if (hash >= 0) {
      const selectors = raw.slice(hash + 1);
      if (!selectors) return { error: `"${raw}" has no selectors after "#": use "#L<n>-L<m>", "#<region>" or, removing lines, "#!<region>", joined by "+"` };
      const parsed = parseSelectors(selectors);
      if ('error' in parsed) return { error: `${parsed.error} in "${raw}"` };
      view.selectors = selectors;
    }
    views.push(view.path === undefined && view.selectors === undefined ? 'source' : view);
  }
  if (views.length > 1 && views.includes('none')) return { error: 'the view "none" can\'t be combined with other views' };
  return { views };
}

/**
 * Parses the value of a showcase marker's `include` key: comma-separated keywords (`source`, `markdown`, matched on their raw text) and paths, each
 * path judged on its raw text (no `?`, `#` or leading `/`, as a link's path would lose them), then URL-decoded as link targets are
 * @param value The key's value, after `include=`
 * @returns What it lists, in its order (each path URL-decoded, as written), or the error that prevents parsing it
 */
function _parseInclude(value: string): { tabs: ShowcaseTab[] } | { error: string } {
  if (!value) {
    return { error: 'The key "include" needs paths ("include=<path>,<path>")' };
  }
  const tabs: ShowcaseTab[] = [];
  for (const raw of value.split(',')) {
    if (!raw) {
      return { error: `Empty path in "include=${value}"` };
    }
    if (raw === 'source' || raw === 'markdown') {
      if (tabs.some((tab) => tab.kind === raw)) {
        return { error: `The keyword "${raw}" is listed twice in "include=${value}"` };
      }
      tabs.push({ kind: raw });
      continue;
    }
    if (/[?#]/.test(raw) || raw.startsWith('/')) {
      return { error: `Invalid included path "${raw}": use a path relative to the documentation file's folder, with no "?" or "#"` };
    }
    try {
      tabs.push({ kind: 'file', path: decodeURIComponent(raw) });
    } catch (_err) {
      return { error: `Included path "${raw}" can't be URL-decoded` };
    }
  }
  return { tabs };
}

/**
 * Parses a showcase marker's options: JSON5 in parentheses, ending at the first `)` that closes valid JSON5 and is followed by a space or the end
 * @param text The marker's rest, starting with `(`
 * @returns The options and the text after them, or the error that prevents parsing them
 */
function _parseOptions(text: string): { value: unknown; rest: string } | { error: string } {
  let lastError = 'no closing ")"';
  for (let index = text.indexOf(')'); index >= 0; index = text.indexOf(')', index + 1)) {
    const after = text.slice(index + 1);
    if (after && !/^\s/.test(after)) {
      continue;
    }
    const source = text.slice(1, index);
    if (!source.trim()) {
      return { error: 'Empty showcase options' };
    }
    try {
      return { value: JSON5.parse(source), rest: after };
    } catch (err) {
      lastError = (err as Error).message;
    }
  }
  return { error: `Invalid showcase options (${lastError})` };
}

// #endregion

// #region Scanning

/**
 * Represents a link (or reference definition) with a relative target, found in a documentation file
 */
export interface MarkdownLink {
  /**
   * The link's target, as written in the Markdown
   */
  href: string;
  /**
   * Line of the link in the documentation file, from 1
   */
  line: number;
}

/**
 * Represents an embed found in a documentation file: a link titled `embed`, alone in its paragraph, its target resolved against the root (whether it
 * leads to a documentation file is for `check` to find)
 */
export interface MarkdownEmbed {
  /**
   * The link's target, resolved against the host repository's root
   */
  target: ResolvedPath;
  /**
   * Line of the link, from 1
   */
  line: number;
  /**
   * Offset of the link in the documentation file's content
   */
  offset: number;
}

/**
 * Represents an error found in a documentation file's showcase markers
 */
export interface MarkdownError {
  /**
   * Line the error concerns, from 1
   */
  line: number;
  /**
   * Description of the error
   */
  message: string;
}

/**
 * Represents a showcase as scanning finds it: its views are the marker's, or undefined when its marker has no `view=`, for `check` to apply the
 * defaults (a linked showcase shown inline has none: its marker's views, or `none`); its `overlay` the marker's value, or true for the bare key,
 * which `check` resolves to `showroom.json`'s `overlay` or the default
 */
export type ScannedShowcase = Omit<Showcase, 'views' | 'overlay'> & { views?: ShowcaseView[]; overlay?: string | true };

/**
 * Represents a heading of a documentation file's Markdown
 */
export interface MarkdownHeading {
  /**
   * The heading's plain text: the text of its text nodes, code spans, links and emphasis, without images and HTML, trimmed
   */
  text: string;
  /**
   * The heading's id, as the showroom gives it (`rehype-slug`'s, through `github-slugger`, unique within the file)
   */
  id: string;
  /**
   * Line the heading starts at, from 1
   */
  line: number;
}

/**
 * Represents what scanning a documentation file's Markdown found
 */
export interface MarkdownScan {
  /**
   * Showcases, in document order, with their options as the marker gives them (not yet validated by their showcase adapters), and their views as
   * the marker gives them
   */
  showcases: ScannedShowcase[];
  /**
   * Virtual files (code block showcases' entry points, and virtual files with no showcase adapter), in document order
   */
  virtualFiles: VirtualFile[];
  /**
   * Links and reference definitions with a relative, non-fragment-only target, in document order; linked showcases' links and images are left out
   */
  links: MarkdownLink[];
  /**
   * Images with a relative, non-fragment-only source, in document order (an image reference's source is its reference definition, in `links`)
   */
  images: MarkdownLink[];
  /**
   * Headings, of any level, in document order
   */
  headings: MarkdownHeading[];
  /**
   * Embeds, in document order; their links are left out of `links`
   */
  embeds: MarkdownEmbed[];
  /**
   * Errors in the showcase markers
   */
  errors: MarkdownError[];
}

/**
 * Represents the few fields of a Markdown syntax tree's nodes that scanning reads
 */
interface _Node {
  type: string;
  children?: _Node[];
  position?: { start: { line: number; offset?: number }; end?: { offset?: number } };
  depth?: number;
  lang?: string | null;
  meta?: string | null;
  value?: string;
  url?: string;
  title?: string | null;
}

/**
 * Extensions of code block showcases' entry points, by fence language (lower-cased), where they differ from the language
 */
const _EXTENSIONS: Record<string, string> = { typescript: 'ts', javascript: 'js', htm: 'html', csharp: 'cs', 'c#': 'cs' };

/**
 * Parses Markdown into its syntax tree, as the showroom does (CommonMark, with GitHub's extensions)
 * @param content Markdown text
 * @returns The syntax tree's root
 */
function _parse(content: string): _Node {
  return unified().use(remarkParse).use(remarkGfm).parse(content) as unknown as _Node;
}

/**
 * Gets the Markdown source of the fences and links of a documentation file, exactly as written (a blockquote's `>` and a list's indentation
 * included), by their offsets: what a showcase's code pane shows as its Markdown tab
 * @param content Markdown text
 * @returns The source of each fenced code block and link, by its offset in the content
 */
export function getShowcaseSources(content: string): Map<number, string> {
  const sources = new Map<number, string>();
  _visit(_parse(content), [], (node) => {
    const start = node.position?.start.offset;
    const end = node.position?.end?.offset;
    if ((node.type === 'code' || node.type === 'link') && start !== undefined && end !== undefined) sources.set(start, content.slice(start, end));
  });
  return sources;
}

/**
 * Gets the offset of the level-1 heading a Markdown document opens with: its first node, not counting raw HTML (which the showroom doesn't render)
 * @param content Markdown text
 * @returns The heading's start offset in the text, or undefined if the document doesn't open with a level-1 heading
 */
export function getOpeningTitleOffset(content: string): number | undefined {
  const first = _parse(content).children?.find((node) => node.type !== 'html');
  return first?.type === 'heading' && first.depth === 1 ? first.position?.start.offset : undefined;
}

/**
 * Checks if a virtual file's name (given by `file=`, or generated) is a plain file name: no `/` or `\`, not `.` or `..`, not empty, and no leading or
 * trailing spaces
 * @param name Name of the virtual file
 * @returns True if the name is valid
 */
export function isValidVirtualFileName(name: string): boolean {
  return !!name && !/[\\/]/.test(name) && name !== '.' && name !== '..' && name === name.trim();
}

/**
 * Scans a documentation file's Markdown for showcases, virtual files, relative links and images, and showcase marker errors
 * @param path POSIX-style path of the documentation file, relative to the host repository's root
 * @param content Markdown text of the documentation file
 * @returns What the scan found
 */
export function scanMarkdown(path: string, content: string): MarkdownScan {
  const scan: MarkdownScan = { showcases: [], virtualFiles: [], links: [], images: [], headings: [], embeds: [], errors: [] };
  const slugger = new GithubSlugger();
  const folder = getFolder(path);
  const name = path.slice(path.lastIndexOf('/') + 1);
  const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name;
  const virtualPath = (file: string): string => (folder ? `${folder}/${file}` : file);
  const error = (node: _Node, message: string): void => void scan.errors.push({ line: _line(node), message });

  /**
   * Adds a showcase found at a node, once its included files resolve
   * @param node The fence or link
   * @param kind Kind of the showcase
   * @param marker Its marker
   * @param entry Path of its entry point, or a function giving it from the showcase's position (for a generated name)
   */
  const addShowcase = (node: _Node, kind: Showcase['kind'], marker: ShowcaseMarker, entry: (index: number) => string | undefined): void => {
    const index = scan.showcases.length + 1;
    const entryPath = entry(index);
    if (entryPath === undefined) return;
    const include = _resolveIncludes(path, entryPath, marker.include ?? []);
    if ('error' in include) return error(node, include.error);
    const views = _resolveSourceViews(path, entryPath, marker.views);
    if ('error' in views) return error(node, views.error);
    // The files the source views name are included files too, after include='s own, each once (D978, D991)
    const named = (views.views ?? []).flatMap((view) => (isSourceView(view) && view.path !== entryPath ? [view.path] : []));
    const implicit = [...new Set(named)].filter((file) => !include.paths.includes(file));
    scan.showcases.push({
      id: `${path}#${index}`,
      documentation: path,
      line: _line(node),
      offset: node.position?.start.offset ?? 0,
      kind,
      display: kind === 'code-block' ? 'block' : (marker.display ?? 'inline'),
      adapter: marker.adapter ?? 'html',
      ...(marker.hasOptions ? { options: marker.options } : {}),
      entry: entryPath,
      include: [...include.paths, ...implicit],
      tabs: [..._getTabs(marker.tabs, include.paths), ...implicit.map((file) => ({ kind: 'file' as const, path: file }))],
      ...(kind === 'link' && marker.display !== 'block' ? { views: views.views ?? ['none' as const] } : views.views ? { views: views.views } : {}),
      ...(marker.overlay !== undefined ? { overlay: marker.overlay } : {}),
    });
  };

  _visit(_parse(content), [], (node, ancestors) => {
    // Headings, with the ids the showroom gives them (its text as hast-util-to-string reads the rendered heading, before trimming)
    if (node.type === 'heading') {
      const text = _getText(node);
      scan.headings.push({ text: text.trim(), id: slugger.slug(text), line: _line(node) });
    }
    // Fenced code blocks: code block showcases' entry points, and virtual files with no showcase adapter
    if (node.type === 'code') {
      const lang = node.lang ?? '';
      if (isShowcaseMarker(lang)) {
        error(node, `The showcase marker must follow the code block's language ("\`\`\`<language> ${lang}")`);
        return;
      }
      const meta = (node.meta ?? '').trim();
      if (!lang || !isShowcaseMarker(meta.split(/\s+/)[0])) return;
      const { marker, error: markerError } = parseShowcaseMarker(meta);
      if (!marker) return error(node, markerError);
      // Where a code block's keys may be used
      if (marker.display !== undefined) {
        return error(node, `A code block showcase is always shown as a block; the keys "inline" and "block" are for linked showcases only`);
      }
      if (marker.file !== undefined && !isValidVirtualFileName(marker.file)) {
        return error(node, `Invalid virtual file name "${marker.file}": use a plain file name, with no "/" or "\\"`);
      }
      // A virtual file with no showcase adapter, never built
      if (marker.file !== undefined && marker.adapter === undefined) {
        if (marker.include !== undefined) {
          return error(node, `A virtual file with no showcase adapter can't include files; only a showcase's marker can have an "include" key`);
        }
        if (marker.overlay !== undefined) {
          return error(node, `A virtual file with no showcase adapter has no showcase frame, so it can't have the key "overlay"`);
        }
        const built = marker.views?.find((view) => view === 'demo' || view === 'console');
        if (built) {
          return error(
            node,
            `A virtual file with no showcase adapter is never built, so it can't have the view "${built}"; its views are source, markdown and none`,
          );
        }
        if (marker.views?.some((view) => typeof view === 'object' && view.path !== undefined)) {
          return error(node, `A virtual file with no showcase adapter shows only itself, so its "source" views name no file; use "source#<selectors>"`);
        }
        const own = virtualPath(marker.file);
        const views = _resolveSourceViews(path, own, marker.views);
        scan.virtualFiles.push({
          path: own,
          named: true,
          views: ('views' in views && views.views) || [toShowcaseView('source', own)],
          content: node.value ?? '',
          documentation: path,
          line: _line(node),
          offset: node.position?.start.offset ?? 0,
        });
        return;
      }
      // A code block showcase's entry point: named by the "file" key, with the extension its language gives, or with a generated name
      const extension = _EXTENSIONS[lang.toLowerCase()] ?? lang.toLowerCase();
      if (marker.file !== undefined && !marker.file.endsWith(`.${extension}`)) {
        return error(node, `The code block showcase's name "${marker.file}" must end in ".${extension}", the extension its language "${lang}" gives`);
      }
      addShowcase(node, 'code-block', marker, (index) => {
        const name = marker.file ?? `${stem}.showcase-${index}.${extension}`;
        if (!isValidVirtualFileName(name)) {
          error(node, `The code block's language "${lang}" can't be a file extension`);
          return undefined;
        }
        scan.virtualFiles.push({
          path: virtualPath(name),
          named: marker.file !== undefined,
          showcase: `${path}#${index}`,
          content: node.value ?? '',
          documentation: path,
          line: _line(node),
          offset: node.position?.start.offset ?? 0,
        });
        return virtualPath(name);
      });
      return;
    }

    // Embeds: an inline link titled with the keyword, alone in its paragraph (D1292, D1304, D1305 in PLAN-P44-embedded-pages.md)
    const words = (node.title ?? '').trim().split(/\s+/);
    if (words[0] === EMBED_KEYWORD && (node.type === 'link' || node.type === 'image' || node.type === 'definition')) {
      if (node.type !== 'link') {
        error(node, `Only inline links can embed a page; ${node.type === 'image' ? 'an image' : 'a reference definition'} can't be titled "${EMBED_KEYWORD}"`);
        return;
      }
      const embed = _resolveEmbed(path, node, ancestors, words);
      if ('error' in embed) return error(node, embed.error);
      scan.embeds.push({ target: embed.target, line: _line(node), offset: node.position?.start.offset ?? 0 });
      return;
    }

    // Images and reference definitions never hold a marker
    const titled = isShowcaseMarker((node.title ?? '').trim().split(/\s+/)[0]);
    if ((node.type === 'image' || node.type === 'definition') && titled) {
      error(node, `Only inline links can be showcases; ${node.type === 'image' ? 'an image' : 'a reference definition'} can't hold a showcase marker`);
      return;
    }

    // Links: linked showcases' entry points, and links and images to check
    if (node.type === 'link' && titled) {
      const { marker, error: markerError } = parseShowcaseMarker(node.title!);
      if (!marker) return error(node, markerError);
      if (marker.file !== undefined) {
        return error(
          node,
          `A linked showcase can't have a "file" key: its entry point is a real file already; "file=<name>" names a code block's virtual file`,
        );
      }
      if (marker.display === 'block') {
        const blockError = _checkBlockPlacement(node, ancestors, 'A linked showcase shown as a block');
        if (blockError) return error(node, blockError);
      }
      const entry = _resolveEntry(path, node.url ?? '');
      if ('error' in entry) return error(node, entry.error);
      addShowcase(node, 'link', marker, () => entry.path);
      return;
    }
    if (!node.url || isAbsoluteUrl(node.url) || node.url.startsWith('#')) return;
    if (node.type === 'link' || node.type === 'definition') {
      scan.links.push({ href: node.url, line: _line(node) });
    } else if (node.type === 'image') {
      scan.images.push({ href: node.url, line: _line(node) });
    }
  });
  return scan;
}

/**
 * Resolves an embed's link: its title the keyword alone, alone in its paragraph, its target a relative path (or one from the root) with no query or
 * fragment, inside the host repository
 * @param from POSIX-style path of the documentation file holding the link
 * @param node The link
 * @param ancestors Its ancestors, from the root
 * @param words The words of its title
 * @returns Its target, resolved, or the error that prevents embedding it
 */
function _resolveEmbed(from: string, node: _Node, ancestors: _Node[], words: string[]): { target: ResolvedPath } | { error: string } {
  const href = node.url ?? '';
  if (words.length > 1) {
    return { error: `An embedded page's link must be titled "${EMBED_KEYWORD}" alone, not "${node.title!.trim()}"` };
  }
  const placementError = _checkBlockPlacement(node, ancestors, "An embedded page's link");
  if (placementError) return { error: placementError };
  if (isAbsoluteUrl(href)) {
    return { error: `An embedded page must be a documentation file of the host repository, not "${href}"` };
  }
  const target = splitLink(href);
  if (!target) {
    return { error: `An embedded page's link "${href}" can't be URL-decoded` };
  }
  if (target.query || target.fragment) {
    return { error: `An embedded page's link can't have a query or fragment: "${href}"` };
  }
  const resolved = resolvePath(from, target.path);
  if (!resolved) {
    return { error: `An embedded page's link "${href}" leads outside the host repository` };
  }
  return { target: resolved };
}

/**
 * Resolves a linked showcase's entry point: a relative path with no query or fragment, inside the host repository, naming a file
 * @param from POSIX-style path of the documentation file holding the link
 * @param href The link's target
 * @returns The entry point's path, relative to the root, or the error that prevents resolving it (whether the file exists is not checked here)
 */
function _resolveEntry(from: string, href: string): { path: string } | { error: string } {
  if (isAbsoluteUrl(href)) {
    return { error: `A linked showcase's entry point must be a relative path, not "${href}"` };
  }
  const target = splitLink(href);
  if (!target) {
    return { error: `A linked showcase's entry point "${href}" can't be URL-decoded` };
  }
  if (target.query || target.fragment) {
    return { error: `A linked showcase's entry point can't have a query or fragment: "${href}"` };
  }
  const resolved = resolvePath(from, target.path);
  if (!resolved) {
    return { error: `A linked showcase's entry point "${href}" is outside the host repository` };
  }
  if (resolved.isFolder || !resolved.path) {
    return { error: `A linked showcase's entry point "${href}" must name a file, not a folder` };
  }
  return { path: resolved.path };
}

/**
 * Resolves the views a marker writes: each `source` view's file against the documentation file's folder, as included files are (inside the host
 * repository, naming a file, not the showcase's own entry point), or the entry point for a `source` view naming none; an excerpt's lines are left
 * empty, for `check` to resolve
 * @param from POSIX-style path of the documentation file holding the marker
 * @param own POSIX-style path of the showcase's entry point (or of the virtual file), relative to the root
 * @param written The views, as the marker writes them, if it has `view=`
 * @returns The views, resolved, or undefined if the marker has none; or the error that prevents resolving them
 */
function _resolveSourceViews(from: string, own: string, written: ShowcaseMarkerView[] | undefined): { views?: ShowcaseView[] } | { error: string } {
  if (!written) return {};
  const views: ShowcaseView[] = [];
  for (const view of written) {
    if (typeof view === 'string') {
      views.push(toShowcaseView(view, own));
      continue;
    }
    let path = own;
    if (view.path !== undefined) {
      const quoted = `"source:${view.path}"`;
      const resolved = resolvePath(from, view.path);
      if (!resolved) return { error: `The view ${quoted} names a file outside the host repository` };
      if (resolved.isFolder || !resolved.path) return { error: `The view ${quoted} must name a file, not a folder` };
      if (resolved.path === own) return { error: `The view ${quoted} names the showcase's own entry point; use "source"` };
      path = resolved.path;
    }
    views.push({ kind: 'source', path, ...(view.selectors !== undefined ? { excerpt: { selectors: view.selectors, lines: [] } } : {}) });
  }
  return { views };
}

/**
 * Resolves a showcase's included files against its documentation file's folder: each inside the host repository, naming a file (whether it
 * exists is not checked here), none the entry point itself, none twice
 * @param from POSIX-style path of the documentation file holding the showcase
 * @param entry POSIX-style path of the showcase's entry point, relative to the root
 * @param include The included paths, URL-decoded, as written
 * @returns The included files' paths, relative to the root, in the marker's order, or the error that prevents resolving them
 */
function _resolveIncludes(from: string, entry: string, include: string[]): { paths: string[] } | { error: string } {
  const paths: string[] = [];
  for (const written of include) {
    const resolved = resolvePath(from, written);
    if (!resolved) {
      return { error: `Included file "${written}" is outside the host repository` };
    }
    if (resolved.isFolder || !resolved.path) {
      return { error: `Included file "${written}" must name a file, not a folder` };
    }
    if (resolved.path === entry) {
      return { error: `Included file "${written}" is the showcase's own entry point` };
    }
    if (paths.includes(resolved.path)) {
      return { error: `Included file "${resolved.path}" is listed twice` };
    }
    paths.push(resolved.path);
  }
  return { paths };
}

/**
 * Gets a showcase's tabs: what its marker's `include` key lists, in its order, each path resolved; where it doesn't list `source`, the source tab
 * goes before the first included file, or last when there is none (so `include=markdown` puts the Markdown tab first)
 * @param listed What the marker's `include` key lists (its paths as written), if it has one
 * @param paths The included files' paths, resolved, in the marker's order
 * @returns The tabs
 */
function _getTabs(listed: ShowcaseTab[] | undefined, paths: string[]): ShowcaseTab[] {
  let file = 0;
  const tabs = (listed ?? paths.map((path) => ({ kind: 'file' as const, path }))).map((tab) =>
    tab.kind === 'file' ? { kind: 'file' as const, path: paths[file++] } : tab,
  );
  if (tabs.some((tab) => tab.kind === 'source')) return tabs;
  const first = tabs.findIndex((tab) => tab.kind === 'file');
  tabs.splice(first === -1 ? tabs.length : first, 0, { kind: 'source' });
  return tabs;
}

/**
 * Checks where a link replaced by a block is (a linked showcase shown as a block, or an embedded page): alone in its paragraph (apart from
 * whitespace), that paragraph anywhere but in a footnote definition (in a list item, a blockquote, or neither)
 * @param node The link
 * @param ancestors Its ancestors, from the root
 * @param subject What the link is, starting the error's message
 * @returns The error, or undefined if it is placed as a block can be
 */
function _checkBlockPlacement(node: _Node, ancestors: _Node[], subject: string): string | undefined {
  const parent = ancestors[ancestors.length - 1];
  if (parent?.type !== 'paragraph') {
    return `${subject} must be alone in a paragraph, not in a "${parent?.type ?? 'root'}" node`;
  }
  if (parent.children!.some((child) => child !== node && !(child.type === 'text' && !child.value?.trim()))) {
    return `${subject} must be alone in its paragraph`;
  }
  if (ancestors.some((ancestor) => ancestor.type === 'footnoteDefinition')) {
    return `${subject} can't be in a footnote`;
  }
  return undefined;
}

/**
 * Visits every node of a syntax tree, in document order
 * @param node Node to start at
 * @param ancestors The node's ancestors, from the root
 * @param visitor Called for each node, with its ancestors
 */
function _visit(node: _Node, ancestors: _Node[], visitor: (node: _Node, ancestors: _Node[]) => void): void {
  visitor(node, ancestors);
  for (const child of node.children ?? []) {
    _visit(child, [...ancestors, node], visitor);
  }
}

/**
 * Gets a node's text as the showroom renders it: its text nodes' and code spans' values, in document order, without images and HTML (which the
 * showroom skips)
 * @param node A syntax tree node
 * @returns Its text
 */
function _getText(node: _Node): string {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value ?? '';
  return (node.children ?? []).map(_getText).join('');
}

/**
 * Gets the line a node starts at
 * @param node A syntax tree node
 * @returns Its line, from 1
 */
function _line(node: _Node): number {
  return node.position?.start.line ?? 1;
}

// #endregion
