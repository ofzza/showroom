/**
 * Highlighted code, shared by rendered Markdown and the showcase sidebar: highlight.js's token colours, as FluentUI tokens; the code block every
 * piece of code is shown in (line numbers in a gutter, issue markers on lines, a copy button); and a highlighted code block of a text, rendered through the same
 * `react-markdown` and `rehype-highlight` as Markdown's code blocks
 */

import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import ReactMarkdown, { type Options } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import { Button, makeStyles, mergeClasses, tokens, type GriffelStyle } from '@fluentui/react-components';
import { Checkmark16Regular, Copy16Regular, ErrorCircle16Regular } from '@fluentui/react-icons';
import { splitLines } from '../../excerpts/index.js';

// #region Token colours

/**
 * Colours of highlight.js's token classes, as FluentUI tokens, so code blocks follow the theme. Every class highlight.js emits is coloured, except
 * those listed in UNCOLOURED_TOKEN_CLASSES
 */
const _TOKEN_STYLES: [string[], GriffelStyle][] = [
  [['hljs-comment', 'hljs-quote'], { color: tokens.colorNeutralForeground3, fontStyle: 'italic' }],
  // A code block or span inside Markdown (e.g. a fenced example in an `md` block), and a formula
  [['hljs-code', 'hljs-formula'], { color: tokens.colorNeutralForeground3 }],
  [
    ['hljs-keyword', 'hljs-selector-tag', 'hljs-literal', 'hljs-doctag', 'hljs-meta .hljs-keyword', 'hljs-template-tag', 'hljs-variable.language_'],
    { color: tokens.colorPaletteBerryForeground1 },
  ],
  [['hljs-string', 'hljs-regexp', 'hljs-addition', 'hljs-meta .hljs-string'], { color: tokens.colorPaletteGreenForeground1 }],
  [['hljs-number', 'hljs-symbol', 'hljs-bullet', 'hljs-link', 'hljs-char.escape_'], { color: tokens.colorPaletteDarkOrangeForeground1 }],
  [
    ['hljs-title', 'hljs-section', 'hljs-name', 'hljs-selector-id', 'hljs-selector-class', 'hljs-selector-pseudo'],
    { color: tokens.colorPaletteBlueForeground2 },
  ],
  [['hljs-type', 'hljs-built_in', 'hljs-title.class_', 'hljs-class .hljs-title'], { color: tokens.colorPaletteTealForeground2 }],
  [
    ['hljs-attr', 'hljs-attribute', 'hljs-variable', 'hljs-template-variable', 'hljs-property', 'hljs-params', 'hljs-operator', 'hljs-selector-attr'],
    { color: tokens.colorPaletteRedForeground1 },
  ],
  [['hljs-meta'], { color: tokens.colorNeutralForeground2 }],
  [['hljs-deletion'], { color: tokens.colorPaletteRedForeground1 }],
  [['hljs-emphasis'], { fontStyle: 'italic' }],
  [['hljs-strong'], { fontWeight: tokens.fontWeightSemibold }],
];

/**
 * highlight.js's token classes that deliberately keep the code block's own colour: punctuation, a substitution's content (e.g. `${...}` in a
 * template string, whose parts are coloured themselves), and the containers of other tokens (an HTML tag, a function's signature)
 */
export const UNCOLOURED_TOKEN_CLASSES = ['hljs-punctuation', 'hljs-subst', 'hljs-tag', 'hljs-function', 'hljs-class'];

/**
 * Names of highlight.js's token classes the showroom colours (each style's first class, e.g. `hljs-title` for `hljs-title.class_`)
 */
export const COLOURED_TOKEN_CLASSES = [...new Set(_TOKEN_STYLES.flatMap(([classes]) => classes.map((name) => name.split(/[ .]/)[0]!)))];

/**
 * Styles colouring highlight.js's tokens inside an element, to spread into a `makeStyles` class
 */
export const TOKEN_STYLES: Record<string, GriffelStyle> = Object.fromEntries(
  _TOKEN_STYLES.flatMap(([classes, style]) => classes.map((name) => [`& .${name}`, style])),
);

// #endregion

// #region Code block

/**
 * Most lines a showcase view's code block shows before scrolling, as the code pane's code (unless the viewport is shorter)
 */
