/**
 * Source excerpts: the lines of a file a `source` view's selectors pick (line ranges, named regions), its lines split one way for `check` and the
 * showroom alike. Node-free, so both `check` and the showroom can use it; internal, never re-exported.
 */

import { slug } from 'github-slugger';

// #region Lines

/**
 * Splits a text into its lines, as a code block shows them: `\r\n`, `\r` and `\n` each end a line; a line break ending the text ends its last line
 * rather than starting an empty one; a byte order mark at its start is no part of its first line
 * @param text The text
 * @returns Its lines, at least one (an empty text is one empty line)
 */
export function splitLines(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/(\r\n|\r|\n)$/, '')
    .split(/\r\n|\r|\n/);
}

// #endregion

// #region Selectors

/**
 * Represents one selector of an excerpt: a range of lines (`L<n>` or `L<n>-L<m>`, 1-based and inclusive), or a named region; `remove` is true when
 * it is written with a leading `!`, removing its lines rather than adding them (D1027)
 */
export type ExcerptSelector = ({ kind: 'lines'; from: number; to: number } | { kind: 'region'; name: string }) & { remove: boolean };

/**
 * Parses an excerpt's selectors, as a `source` view writes them after its `#`: one or more of `L<n>`, `L<n>-L<m>` and a region's name, each
 * optionally after a `!` that makes it remove its lines, joined by `+`. A selector is a line range when it matches `L<n>` or `L<n>-L<m>` (`L0` and a
 * reversed range are errors); otherwise it is a region's name, valid when it isn't empty, doesn't start with `L` and a digit, and is its own slug
 * (lower case, letters, digits, `-` and `_`)
 * @param text The selectors, as written
 * @returns The selectors, in their order, or the error that prevents parsing them
 */
export function parseSelectors(text: string): { selectors: ExcerptSelector[] } | { error: string } {
  const selectors: ExcerptSelector[] = [];
  for (const written of text.split('+')) {
    if (!written) return { error: `Empty selector in "#${text}"` };
    const remove = written.startsWith('!');
    const selector = remove ? written.slice(1) : written;
    if (!selector) return { error: `Empty selector "!" in "#${text}": write "!" before a line range or a region's name` };
    const range = /^L(\d+)(?:-L(\d+))?$/.exec(selector);
    if (range) {
      const from = Number(range[1]);
      const to = range[2] === undefined ? from : Number(range[2]);
      if (from === 0 || to === 0) return { error: `Line range "${written}" names line 0; lines are numbered from 1` };
      if (to < from) return { error: `Line range "${written}" is reversed` };
      selectors.push({ kind: 'lines', from, to, remove });
      continue;
    }
    if (/^L\d/.test(selector)) return { error: `Invalid line range "${written}": use "L<n>" or "L<n>-L<m>"` };
    if (slug(selector) !== selector) {
      return {
        error: `Invalid region name "${written}": use its slug (lower case, letters, digits, "-" and "_"), or a line range "L<n>-L<m>", either optionally after "!"`,
      };
    }
    selectors.push({ kind: 'region', name: selector, remove });
  }
  return { selectors };
}

// #endregion

// #region Regions

/**
 * A run of comment punctuation that may open a region's start or end line, in any combination
 */
const _PUNCTUATION = String.raw`(?:\/\/|#|\/\*|<!--|\(\*|\{\$|::|--|'|;)+`;

/**
 * What may follow the word `region` (or `endregion`): whitespace, a comment's closer, or the line's end
 */
const _AFTER = String.raw`(?=\s|\*\/|-->|\*\)|\}|$)`;

/**
 * A region's start line: whitespace, comment punctuation, whitespace, `#` or `pragma` optionally, then `region`, its name after it; at least one of
 * the punctuation, `#` or `pragma` before `region`, so a prose line starting with "Region" never matches
 */
const _START = new RegExp(String.raw`^\s*(?:${_PUNCTUATION}\s*(?:(?:#|pragma)\s*)?|(?:#|pragma)\s*)region${_AFTER}(.*)$`, 'i');

/**
 * A region's end line: as a start line, with `endregion` or `end region` in place of `region`
 */
const _END = new RegExp(String.raw`^\s*(?:${_PUNCTUATION}\s*(?:(?:#|pragma)\s*)?|(?:#|pragma)\s*)end\s*region${_AFTER}`, 'i');

/**
 * Represents a region found in a file: the lines between its start line and its end line
 */
export interface Region {
  /**
   * Its name: the slug of its start line's text after `region`, or undefined for an unnamed region (no text, or text that slugs to nothing)
   */
  name?: string;
  /**
   * Its start line, from 1
   */
  start: number;
  /**
   * Its end line, from 1
   */
  end: number;
}

/**
 * Represents an unpaired region line: a start that nothing ends, or an end that no start opened
 */
export interface UnpairedRegionLine {
  /**
   * The line, from 1
   */
  line: number;
  /**
   * `start` for a start nothing ends, `end` for an end no start opened
   */
  kind: 'start' | 'end';
}

/**
 * Gets a region's name from the text after `region` on its start line: the comment's closer (`*\/`, `-->`, `*)`, `}`) and whitespace removed, then
 * slugged as `github-slugger` slugs a heading, without its counter
 * @param text The start line's text after `region`
 * @returns The name, or undefined if it slugs to nothing
 */
