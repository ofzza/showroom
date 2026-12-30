/**
 * The Vite configuration of the showroom, shared by `showroom serve` and `showroom build`: Vite's root is the application's folder inside
 * the package (`dist/app/`), the shown host information is served as a virtual module, the showcase frames are served from disk (or from memory) or
 * copied into the build from disk, the shared Mermaid bundle is served from the package or copied into the build while a showcase frame uses it, the linked files are
 * served from the host repository or copied into the build, and React is always `showroom`'s own copy. Internal: not re-exported.
 */

import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Alias, InlineConfig, Plugin } from 'vite';
import type { ShowcaseRecording } from '../adapters/showcase/index.js';
import type { CheckIssue } from '../cli/check/index.js';
import type { HostInformation, LinkedFile, Showcase, ShowcaseView } from '../host/index.js';
import { LINKED_FILES_FOLDER, getLanguage, getLinkedFileUrl } from '../linked-files/index.js';
import { getRelativePath, getShowcaseSources, isSourceView } from '../markdown/index.js';
import { getNarrowBreakpoint } from '../styling/index.js';
import type { ShownHostInformation, ShownIssue, ShownStyling, ShownTab, ShownTabSource } from '../app/host/index.js';
import type { StylingConfiguration } from '../configuration/index.js';
import {
  HASH_PARAMETER,
  MERMAID_ENTRY_FILE,
  MERMAID_FOLDER,
  getMermaidDir,
  getShowcaseFrameHash,
  getShowcaseFrameUrl,
  isShowcaseFrameDiskFile,
  type ShowcaseFrame,
} from '../showcases/index.js';

// #region Shown host information

/**
 * Id of the virtual module serving the shown host information, which the showroom's entry point imports
 */
export const HOST_MODULE_ID = 'virtual:showroom-host';

/**
 * Id the virtual module is resolved to; the `\0` prefix keeps other plugins from treating it as a file
 */
export const RESOLVED_HOST_MODULE_ID = `\0${HOST_MODULE_ID}`;

/**
 * Checks if a showcase's views load its showcase frame: `demo`, or `console` (whose page runs hidden without `demo`)
 * @param views The showcase's views
 * @returns True if a view needs its page running
 */
export function loadsShowcaseFrame(views: readonly ShowcaseView[]): boolean {
  return views.includes('demo') || views.includes('console');
}

/**
 * Represents what building the showcases gave, as far as the shown host information needs it (see BuildShowcasesResult)
 */
export interface ShownBuild {
  /**
   * The showcase frames of the showcases that built, by showcase id
   */
  frames: ReadonlyMap<string, Pick<ShowcaseFrame, 'folder' | 'page' | 'files'>>;
  /**
   * The checks each showcase's build ran to completion, by showcase id; none if not given
   */
  checks?: ReadonlyMap<string, string[]>;
  /**
   * The issues of each showcase, as shown, by showcase id; none if not given
   */
  shownIssues?: ReadonlyMap<string, ShownIssue[]>;
  /**
   * The recordings of the recorded showcases that built, by showcase id; none if not given
   */
  recordings?: ReadonlyMap<string, ShowcaseRecording>;
  /**
   * True if the host repository's code was allowed to run (see CheckResult's `trusted`); false if not given
   */
  trusted?: boolean;
}

/**
 * Gets the views a showcase shows without trust: a plain `source` view (its entry point in full) in place of the first of its views that load its
 * showcase frame (`demo`, `console`), the others dropped, unless it has a plain `source` view already; its other views kept as they are, `source`
 * views naming a file or an excerpt among them, as reading files runs nothing of the host repository (D981, D1000)
 * @param views The showcase's views
 * @param entry POSIX-style path of the showcase's entry point, relative to the host repository's root
 * @returns The views shown, in their order
 */
export function getUntrustedViews(views: readonly ShowcaseView[], entry: string): ShowcaseView[] {
  // Told apart by what they show, not by identity: each `source` view is an object of its own
  let plain = views.some((view) => isSourceView(view) && view.path === entry && !view.excerpt);
  return views.flatMap((view): ShowcaseView[] => {
    if (view !== 'demo' && view !== 'console') return [view];
    if (plain) return [];
    plain = true;
    return [{ kind: 'source', path: entry }];
  });
}

/**
 * Name of the showcase adapter whose showcases show no `build` status mark unless their build has issues, as nothing builds them
 */