export const MAX_CODE_LINES = 20;

/**
 * Room for a scrollbar: a horizontal one below the code, added to a height counted in lines, so long lines don't scroll the code vertically too;
 * and a vertical one beside the copy button of a code block that scrolls vertically, so the button never covers it
 */
const _SCROLLBAR_ROOM = '16px';

/**
 * Gets the height of a number of code lines, as the code block shows them: its line height, its code's padding above and below, and room for a
 * horizontal scrollbar
 * @param lines The number of lines (a number, or a CSS expression)
 * @returns The CSS height
 */
export function getCodeHeight(lines: number | string): string {
  return `calc(${lines} * ${tokens.lineHeightBase300} + 2 * ${tokens.spacingHorizontalM} + ${_SCROLLBAR_ROOM})`;
}

/**
 * Styles of a code block
 */
const _useStyles = makeStyles({
  block: {
    position: 'relative',
    margin: `${tokens.spacingVerticalM} 0`,
    backgroundColor: tokens.colorNeutralBackground3,
    borderRadius: tokens.borderRadiusMedium,
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    '& pre': { margin: '0', padding: tokens.spacingHorizontalM, lineHeight: 'inherit', fontFamily: 'inherit' },
    '& code': { fontFamily: 'inherit', fontSize: 'inherit' },
    ...TOKEN_STYLES,
  },
  scroll: { display: 'flex', overflowX: 'auto' },
  // Below the bands, so the copy button and the gutter stay above them
  // Filling its parent, a flex column (the code pane's code), and scrolling both ways inside it, its copy button staying in place
  fillBlock: { margin: '0', flex: '1 1 auto', minHeight: '0', display: 'flex', flexDirection: 'column' },
  fillScroll: { flex: '1 1 auto', minHeight: '0', overflow: 'auto', alignItems: 'flex-start' },
  // Sticky, so line numbers stay in place while long lines scroll sideways; one element per line, so a marked line's number takes its colour
  gutter: {
    position: 'sticky',
    left: '0',
    zIndex: 1,
    flexShrink: 0,
    padding: tokens.spacingHorizontalM,
    textAlign: 'right',
    whiteSpace: 'pre',
    color: tokens.colorNeutralForeground4,
    backgroundColor: tokens.colorNeutralBackground3,
    userSelect: 'none',
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  // An elision row: a dimmed ⋯ in the line number's place, its code line empty
  elision: { opacity: 0.6 },
  errorNumber: { color: tokens.colorPaletteRedForeground1, fontWeight: tokens.fontWeightSemibold },
  warningNumber: { color: tokens.colorPaletteMarigoldForeground1, fontWeight: tokens.fontWeightSemibold },
  // A faint band across a marked line, its messages as its tooltip; over the code, so its colour is translucent and the code shows through
  band: { position: 'absolute', left: '0', right: '0', height: tokens.lineHeightBase300 },
  errorBand: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteRedBackground3} 15%, transparent)` },
  warningBand: { backgroundColor: `color-mix(in srgb, ${tokens.colorPaletteYellowBackground3} 20%, transparent)` },
  // A showcase view: the block's border and corners, at most MAX_CODE_LINES lines or the viewport's height, scrolling both ways inside
  viewBlock: { margin: '0', borderRadius: '0' },
  viewScroll: { maxHeight: `min(${getCodeHeight(MAX_CODE_LINES)}, 100vh)`, overflow: 'auto', alignItems: 'flex-start' },
  code: { position: 'relative', flexGrow: 1, minWidth: 0 },
  copy: { position: 'absolute', top: tokens.spacingVerticalXS, right: tokens.spacingHorizontalXS, zIndex: 2 },
  // Left of a vertical scrollbar, where the code scrolls vertically (filling its parent, or a showcase view); always, as CSS can't tell whether one shows
  scrollCopy: { right: `calc(${tokens.spacingHorizontalXS} + ${_SCROLLBAR_ROOM})` },
});

/**
 * Counts the lines of a code block's text, as the code block shows them: one line break ending the text is dropped, as a code block shows none
 * @param text The code block's text
 * @returns Its number of lines, at least 1
 */
export function countLines(text: string): number {
  return splitLines(text).length;
}

/**
 * Represents a row of a code block showing an excerpt: one of the file's lines, by its number, or an elision row standing for a run of lines left
 * out
 */
export type ExcerptRow = { kind: 'line'; line: number } | { kind: 'elision'; from: number; to: number };

/**
 * Gets the rows of a code block showing an excerpt: each selected line, with its real number, and an elision row for each run of lines left out,
 * before the first part (unless it starts at line 1), between two parts that aren't adjacent, and after the last part (unless it ends at the
 * file's end); parts past the file's end (the file changed since `check` resolved them) are cut at it
 * @param lines The file's number of lines
 * @param excerpt The excerpt's parts, in order, each 1-based and inclusive
 * @returns The rows, in order
 */
export function getExcerptRows(lines: number, excerpt: readonly { from: number; to: number }[]): ExcerptRow[] {
  const rows: ExcerptRow[] = [];
  let next = 1;
  for (const { from, to } of excerpt) {
    const last = Math.min(to, lines);
    if (from > last || from < next) continue;
    if (from > next) rows.push({ kind: 'elision', from: next, to: from - 1 });
    for (let line = from; line <= last; line++) rows.push({ kind: 'line', line });
    next = last + 1;
  }
  if (next <= lines) rows.push({ kind: 'elision', from: next, to: lines });
  return rows;
}

/**
 * Represents a marker on a code block's line: the most serious of the issues at it, and their messages
 */
export interface LineMarker {
  /**
   * The most serious issue's severity: an error's marker over a warning's
   */
  severity: 'error' | 'warning';
  /**
   * The issues' messages, in order
   */
  messages: string[];
}

/**
 * Represents the markers of a code block's lines, by line, from 1
 */
export type LineMarkers = ReadonlyMap<number, LineMarker>;

/**
 * No markers
 */
export const NO_MARKERS: LineMarkers = new Map();

/**
 * Represents an issue a line marker is made of (see ShownIssue)
 */
export interface MarkedIssue {
  /**
   * Its severity
   */
  severity: 'error' | 'warning';
  /**
   * Its message
   */
  message: string;
  /**
   * POSIX-style path of its file
   */
  path: string;
  /**
   * Its line in the file, from 1, if it names one
   */
  line?: number;
}

/**
 * Gets the markers of the lines of a file's code block: one per line holding issues, an error's over a warning's, with every message at it
 * @param issues The issues
 * @param path POSIX-style path of the file shown
 * @param offset Number of lines shown before the file's first line (e.g. 1 for a fence's opening line); none by default
 * @returns The markers, by line of the code block
 */
export function getLineMarkers(issues: readonly MarkedIssue[], path: string, offset = 0): LineMarkers {
  const markers = new Map<number, LineMarker>();
  for (const issue of issues) {
    if (issue.path !== path || issue.line === undefined) continue;
    const line = issue.line + offset;
    const marker = markers.get(line);
    markers.set(line, {
      severity: marker?.severity === 'error' || issue.severity === 'error' ? 'error' : 'warning',
      messages: [...(marker?.messages ?? []), issue.message],
    });
  }
  return markers;
}

/**
 * Gets the text a code block showing an excerpt, or dedented, copies: its lines alone, as shown (dedented), one line feed between them, never its
 * elision rows
 * @param lines The file's lines (see splitLines())
 * @param rows The code block's rows (see getExcerptRows())
 * @param dedents How many leading characters each row loses (see getRowDedents()); none by default
 * @returns The text
 */
export function getExcerptText(lines: readonly string[], rows: readonly ExcerptRow[], dedents: readonly number[] = []): string {
  return rows.flatMap((row, index) => (row.kind === 'line' ? [lines[row.line - 1].slice(dedents[index] ?? 0)] : [])).join('\n');
}

/**
 * Gets the leading whitespace two texts share, character by character (so a tab and a space never match)
 * @param a A text
 * @param b Another text
 * @returns Their common prefix
 */
function _commonPrefix(a: string, b: string): string {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) length++;
  return a.slice(0, length);
}

/**
 * Gets how many leading characters each row of a code block loses when dedented (D1017): each run of lines between elision rows (a whole file being
 * one run) loses the longest whitespace prefix, compared character by character, that all its lines not blank or whitespace-only start with; a
 * blank or whitespace-only line loses as much of that prefix as it has; elision rows lose nothing
 * @param lines The file's lines (see splitLines())
 * @param rows The code block's rows (see getExcerptRows())
 * @returns The number of characters each row loses, by row
 */
export function getRowDedents(lines: readonly string[], rows: readonly ExcerptRow[]): number[] {
  const dedents = rows.map(() => 0);
  const indent = (row: ExcerptRow): string => (row.kind === 'line' ? /^\s*/.exec(lines[row.line - 1] ?? '')![0] : '');
  const blank = (row: ExcerptRow): boolean => row.kind === 'line' && !(lines[row.line - 1] ?? '').trim();
  for (let start = 0; start < rows.length;) {
    if (rows[start].kind !== 'line') {
      start++;
      continue;
    }
    let end = start;
    while (end < rows.length && rows[end].kind === 'line') end++;
    const run = rows.slice(start, end);
    const prefix = run
      .filter((row) => !blank(row))
      .reduce<string | undefined>((shared, row) => (shared === undefined ? indent(row) : _commonPrefix(shared, indent(row))), undefined);
    run.forEach((row, index) => (dedents[start + index] = prefix ? _commonPrefix(prefix, indent(row)).length : 0));
    start = end;
  }
  return dedents;
}

/**
 * Gets the marker of an elision row: the most serious of the issues on the lines it stands for, and their messages, each with its line
 * @param markers The markers of the file's lines
 * @param from The first line it stands for
 * @param to The last line it stands for
 * @returns The marker, or undefined if none of its lines holds an issue
 */
export function getElisionMarker(markers: LineMarkers, from: number, to: number): LineMarker | undefined {
  const covered = [...markers].filter(([line]) => line >= from && line <= to).sort(([a], [b]) => a - b);
  if (!covered.length) return undefined;
  return {
    severity: covered.some(([, marker]) => marker.severity === 'error') ? 'error' : 'warning',
    messages: covered.flatMap(([line, marker]) => marker.messages.map((message) => `Line ${line}: ${message}`)),
  };
}

/**
 * Represents the properties of a code block
 */
export interface CodeBlockProps {
  /**
   * The code's text, which the gutter numbers the lines of, and the copy button copies
   */
  text: string;
  /**
   * The highlighted code: a `pre` element holding a `code` element
   */
  children: ReactNode;
  /**
   * True to fill its parent, a flex column, with no margin, scrolling both ways inside it (the code pane's code); otherwise as high as its code,
   * scrolling sideways
   */
  fill?: boolean;
  /**
   * False to leave out its copy button (the code pane has one of its own, in its header); true by default
   */
  copy?: boolean;
  /**
   * True for a showcase view: no margin or rounded corners of its own, and at most MAX_CODE_LINES lines or the viewport's height high, scrolling
   * inside; otherwise as high as its code
   */
  view?: boolean;
  /**
   * The markers of its lines (see getLineMarkers()), by the file's line numbers; none by default
   */
  markers?: LineMarkers;
  /**
   * The excerpt it shows, if any: the parts of the file's lines, in order, each 1-based and inclusive, which its children hold alone, with an empty
   * line for each elision row (see getExcerptRows() and rehypeExcerpt()); the whole text otherwise
   */
  excerpt?: readonly { from: number; to: number }[];
  /**
   * True to dedent its lines, run by run (see getRowDedents()), which its children hold dedented already (see rehypeExcerpt()); false by default
   */
  dedent?: boolean;
}

/**
 * Renders a code block: line numbers in a gutter that can't be selected beside the highlighted code, a marked line's number in its issue's colour
 * and a faint band across it (its messages as its tooltip), and a copy button. Showing an excerpt, each of its lines keeps its real number, and
 * each run of lines left out is an elision row (a dimmed `⋯` in the gutter), marked by the issues on those lines; the copy button copies the
 * excerpt's lines alone.
 * @param props Properties of the component
 * @returns The code block
 */
export function CodeBlock({
  text,
  children,
  fill = false,
  copy = true,
  view = false,
  markers = NO_MARKERS,
  excerpt,
  dedent = false,
}: CodeBlockProps): ReactNode {
  const styles = _useStyles();
  const all = splitLines(text);
  const rows: ExcerptRow[] = excerpt ? getExcerptRows(all.length, excerpt) : all.map((_, index) => ({ kind: 'line', line: index + 1 }));
  const marked = rows.map((row) => (row.kind === 'line' ? markers.get(row.line) : getElisionMarker(markers, row.from, row.to)));
  const copied = excerpt || dedent ? getExcerptText(all, rows, dedent ? getRowDedents(all, rows) : []) : text;
  return (
    <div className={mergeClasses(styles.block, fill && styles.fillBlock, view && styles.viewBlock)}>
      <div className={mergeClasses(styles.scroll, fill && styles.fillScroll, view && styles.viewScroll)}>
        <div className={styles.gutter} aria-hidden="true">
          {rows.map((row, index) => {
            const marker = marked[index];
            return row.kind === 'line' ? (
              <div key={index} className={marker && styles[`${marker.severity}Number`]} data-line-marker={marker?.severity}>
                {row.line}
              </div>
            ) : (
              <div
                key={index}
                className={mergeClasses(styles.elision, marker && styles[`${marker.severity}Number`])}
                data-line-marker={marker?.severity}
                data-elision-row={`${row.from}-${row.to}`}
              >
                ⋯
              </div>
            );
          })}
        </div>
        <div className={styles.code}>
          {rows.map((row, index) => {
            const marker = marked[index];
            return marker ? (
              <div
                key={index}
                className={mergeClasses(styles.band, styles[`${marker.severity}Band`])}
                style={{ top: `calc(${tokens.spacingHorizontalM} + ${index} * ${tokens.lineHeightBase300})` }}
                title={marker.messages.join('\n')}
                data-line-band={row.kind === 'line' ? row.line : `${row.from}-${row.to}`}
              />
            ) : null;
          })}
          {children}
        </div>
      </div>
      {copy && <CopyButton text={copied} className={mergeClasses(styles.copy, (fill || view) && styles.scrollCopy)} />}
    </div>
  );
}

// #endregion

// #region Copy button

/**
 * How long the copy button shows what copying did, in milliseconds
 */
export const COPY_STATUS_DURATION = 2000;

/**
 * Checks if the clipboard can be written to: `navigator.clipboard` only exists in secure contexts (HTTPS, `localhost`)
 * @returns True if `navigator.clipboard` exists
 */
export function canCopy(): boolean {
  return typeof navigator !== 'undefined' && navigator.clipboard !== undefined;
}

/**
 * Copies a text to the clipboard; called from a click handler only, as browsers refuse it otherwise
 * @param text The text
 * @returns True if it was copied, false if the clipboard is missing or refused it
 */
export async function copyText(text: string): Promise<boolean> {
  if (!canCopy()) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_err) {
    return false;
  }
}

/**
 * Subscribes to changes of whether the clipboard exists, which never happen
 * @returns The function unsubscribing, which does nothing
 */
function _subscribeToNothing(): () => void {
  return () => undefined;
}

/**
 * Represents the properties of a copy button
 */
export interface CopyButtonProps {
  /**
   * The text it copies
   */
  text: string;
  /**
   * Its class name
   */
  className: string;
}

/**
 * Renders a code block's copy button, which shows what copying did for a moment; hidden in the browser where the clipboard is missing (outside
 * secure contexts), and always rendered on the server, which can't tell
 * @param props Properties of the component
 * @returns The copy button, or nothing where the clipboard is missing
 */
export function CopyButton({ text, className }: CopyButtonProps): ReactNode {
  // Whether the clipboard exists never changes while the page is open; the server-side rendering shows the button
  const available = useSyncExternalStore(_subscribeToNothing, canCopy, () => true);
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (status === 'idle') return;
    const timer = setTimeout(() => setStatus('idle'), COPY_STATUS_DURATION);
    return () => clearTimeout(timer);
  }, [status]);
  if (!available) return null;
  const icon = status === 'copied' ? <Checkmark16Regular /> : status === 'failed' ? <ErrorCircle16Regular /> : <Copy16Regular />;
  return (
    <Button
      className={className}
      appearance="subtle"
      size="small"
      icon={icon}
      aria-label={status === 'idle' ? 'Copy code' : undefined}
      title="Copy code"
      onClick={() => void copyText(text).then((copied) => setStatus(copied ? 'copied' : 'failed'))}
    >
      {status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : undefined}
    </Button>
  );
}

// #endregion

// #region Highlighted code

/**
 * Represents a fenced code block built around a text
 */
export interface Fence {
  /**
   * The Markdown of the fenced code block
   */
  markdown: string;
  /**
   * Number of lines of the text, as the code block shows it
   */
  lines: number;
}

/**
 * Builds a fenced code block around a text, so it renders as Markdown's code blocks do: a fence of backticks longer than any run of backticks in the
 * text (at least 3), with the language as its info string unless it holds a backtick or a space; one line break ending the text is dropped, as a
 * code block shows none
 * @param content The text
 * @param language The highlighting language, or an empty string for none
 * @returns The fenced code block, and its number of lines
 */
export function getFence(content: string, language: string): Fence {
  const text = content.replace(/(\r\n|\r|\n)$/, '');
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const info = /[`\s]/.test(language) ? '' : language;
  return { markdown: `${fence}${info}\n${text}\n${fence}\n`, lines: countLines(content) };
}