function _getRegionName(text: string): string | undefined {
  const name = slug(text.replace(/\s*(?:\*\/|-->|\*\)|\})\s*$/, '').trim());
  return name || undefined;
}

/**
 * Finds the regions of a file's lines, knowing no language: a line is a region's start when, after whitespace, comment punctuation (`//`, `#`, `/*`,
 * `<!--`, `(*`, `{$`, `::`, `--`, `'`, `;`), whitespace and optionally `#` or `pragma`, it reads `region` in any case, then whitespace or its end;
 * a region's end, the same with `endregion` or `end region`. Regions nest: an end closes the innermost open start.
 * @param lines The file's lines (see splitLines())
 * @returns The regions, in the order their starts come, and the unpaired lines, in the file's order
 */
export function findRegions(lines: readonly string[]): { regions: Region[]; unpaired: UnpairedRegionLine[] } {
  const regions: Region[] = [];
  const unpaired: UnpairedRegionLine[] = [];
  const open: { index: number; start: number }[] = [];
  lines.forEach((text, index) => {
    const line = index + 1;
    if (_END.test(text)) {
      const start = open.pop();
      if (start) regions[start.index].end = line;
      else unpaired.push({ line, kind: 'end' });
      return;
    }
    const start = _START.exec(text);
    if (!start) return;
    const name = _getRegionName(start[1]);
    open.push({ index: regions.length, start: line });
    regions.push({ ...(name ? { name } : {}), start: line, end: 0 });
  });
  unpaired.push(...open.map(({ start }) => ({ line: start, kind: 'start' as const })));
  unpaired.sort((a, b) => a.line - b.line);
  return { regions: regions.filter((region) => region.end), unpaired };
}

// #endregion

// #region Excerpts

/**
 * Represents a part of an excerpt: a run of lines, 1-based and inclusive
 */
export interface ExcerptLines {
  /**
   * Its first line, from 1
   */
  from: number;
  /**
   * Its last line, from 1
   */
  to: number;
}

/**
 * Resolves an excerpt of a file (D1027–D1030, D1034, D1041): its selectors are steps, applied left to right to a selection that starts empty when
 * the first adds lines, and as the whole file when it removes them; each adds its lines, or with `!` removes them (a line range as written, a region
 * the lines between its start and end lines, or, removed, those and its start and end lines too). A file a region is named in must balance: every
 * region start and end in it must pair up, wherever the named region is; line ranges alone never need it to. A step that changes nothing is an
 * error, and so is a selection left empty.
 * @param text The file's text
 * @param selectors The excerpt's selectors, as written after its `#`
 * @returns The excerpt's runs of consecutive selected lines, in the file's order, or the error that prevents resolving it
 */
export function resolveExcerpt(text: string, selectors: string): { lines: ExcerptLines[] } | { error: string } {
  const parsed = parseSelectors(selectors);
  if ('error' in parsed) return parsed;
  const lines = splitLines(text);
  const found = parsed.selectors.some((selector) => selector.kind === 'region') ? findRegions(lines) : undefined;
  if (found?.unpaired.length) {
    const { line, kind } = found.unpaired[0];
    return {
      error:
        kind === 'start'
          ? `the region started at line ${line} has no end, so its regions can't be told apart`
          : `the region end at line ${line} has no start, so its regions can't be told apart`,
    };
  }
  const steps: (ExcerptLines & { remove: boolean })[] = [];
  for (const selector of parsed.selectors) {
    if (selector.kind === 'lines') {
      if (selector.to > lines.length) {
        return { error: `line ${selector.to} is past the file's end (${lines.length} line${lines.length === 1 ? '' : 's'})` };
      }
      steps.push({ from: selector.from, to: selector.to, remove: selector.remove });
      continue;
    }
    const named = found!.regions.filter((region) => region.name === selector.name);
    if (!named.length) return { error: `no region is named "${selector.name}"` };
    if (named.length > 1) return { error: `${named.length} regions are named "${selector.name}", at lines ${named.map((region) => region.start).join(', ')}` };
    const [region] = named;
    if (selector.remove) {
      steps.push({ from: region.start, to: region.end, remove: true });
      continue;
    }
    if (region.end === region.start + 1) return { error: `the region "${selector.name}" at line ${region.start} is empty` };
    steps.push({ from: region.start + 1, to: region.end - 1, remove: false });
  }
  const written = selectors.split('+');
  const selected = lines.map(() => steps[0].remove);
  for (const [index, step] of steps.entries()) {
    let changed = false;
    for (let line = step.from; line <= step.to; line++) {
      if (selected[line - 1] !== step.remove) continue;
      selected[line - 1] = !step.remove;
      changed = true;
    }
    if (!changed) {
      return {
        error: step.remove ? `"${written[index]}" removes no line the excerpt shows` : `"${written[index]}" adds no line the excerpt doesn't show already`,
      };
    }
  }
  const runs: ExcerptLines[] = [];
  selected.forEach((shown, index) => {
    if (!shown) return;
    const last = runs.at(-1);
    if (last && last.to === index) last.to = index + 1;
    else runs.push({ from: index + 1, to: index + 1 });
  });
  if (!runs.length) return { error: 'the selectors leave no line to show' };
  return { lines: runs };
}

// #endregion