const _UNBUILT_ADAPTER = 'html';

/**
 * Checks if a showcase shows a `build` status mark: every showcase does, but an `html` one without issues of its build (those naming no check)
 * @param showcase The showcase
 * @param issues Its issues
 * @returns True if it shows one
 */
export function hasBuildMark(showcase: Pick<Showcase, 'adapter'>, issues: readonly ShownIssue[]): boolean {
  return showcase.adapter !== _UNBUILT_ADAPTER || issues.some((issue) => issue.check === undefined);
}

/**
 * Gets the shown host information: the part of the host information the showroom presents. Without trust, every showcase shows its source (see
 * getUntrustedViews()), with no checks, issues, `build` status mark or showcase frame.
 * @param host Host information
 * @param built What building the showcases gave, and whether the host repository was trusted; nothing built, without trust, when not given
 * @param hashes The hashes of the text linked files shown as tabs, by path (see getTabFileHashes()); a tab without one has no hash in its URL
 * @param options Options from the configuration: whether showcases shown as blocks get their Markdown tab
 * @returns The project information, documentation files and linked files, without the code file index; every showcase, built or not, each with its
 * views, its Markdown source, its tabs, its checks and issues, its `build` status mark, and its showcase frame's URL where it built and a view loads
 * it; the virtual files with no showcase adapter whose views aren't a single `source` view; and whether the host repository was trusted
 */
export function getShownHostInformation(
  host: HostInformation,
  built: ShownBuild = { frames: new Map() },
  hashes: ReadonlyMap<string, string> = new Map(),
): ShownHostInformation {
  // Each documentation file holding a shown showcase or virtual file is parsed once, for their Markdown sources
  const sources = new Map<string, Map<number, string>>();
  const getSources = (path: string) => {
    if (!sources.has(path)) sources.set(path, getShowcaseSources(host.documentation.find((file) => file.path === path)?.content ?? ''));
    return sources.get(path)!;
  };
  const trusted = built.trusted ?? false;
  const showcases = host.showcases.map((showcase) => {
    const frame = trusted ? built.frames.get(showcase.id) : undefined;
    const { id, documentation, offset, display } = showcase;
    const views = trusted ? showcase.views : getUntrustedViews(showcase.views, showcase.entry);
    const markdown = getSources(documentation).get(offset) ?? '';
    const tabs = getShownTabs(host, showcase, hashes, markdown);
    const checks = (trusted && built.checks?.get(id)) || [];
    const issues = (trusted && built.shownIssues?.get(id)) || [];
    const url = frame && loadsShowcaseFrame(views) ? { url: getShowcaseFrameUrl(frame) } : {};
    // A recording is text, with nothing to load, so it is shipped whatever the views
    const recording = trusted ? built.recordings?.get(id) : undefined;
    return {
      id,
      documentation,
      offset,
      display,
      views,
      markdown,
      tabs,
      entryTab: showcase.tabs.findIndex((tab) => tab.kind === 'source'),
      ...url,
      checks,
      issues,
      buildMark: trusted && hasBuildMark(showcase, issues),
      ...(recording ? { recording } : {}),
      ...(showcase.overlay !== undefined ? { overlay: showcase.overlay } : {}),
    };
  });
  const virtualFiles = host.virtualFiles.flatMap(({ path, documentation, offset, views, content }) =>
    // A single plain source view is an ordinary code block (D987)
    views && !(views.length === 1 && isSourceView(views[0]) && !views[0].excerpt)
      ? [{ path, documentation, offset, views, markdown: getSources(documentation).get(offset) ?? '', content }]
      : [],
  );
  return {
    project: host.project,
    documentation: host.documentation,
    showcases,
    virtualFiles,
    linkedFiles: host.linkedFiles,
    ...(host.navigation ? { navigation: host.navigation } : {}),
    trusted,
    ...(host.styling ? { styling: getShownStyling(host.styling, hashes) } : {}),
  };
}

/**
 * Gets the shown styling (D1268 in PLAN-P43-styling.md): the configured styling, its logo's and favicon's paths as linked files' URLs, each with its
 * content's hash where it has one; the favicon the logo's light image where only a logo is configured; and the Narrow layout's breakpoint where
 * it is derived (D1323 in PLAN-P45-narrow-breakpoint.md)
 * @param styling The host information's styling, its images' paths resolved from the root
 * @param hashes The hashes of the linked files, by path (see getTabFileHashes())
 * @returns The shown styling, a key not configured left out
 */