/**
 * Represents the few fields of a syntax tree's nodes (hast) that cutting an excerpt reads
 */
interface _HastNode {
  type: string;
  tagName?: string;
  value?: string;
  children?: _HastNode[];
}

/**
 * Splits highlighted nodes into lines, at the line breaks of their text: each element holding a line break is closed at it, and opened again on the
 * next line (as a copy, with that line's children), so every line's tokens keep their classes
 * @param nodes The nodes, in order
 * @returns The nodes of each line, in order
 */
function _splitIntoLines(nodes: readonly _HastNode[]): _HastNode[][] {
  const lines: _HastNode[][] = [[]];
  for (const node of nodes) {
    const parts =
      node.type === 'text'
        ? (node.value ?? '').split(/\r\n|\r|\n/).map((value) => (value ? [{ type: 'text', value }] : []))
        : node.type === 'element'
          ? _splitIntoLines(node.children ?? []).map((children) => (children.length ? [{ ...node, children }] : []))
          : [[node]];
    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);
      lines[lines.length - 1].push(...part);
    });
  }
  return lines;
}

/**
 * Finds the `code` element of a highlighted code block's tree
 * @param node A node of the tree
 * @returns The `code` element, or undefined if there is none
 */
function _findCode(node: _HastNode): _HastNode | undefined {
  if (node.type === 'element' && node.tagName === 'code') return node;
  for (const child of node.children ?? []) {
    const found = _findCode(child);
    if (found) return found;
  }
  return undefined;
}

/**
 * Removes a number of leading characters from a line's highlighted nodes, keeping the tokens around what is left: an emptied text node or element
 * is dropped
 * @param nodes The line's nodes, in order
 * @param count How many characters to remove
 * @returns The nodes left, and how many characters were left to remove past them
 */
function _cutStart(nodes: readonly _HastNode[], count: number): { nodes: _HastNode[]; left: number } {
  const kept: _HastNode[] = [];
  let left = count;
  for (const node of nodes) {
    if (!left) {
      kept.push(node);
    } else if (node.type === 'text') {
      const value = node.value ?? '';
      if (value.length > left) kept.push({ ...node, value: value.slice(left) });
      left = Math.max(0, left - value.length);
    } else if (node.type === 'element') {
      const cut = _cutStart(node.children ?? [], left);
      left = cut.left;
      if (cut.nodes.length) kept.push({ ...node, children: cut.nodes });
    } else {
      kept.push(node);
    }
  }
  return { nodes: kept, left };
}

/**
 * A rehype plugin, run after `rehype-highlight`, cutting a highlighted code block to its rows: the whole text is highlighted first, so a part
 * starting inside a comment or a template string keeps its colours, then its `code` element keeps only the rows' lines, each less the leading
 * characters it loses when dedented, with an empty line for each elision row
 * @param rows The code block's rows (see getExcerptRows())
 * @param dedents How many leading characters each row loses (see getRowDedents()); none by default
 * @returns The transformer
 */