export function getShownStyling(styling: StylingConfiguration, hashes: ReadonlyMap<string, string> = new Map()): ShownStyling {
  const url = (path: string): string => {
    const hash = hashes.get(path);
    return hash === undefined ? getLinkedFileUrl(path) : `${getLinkedFileUrl(path)}?${HASH_PARAMETER}=${hash}`;
  };
  const { logo, favicon, ...rest } = styling;
  const logos =
    logo === undefined ? undefined : typeof logo === 'string' ? { light: url(logo), dark: url(logo) } : { light: url(logo.light), dark: url(logo.dark) };
  const icon = favicon !== undefined ? url(favicon) : logos?.light;
  const narrowBreakpoint = getNarrowBreakpoint(styling);
  return { ...rest, ...(logos ? { logo: logos } : {}), ...(icon ? { favicon: icon } : {}), ...(narrowBreakpoint ? { narrowBreakpoint } : {}) };
}

/**
 * Gets a showcase's tabs, in their order (`Showcase.tabs`): its entry point's, its included files', and its Markdown tab where `include=` lists it;
 * each file looked up in the virtual files, the documentation files, then the linked files, and a file in none of them (a linked showcase's entry
 * point `check` didn't collect) a missing tab
 * @param host Host information
 * @param showcase The showcase
 * @param hashes The hashes of the text linked files shown as tabs, by path
 * @param markdown Its Markdown source (see getShowcaseSources()), for its Markdown tab
 * @returns The tabs
 */
export function getShownTabs(host: HostInformation, showcase: Showcase, hashes: ReadonlyMap<string, string> = new Map(), markdown = ''): ShownTab[] {
  return showcase.tabs.map((tab) => {
    if (tab.kind === 'markdown') return getMarkdownTab(showcase, markdown);
    const path = tab.kind === 'source' ? showcase.entry : tab.path;
    return {
      label: tab.kind === 'source' && showcase.kind === 'code-block' ? getLanguage(path).toUpperCase() : getRelativePath(showcase.documentation, path),
      path,
      language: getLanguage(path),
      source: _getTabSource(host, path, hashes),
    };
  });
}

/**
 * Label of a showcase's Markdown tab
 */
export const MARKDOWN_TAB_LABEL = 'Markdown';

/**
 * Gets a showcase's Markdown tab, where its marker's `include=` lists `markdown`: the showcase as written in its documentation file (its fence, or
 * its link)
 * @param showcase The showcase
 * @param source Its Markdown source (see getShowcaseSources())
 * @returns The tab, under the documentation file's path
 */
export function getMarkdownTab(showcase: Showcase, source: string): ShownTab {
  return { label: MARKDOWN_TAB_LABEL, path: showcase.documentation, language: 'md', source: { kind: 'virtual', content: source }, markdown: true };
}

/**
 * Gets where a tab gets its content
 * @param host Host information
 * @param path POSIX-style path of the tab's file, relative to the host repository's root
 * @param hashes The hashes of the text linked files shown as tabs, by path
 * @returns The tab's source
 */
function _getTabSource(host: HostInformation, path: string, hashes: ReadonlyMap<string, string>): ShownTabSource {
  const virtual = host.virtualFiles.find((file) => file.path === path);
  if (virtual) return { kind: 'virtual', content: virtual.content };
  if (host.documentation.some((file) => file.path === path)) return { kind: 'documentation' };
  const linked = host.linkedFiles.find((file) => file.path === path);
  if (!linked) return { kind: 'missing' };
  const hash = linked.text ? hashes.get(path) : undefined;
  return { kind: 'file', url: hash === undefined ? getLinkedFileUrl(path) : `${getLinkedFileUrl(path)}?${HASH_PARAMETER}=${hash}`, text: linked.text };
}

/**
 * Gets the hashes of the text linked files that showcases show as tabs (a linked showcase's entry point, an included file), and of the styling's
 * images (whatever their content, D1268 in PLAN-P43-styling.md), reading each; another file that isn't text is never read, as its tab only links to
 * it, and one that can't be read gets no hash
 * @param root Path of the host repository's root
 * @param host Host information
 * @returns The hashes (as getShowcaseFrameHash() gives them for the file alone), by POSIX-style path relative to the root
 */
export async function getTabFileHashes(root: string, host: HostInformation): Promise<Map<string, string>> {
  const text = new Set(host.linkedFiles.filter((file) => file.text).map((file) => file.path));
  const linked = new Set(host.linkedFiles.map((file) => file.path));
  const { logo, favicon } = host.styling ?? {};
  const images = [...(logo === undefined ? [] : typeof logo === 'string' ? [logo] : [logo.light, logo.dark]), ...(favicon === undefined ? [] : [favicon])];
  const paths = new Set([
    ...host.showcases.flatMap((showcase) => [showcase.entry, ...showcase.include]).filter((path) => text.has(path)),
    ...images.filter((path) => linked.has(path)),
  ]);
  const hashes = new Map<string, string>();
  await Promise.all(
    [...paths].map(async (path) => {
      const content = await readFile(join(root, path)).catch(() => undefined);
      if (content) hashes.set(path, getShowcaseFrameHash([{ path, content }]));
    }),
  );
  return hashes;
}

/**
 * Escapes text for HTML
 * @param text Text to escape
 * @returns The text with `&`, `<`, `>` and `"` escaped
 */
function _escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Creates the Vite plugin serving the shown host information as the `virtual:showroom-host` module's default export, the current issues as its
 * `issues` export and whether a run is in progress as its `running` export, with an empty source map, and setting the page's `<title>` to the
 * project's name
 * @param getHost Gets the shown host information to serve; called on every load, so it can change while serving
 * @param getIssues Gets the current issues to show (`serve`'s); none if not given (`build`, which stops on errors)
 * @param getRunning Checks if a run is in progress (`serve`'s); never if not given (`build`)
 * @returns The Vite plugin
 */
export function createHostPlugin(
  getHost: () => ShownHostInformation,
  getIssues: () => CheckIssue[] = () => [],
  getRunning: () => boolean = () => false,
): Plugin {
  return {
    name: 'showroom-host',
    resolveId: (id) => (id === HOST_MODULE_ID ? RESOLVED_HOST_MODULE_ID : undefined),
    // An empty map, so Vite's dev server attaches no inline source map to the generated module, which has nothing to map to and would
    // otherwise be served about 5 times as large (D1155 in .workflow/PLAN-P38-build-performance.md)
    load: (id) =>
      id === RESOLVED_HOST_MODULE_ID
        ? {
            code: `export default ${JSON.stringify(getHost())};\nexport const issues = ${JSON.stringify(getIssues())};\nexport const running = ${getRunning()};\n`,
            map: { mappings: '' },
          }
        : undefined,
    // A function, so `$` patterns in the project's name stay text
    transformIndexHtml: (html) => html.replace(/<title>[^<]*<\/title>/, () => `<title>${_escapeHtml(getHost().project.name)}</title>`),
  };
}

// #endregion

// #region Showcase frames

/**
 * Content types of the files a showcase frame is served with, by extension; any other file is served as `application/octet-stream`
 */
const _CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

/**
 * Gets the content type of a showcase frame's file
 * @param path Path of the file
 * @returns Its content type, by its extension, case-insensitively
 */
export function getContentType(path: string): string {
  const extension = /\.([^./]+)$/.exec(path)?.[1].toLowerCase();
  return (extension && Object.hasOwn(_CONTENT_TYPES, extension) && _CONTENT_TYPES[extension]) || 'application/octet-stream';
}

/**
 * Represents a Connect middleware, as Vite's dev server runs them
 */
export type Middleware = (request: IncomingMessage, response: ServerResponse, next: () => void) => void;

/**
 * Gets the path a request names, relative to the server's root and URL-decoded, without its query or fragment
 * @param request The request
 * @returns The path, or undefined if it can't be URL-decoded
 */
function _getRequestPath(request: IncomingMessage): string | undefined {
  try {
    return (request.url ?? '').split(/[?#]/)[0].replace(/^\/+/, '').split('/').map(decodeURIComponent).join('/');
  } catch (_err) {
    return undefined;
  }
}

/**
 * Answers a request with a 404, with `Cache-Control: no-store`
 * @param request The request
 * @param response Its response
 */
function _notFound(request: IncomingMessage, response: ServerResponse): void {
  response.statusCode = 404;
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');
  response.end(request.method === 'HEAD' ? undefined : 'Not found');
}

/**
 * Answers a request with a file's content, with `Cache-Control: no-store` unless told otherwise
 * @param request The request
 * @param response Its response
 * @param contentType Content type of the file
 * @param content Content of the file
 * @param cacheControl Its `Cache-Control` header
 */
function _send(request: IncomingMessage, response: ServerResponse, contentType: string, content: Uint8Array, cacheControl = 'no-store'): void {
  response.statusCode = 200;
  response.setHeader('Cache-Control', cacheControl);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Type', contentType);
  response.setHeader('Content-Length', content.byteLength);
  response.end(request.method === 'HEAD' ? undefined : content);
}

/**
 * Creates the dev server's middleware serving the showcase frames from memory, at the paths `build` writes them to, with `Cache-Control: no-store`;
 * a file kept on disk (a source map) is read from its recorded path on each request, never from a path the request names. It answers only the
 * requests inside a showcase frame's folder: a file of the showcase frame, or a 404 for a missing one (or one on disk that can't be read); every
 * other request (e.g. the showroom's own `showcases/index.js`) goes on to Vite.
 * @param getFrames Gets the showcase frames to serve, by showcase id; called on every request, so they can change while serving
 * @returns The middleware
 */
export function createShowcaseFramesMiddleware(getFrames: () => ReadonlyMap<string, ShowcaseFrame>): Middleware {
  return (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const path = _getRequestPath(request);
    if (path === undefined) return next();
    for (const frame of getFrames().values()) {
      if (!path.startsWith(`${frame.folder}/`)) continue;
      const file = frame.files.find((candidate) => candidate.path === path.slice(frame.folder.length + 1));
      if (!file) return _notFound(request, response);
      if (isShowcaseFrameDiskFile(file)) {
        readFile(file.disk).then(
          (content) => _send(request, response, getContentType(file.path), content),
          () => _notFound(request, response),
        );
        return;
      }
      const content = typeof file.content === 'string' ? Buffer.from(file.content, 'utf8') : Buffer.from(file.content);
      return _send(request, response, getContentType(file.path), content);
    }
    next();
  };
}

/**
 * Number of showcase frame files `build` copies into the output folder at once
 */
export const FRAME_COPY_CONCURRENCY = 8;

/**
 * Creates the Vite plugin of the showcase frames: in `serve`, its middleware hands them out (from disk, or from memory), ahead of Vite's own; in `build`, it
 * copies their files, kept on disk, into the output folder once Vite has written its bundle (after emptying the folder), each in its showcase frame's
 * folder, never through the bundle, so that they never come back into memory all at once (D1217, D1218)
 * @param getFrames Gets the showcase frames to serve or copy, by showcase id
 * @returns The Vite plugin
 */
export function createShowcaseFramesPlugin(getFrames: () => ReadonlyMap<string, ShowcaseFrame>): Plugin {
  return {
    name: 'showroom-showcase-frames',
    configureServer(server) {
      server.middlewares.use(createShowcaseFramesMiddleware(getFrames));
    },
    async writeBundle(options, bundle) {
      const outDir = options.dir;
      if (outDir === undefined) return this.error('The build has no output folder to copy the showcase frames into');
      const copies: { from: string; to: string }[] = [];
      for (const frame of getFrames().values()) {
        for (const file of frame.files) {
          const fileName = `${frame.folder}/${file.path}`;
          // `build` always keeps the showcase frames' files on disk (D1220)
          if (!isShowcaseFrameDiskFile(file)) return this.error(`The showcase frame's file ${fileName} is in memory, which build never copies`);
          if (fileName in bundle) return this.error(`The showcase frame's file ${fileName} would replace a file of the build`);
          copies.push({ from: file.disk, to: join(outDir, ...fileName.split('/')) });
        }
      }
      let next = 0;
      const worker = async () => {
        while (next < copies.length) {
          const { from, to } = copies[next++];
          await mkdir(dirname(to), { recursive: true });
          await copyFile(from, to);
        }
      };
      await Promise.all(Array.from({ length: Math.min(FRAME_COPY_CONCURRENCY, copies.length) }, worker));
    },
  };
}

// #endregion

// #region The shared Mermaid bundle

/**
 * `Cache-Control` header of the shared Mermaid bundle's chunks, whose names carry their content's hash
 */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * Lists the files of the shared Mermaid bundle: every file of its folder, at any depth, but dotfiles (its stamp) and what dot folders hold
 * @param mermaidDir Folder of the bundle
 * @returns POSIX-style paths relative to the folder, sorted, or undefined if the bundle is missing (no entry point)
 */
export async function listMermaidFiles(mermaidDir: string): Promise<string[] | undefined> {
  const entries = await readdir(mermaidDir, { recursive: true, withFileTypes: true }).catch(() => undefined);
  const files = entries
    ?.filter((entry) => entry.isFile())
    .map((entry) => _relativePosix(mermaidDir, join(entry.parentPath, entry.name)))
    .filter((path) => !path.split('/').some((segment) => segment.startsWith('.')))
    .sort();
  return files?.includes(MERMAID_ENTRY_FILE) ? files : undefined;
}

/**
 * Gets a path relative to a folder, in POSIX style
 * @param folder The folder
 * @param path A path inside it
 * @returns The relative path, with `/` separators
 */
function _relativePosix(folder: string, path: string): string {
  return relative(folder, path).split(sep).join('/');
}

/**
 * Checks if any showcase frame loads the shared Mermaid bundle
 * @param frames The showcase frames
 * @returns True if one does
 */
export function usesMermaid(frames: ReadonlyMap<string, Pick<ShowcaseFrame, 'mermaid'>>): boolean {
  return [...frames.values()].some((frame) => frame.mermaid === true);
}

/**
 * Represents the shared Mermaid bundle as the showroom's Vite configuration hands it out
 */
export interface MermaidBundle {
  /**
   * Folder of the bundle (see getMermaidDir())
   */
  mermaidDir: string;
  /**
   * Gets the showcase frames being served or built, by showcase id, to tell if any uses the bundle
   */
  getFrames: () => ReadonlyMap<string, ShowcaseFrame>;
  /**
   * Called once, the first time a showcase frame uses the bundle while its folder is missing (a compilation alone, without `npm run build`)
   */
  onMissing?: (message: string) => void;
}

/**
 * Gets the warning of a missing shared Mermaid bundle
 * @param mermaidDir Folder of the bundle
 * @returns The warning's message
 */
export function getMissingMermaidMessage(mermaidDir: string): string {
  return `The shared Mermaid bundle is missing from ${mermaidDir}, so showcases drawing diagrams won't draw them; build it with \`npm run build\``;
}

/**
 * Creates the dev server's middleware serving the shared Mermaid bundle from its folder, read on every request, at the path `build` copies it to
 * (`mermaid/<path>`), with `X-Content-Type-Options: nosniff`: its chunks `immutable` (see IMMUTABLE_CACHE_CONTROL), its entry point and its notices
 * `no-store`. It answers every request in the bundle's folder: one of its files while a current showcase frame uses it, or a 404 (a missing file,
 * a dotfile, a path leading out of it, or no showcase frame using it), so `serve` hands out nothing `build` doesn't emit; every other request goes on.
 * @param bundle The bundle, its folder listed once (see listMermaidFiles())
 * @param warnMissing Warns that the bundle is missing, at most once
 * @returns The middleware
 */
export function createMermaidMiddleware({ mermaidDir, getFrames }: MermaidBundle, warnMissing: () => void = () => {}): Middleware {
  let listing: Promise<string[] | undefined> | undefined;
  return (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const path = _getRequestPath(request);
    if (path === undefined || !path.startsWith(`${MERMAID_FOLDER}/`)) return next();
    if (!usesMermaid(getFrames())) return _notFound(request, response);
    const file = path.slice(MERMAID_FOLDER.length + 1);
    listing ??= listMermaidFiles(mermaidDir);
    listing
      .then(async (files) => {
        if (!files) warnMissing();
        // Only a listed file is read, so no path leads out of the folder
        if (!files?.includes(file)) return _notFound(request, response);
        const content = await readFile(join(mermaidDir, ...file.split('/')));
        const cacheControl = file.includes('/') ? IMMUTABLE_CACHE_CONTROL : 'no-store';
        _send(request, response, getContentType(file), content, cacheControl);
      })
      .catch(() => _notFound(request, response));
  };
}

/**
 * Creates the Vite plugin of the shared Mermaid bundle: in `serve`, its middleware hands it out from its folder, ahead of Vite's own; in `build`, it
 * copies the folder's files into the build, once, at `mermaid/<path>`, only when a showcase frame emitted uses it, so that the build's
 * `emptyOutDir` and its marker cover them. Either way, a missing bundle is warned of once (see MermaidBundle's `onMissing`).
 * @param bundle The bundle
 * @returns The Vite plugin
 */
export function createMermaidPlugin(bundle: MermaidBundle): Plugin {
  let warned = false;
  const warnMissing = () => {
    if (warned) return;
    warned = true;
    bundle.onMissing?.(getMissingMermaidMessage(bundle.mermaidDir));
  };
  return {
    name: 'showroom-mermaid',
    configureServer(server) {
      server.middlewares.use(createMermaidMiddleware(bundle, warnMissing));
    },
    async generateBundle() {
      if (!usesMermaid(bundle.getFrames())) return;
      const files = await listMermaidFiles(bundle.mermaidDir);
      if (!files) return warnMissing();
      for (const file of files) {
        this.emitFile({ type: 'asset', fileName: `${MERMAID_FOLDER}/${file}`, source: await readFile(join(bundle.mermaidDir, ...file.split('/'))) });
      }
    },
  };
}

// #endregion

// #region Linked files

/**
 * Extensions of the linked files whose content a browser runs (pages and documents that can hold scripts), sent as plain text without trust
 */
export const ACTIVE_LINKED_FILE_EXTENSIONS: readonly string[] = ['html', 'htm', 'svg', 'xml', 'xhtml'];

/**
 * Gets the content type a linked file is served with in `serve`: by its extension, or plain text for a text file whose extension says nothing;
 * without trust, plain text for a file of an active type (see ACTIVE_LINKED_FILE_EXTENSIONS), so a browser shows its source instead of running it
 * @param file The linked file
 * @param trusted True if the host repository is trusted
 * @returns Its content type
 */
export function getLinkedFileContentType(file: LinkedFile, trusted = false): string {
  const extension = /\.([^./]+)$/.exec(file.path)?.[1].toLowerCase() ?? '';
  if (!trusted && ACTIVE_LINKED_FILE_EXTENSIONS.includes(extension)) return 'text/plain; charset=utf-8';
  const contentType = getContentType(file.path);
  return file.text && contentType === 'application/octet-stream' ? 'text/plain; charset=utf-8' : contentType;
}

/**
 * Creates the dev server's middleware serving the linked files from the host repository, read on every request, at the paths `build` copies them
 * to (`files/<path>`), with `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, and without trust, a file of an active type as plain
 * text (see getLinkedFileContentType()). It answers every request in the linked files' folder: a linked file, or a 404 for any other path, so
 * `serve` hands out nothing `build` doesn't publish; every other request goes on.
 * @param root Path of the host repository's root
 * @param getLinkedFiles Gets the linked files to serve; called on every request, so they can change while serving
 * @param isTrusted Tells if the host repository is trusted; not trusted if not given
 * @returns The middleware
 */
export function createLinkedFilesMiddleware(root: string, getLinkedFiles: () => readonly LinkedFile[], isTrusted: () => boolean = () => false): Middleware {
  return (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const path = _getRequestPath(request);
    if (path === undefined || !path.startsWith(`${LINKED_FILES_FOLDER}/`)) return next();
    const file = getLinkedFiles().find((candidate) => candidate.path === path.slice(LINKED_FILES_FOLDER.length + 1));
    if (!file) return _notFound(request, response);
    readFile(join(root, file.path)).then(
      (content) => _send(request, response, getLinkedFileContentType(file, isTrusted()), content),
      () => _notFound(request, response),
    );
  };
}

/**
 * Creates the Vite plugin of the linked files: in `serve`, its middleware hands them out from the host repository, ahead of Vite's own; in `build`,
 * it copies them into the build, each at `files/<path>`, so that the build's `emptyOutDir` and its marker cover them
 * @param root Path of the host repository's root
 * @param getLinkedFiles Gets the linked files to serve or copy
 * @param isTrusted Tells if the host repository is trusted, in `serve`; not trusted if not given
 * @returns The Vite plugin
 */
export function createLinkedFilesPlugin(root: string, getLinkedFiles: () => readonly LinkedFile[], isTrusted: () => boolean = () => false): Plugin {
  return {
    name: 'showroom-linked-files',
    configureServer(server) {
      server.middlewares.use(createLinkedFilesMiddleware(root, getLinkedFiles, isTrusted));
    },
    async generateBundle() {
      for (const file of getLinkedFiles()) {
        this.emitFile({ type: 'asset', fileName: `${LINKED_FILES_FOLDER}/${file.path}`, source: await readFile(join(root, file.path)) });
      }
    },
  };
}

// #endregion

// #region React aliases

/**
 * Gets the aliases resolving React, React DOM and the scheduler to `showroom`'s own copies, so a host repository's different React (e.g. one FluentUI is
 * hoisted next to) never mixes in, which would break hooks
 * @returns The aliases, matching each package and its subpaths (e.g. `react/jsx-runtime`, `react-dom/client`)
 */
export function getReactAliases(): Alias[] {
  const require = createRequire(import.meta.url);
  const reactDomPath = require.resolve('react-dom/package.json');
  const packages: [string, string][] = [
    ['react', require.resolve('react/package.json')],
    ['react-dom', reactDomPath],
    ['scheduler', createRequire(reactDomPath).resolve('scheduler/package.json')],
  ];
  return packages.map(([name, packageJson]) => ({ find: new RegExp(`^${name}(/.*)?$`), replacement: `${dirname(packageJson)}$1` }));
}

// #endregion

// #region Configuration

/**
 * Gets the folder of the showroom inside the package: `dist/app/`, holding its static `index.html` and its compiled code
 * @returns Path of the folder
 */
export function getAppDir(): string {
  return fileURLToPath(new URL('../app/', import.meta.url));
}

/**
 * Represents the options of the showroom's Vite configuration
 */
export interface ViteConfigurationOptions {
  /**
   * Folder of the showroom, Vite's root (see getAppDir())
   */
  appDir: string;
  /**
   * Vite's cache folder: a fresh folder per run, outside the package and the host repository
   */
  cacheDir: string;
  /**
   * Path of the host repository's root, which the linked files are read from
   */
  hostRoot: string;
  /**
   * Gets the shown host information to serve or build, its linked files included
   */
  getHost: () => ShownHostInformation;
  /**
   * Gets the showcase frames to serve or build, by showcase id; none if not given
   */
  getFrames?: () => ReadonlyMap<string, ShowcaseFrame>;
  /**
   * Gets the current issues the showroom shows (`serve`'s); none if not given
   */
  getIssues?: () => CheckIssue[];
  /**
   * Checks if a run is in progress, which the showroom shows (`serve`'s); never if not given
   */
  getRunning?: () => boolean;
  /**
   * Folder of the shared Mermaid bundle (see getMermaidDir()); the package's if not given
   */
  mermaidDir?: string;
  /**
   * Called once, with its warning, the first time a showcase frame uses the shared Mermaid bundle while its folder is missing; nothing if not given
   */
  onMermaidMissing?: (message: string) => void;
}

/**
 * Gets the Vite configuration of the showroom. It reads no Vite configuration file, no PostCSS configuration (`css.postcss`), no `.env` files
 * (`envDir`) and no public folder (`publicDir`), as Vite would otherwise look for them from its root up, which is inside the host repository when
 * `showroom` is installed in it; and it uses relative asset paths (`base: './'`), so the built application works on static hosting under any path.
 * @param options Options of the configuration
 * @returns Vite's inline configuration; `serve` and `build` add their own `server` and `build` options
 */
export function getViteConfiguration({
  appDir,
  cacheDir,
  hostRoot,
  getHost,
  getFrames = () => new Map(),
  getIssues,
  getRunning,
  mermaidDir = getMermaidDir(),
  onMermaidMissing,
}: ViteConfigurationOptions): InlineConfig {
  return {
    configFile: false,
    root: appDir,
    base: './',
    cacheDir,
    clearScreen: false,
    logLevel: 'warn',
    envDir: false,
    publicDir: false,
    css: { postcss: {} },
    plugins: [
      createHostPlugin(getHost, getIssues, getRunning),
      createShowcaseFramesPlugin(getFrames),
      createMermaidPlugin({ mermaidDir, getFrames, onMissing: onMermaidMissing }),
      createLinkedFilesPlugin(
        hostRoot,
        () => getHost().linkedFiles,
        () => getHost().trusted,
      ),
    ],
    resolve: { alias: getReactAliases() },
  };
}

// #endregion