export function rehypeExcerpt(rows: readonly ExcerptRow[], dedents: readonly number[] = []): (tree: unknown) => void {
  return (tree) => {
    const code = _findCode(tree as _HastNode);
    if (!code) return;
    const lines = _splitIntoLines(code.children ?? []);
    code.children = rows.flatMap((row, index) => [
      ...(index > 0 ? [{ type: 'text', value: '\n' }] : []),
      ...(row.kind === 'line' ? _cutStart(lines[row.line - 1] ?? [], dedents[index] ?? 0).nodes : []),
    ]);
    code.children.push({ type: 'text', value: '\n' });
  };
}

/**
 * Represents the properties of a highlighted code block
 */
export interface HighlightedCodeProps {
  /**
   * The code
   */
  content: string;
  /**
   * The highlighting language (e.g. `ts`); one highlight.js doesn't know is shown as plain text
   */
  language: string;
  /**
   * True to fill its parent (see CodeBlockProps' `fill`)
   */
  fill?: boolean;
  /**
   * False to leave out its copy button (see CodeBlockProps' `copy`)
   */
  copy?: boolean;
  /**
   * True for a showcase view (see CodeBlockProps' `view`)
   */
  view?: boolean;
  /**
   * The markers of its lines (see CodeBlockProps' `markers`)
   */
  markers?: LineMarkers;
  /**
   * The excerpt it shows (see CodeBlockProps' `excerpt`); the whole text by default
   */
  excerpt?: readonly { from: number; to: number }[];
  /**
   * True to dedent its lines (see CodeBlockProps' `dedent`); false by default
   */
  dedent?: boolean;
}

/**
 * Renders a text as a code block, highlighted as Markdown's code blocks are; an excerpt of it, or its lines dedented, cut after highlighting the
 * whole text
 * @param props Properties of the component
 * @returns The code block
 */
export function HighlightedCode({ content, language, fill, copy, view, markers, excerpt, dedent = false }: HighlightedCodeProps): ReactNode {
  const lines = splitLines(content);
  const rows: ExcerptRow[] = excerpt ? getExcerptRows(lines.length, excerpt) : lines.map((_, index) => ({ kind: 'line', line: index + 1 }));
  const dedents = dedent ? getRowDedents(lines, rows) : [];
  const plugins: Options['rehypePlugins'] = excerpt || dedents.some(Boolean) ? [rehypeHighlight, [rehypeExcerpt, rows, dedents]] : [rehypeHighlight];
  return (
    <CodeBlock text={content} fill={fill} copy={copy} view={view} markers={markers} excerpt={excerpt} dedent={dedent}>
      <ReactMarkdown rehypePlugins={plugins} skipHtml>
        {getFence(content, language).markdown}
      </ReactMarkdown>
    </CodeBlock>
  );
}

/**
 * Represents a segment of a code block highlighted in a language of its own
 */
export interface CodeSegment {
  /**
   * Its text: whole lines, with no line break ending it
   */
  text: string;
  /**
   * Its highlighting language
   */
  language: string;
}

/**
 * Renders highlighted segments, one after the other, as one code block: one line numbering, one copy button copying them all (e.g. a fence's lines
 * highlighted as Markdown around its inside highlighted as its language)
 * @param props Properties of the component: the segments, whether it is a showcase view (see CodeBlockProps' `view`), and its lines' markers
 * @returns The code block
 */
export function SegmentedCode({ segments, view, markers }: { segments: CodeSegment[]; view?: boolean; markers?: LineMarkers }): ReactNode {
  // Each segment is highlighted as a fence of its own, its `pre` dropped, so all their `code` elements share one `pre`; each code element's text
  // ends with a line break already, which separates it from the next
  const components = { pre: ({ children }: { children?: ReactNode }) => <>{children}</> };
  return (
    <CodeBlock text={segments.map(({ text }) => text).join('\n')} view={view} markers={markers}>
      <pre>
        {segments.map(({ text, language }, index) => (
          <Fragment key={index}>
            <ReactMarkdown rehypePlugins={[rehypeHighlight]} skipHtml components={components}>
              {getFence(text, language).markdown}
            </ReactMarkdown>
          </Fragment>
        ))}
      </pre>
    </CodeBlock>
  );
}

// #endregion
