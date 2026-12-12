/**
 * Tests of highlighted code
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FluentProvider, SSRProvider, webLightTheme } from '@fluentui/react-components';
import type { ReactNode } from 'react';
import {
  COLOURED_TOKEN_CLASSES,
  CodeBlock,
  HighlightedCode,
  MAX_CODE_LINES,
  SegmentedCode,
  TOKEN_STYLES,
  UNCOLOURED_TOKEN_CLASSES,
  canCopy,
  copyText,
  countLines,
  getElisionMarker,
  getExcerptRows,
  getExcerptText,
  getFence,
  getLineMarkers,
  getRowDedents,
} from './index.js';

/**
 * Renders an element to HTML on the server
 * @param element The element
 * @returns The rendered HTML, without the empty comments React puts between adjacent text nodes
 */
function _renderElement(element: ReactNode): string {
  return renderToString(
    <SSRProvider>
      <FluentProvider theme={webLightTheme}>{element}</FluentProvider>
    </SSRProvider>,
  ).replaceAll('<!-- -->', '');
}

/**
 * Renders highlighted code to HTML on the server
 * @param content The code
 * @param language Its language
 * @returns The rendered HTML, without the empty comments React puts between adjacent text nodes
 */
function _render(content: string, language: string): string {
  return _renderElement(<HighlightedCode content={content} language={language} />);
}

describe('app/code', () => {
  // Tests the fence built around a text and the line count on hand-written texts, the copy function with a stubbed `navigator`, and the code block
  // and the highlighted code block by rendering them to HTML with `react-dom/server` (where effects never run, so the copy button is always
  // rendered). The token colours' coverage is tested through Markdown's code blocks (src/app/markdown/).

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('Colours the token classes as selectors inside an element', () => {
    expect(COLOURED_TOKEN_CLASSES).toContain('hljs-keyword');
    expect(UNCOLOURED_TOKEN_CLASSES).toContain('hljs-punctuation');
    expect(Object.keys(TOKEN_STYLES)).toContain('& .hljs-keyword');
    expect(Object.keys(TOKEN_STYLES)).toContain('& .hljs-title.class_');
  });

  describe('getFence', () => {
    // The fenced code block a text renders through, and its number of lines.

    it('Fences a text with its language, dropping one line break that ends it', () => {
      expect(getFence('const a = 1;\nconst b = 2;\n', 'ts')).toEqual({ markdown: '```ts\nconst a = 1;\nconst b = 2;\n```\n', lines: 2 });
      expect(getFence('a\r\nb\r\n\r\n', 'txt')).toEqual({ markdown: '```txt\na\r\nb\r\n\n```\n', lines: 3 });
      expect(getFence('', 'md').lines).toBe(1);
    });

    it('Makes the fence longer than any run of backticks in the text', () => {
      expect(getFence('````md\n```\n````', 'md').markdown).toBe('`````md\n````md\n```\n````\n`````\n');
      expect(getFence('a `b` c', 'md').markdown).toBe('```md\na `b` c\n```\n');
    });

    it('Leaves out a language holding a backtick or a space', () => {
      expect(getFence('a', 'my file').markdown).toBe('```\na\n```\n');
      expect(getFence('a', 'x`y').markdown).toBe('```\na\n```\n');
    });
  });

  describe('countLines', () => {
    // The lines of a code block's text, as its gutter numbers them.

    it('Counts lines, dropping one line break that ends the text', () => {
      expect(countLines('a')).toBe(1);
      expect(countLines('')).toBe(1);
      expect(countLines('a\nb\n')).toBe(2);
      expect(countLines('a\r\nb\r\n\r\n')).toBe(3);
      expect(countLines('a\rb')).toBe(2);
    });
  });

  describe('copyText', () => {
    // Copying through `navigator.clipboard`, stubbed; it only exists in secure contexts (see AGENTS.md › The copy button needs a secure context).

    it('Writes the text to the clipboard', async () => {
      const writeText = vi.fn(() => Promise.resolve());
      vi.stubGlobal('navigator', { clipboard: { writeText } });
      expect(canCopy()).toBe(true);
      expect(await copyText('const a = 1;')).toBe(true);
      expect(writeText).toHaveBeenCalledWith('const a = 1;');
    });

    it('Fails when the clipboard refuses the text', async () => {
      vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('Denied')) } });
      expect(await copyText('a')).toBe(false);
    });

    it('Fails without a clipboard, outside secure contexts', async () => {
      vi.stubGlobal('navigator', {});
      expect(canCopy()).toBe(false);
      expect(await copyText('a')).toBe(false);
    });
  });

  describe('CodeBlock', () => {
    // The code block around highlighted code, rendered on the server.

    it('Numbers the lines in a gutter that is hidden from screen readers and not selected', () => {
      const html = _renderElement(
        <CodeBlock text={'a\nb\nc\n'}>
          <pre>
            <code>{'a\nb\nc'}</code>
          </pre>
        </CodeBlock>,
      );
      expect(html).toMatch(/<div [^>]*aria-hidden="true"[^>]*><div>1<\/div><div>2<\/div><div>3<\/div><\/div>/);
      expect(html).toContain('<code>a\nb\nc</code>');
    });

    it("Marks issue lines: the line's number in the issue's colour, and a band across it with its messages, an error's over a warning's", () => {
      const markers = getLineMarkers(
        [
          { severity: 'warning', message: 'Slow', path: 'a.ts', line: 2 },
          { severity: 'error', message: 'Broke', path: 'a.ts', line: 2 },
          { severity: 'warning', message: 'Odd', path: 'a.ts', line: 3 },
          // Beyond the code's lines: no band
          { severity: 'error', message: 'Far', path: 'a.ts', line: 9 },
        ],
        'a.ts',
      );
      const html = _renderElement(
        <CodeBlock text={'a\nb\nc'} markers={markers}>
          <pre>
            <code>{'a\nb\nc'}</code>
          </pre>
        </CodeBlock>,
      );
      expect(html).toMatch(/<div>1<\/div><div class="[^"]+" data-line-marker="error">2<\/div><div class="[^"]+" data-line-marker="warning">3<\/div>/);
      expect(html).toMatch(/<div class="[^"]+" style="top:[^"]+" title="Slow\nBroke" data-line-band="2"><\/div>/);
      expect(html).toContain('title="Odd" data-line-band="3"');
      expect(html).not.toContain('data-line-band="9"');
    });

    it('Has a copy button', () => {
      const html = _renderElement(
        <CodeBlock text="a">
          <pre>
            <code>a</code>
          </pre>
        </CodeBlock>,
      );
      expect(html).toMatch(/<button [^>]*aria-label="Copy code"/);
    });

    it('Leaves out its copy button when asked', () => {
      const html = _renderElement(
        <CodeBlock text="a" copy={false}>
          <pre>
            <code>a</code>
          </pre>
        </CodeBlock>,
      );
      expect(html).not.toContain('Copy code');
    });

    it('Moves its copy button left of a vertical scrollbar where it scrolls vertically', () => {
      const element = (fill: boolean, view: boolean) => (
        <CodeBlock text="a" fill={fill} view={view}>
          <pre>
            <code>a</code>
          </pre>
        </CodeBlock>
      );
      // Griffel's classes are atomic, and merging replaces the `right` one, so only the class names tell them apart
      const classes = (html: string) => html.match(/<button [^>]*class="([^"]+)"/)![1];
      const plain = classes(_renderElement(element(false, false)));
      expect(classes(_renderElement(element(true, false)))).not.toBe(plain);
      expect(classes(_renderElement(element(false, true)))).not.toBe(plain);
      expect(classes(_renderElement(element(true, false)))).toBe(classes(_renderElement(element(false, true))));
    });

    it('Takes extra classes when it fills its parent, keeping its copy button outside the scroll', () => {
      const element = (fill: boolean) => (
        <CodeBlock text="a" fill={fill}>
          <pre>
            <code>a</code>
          </pre>
        </CodeBlock>
      );
      const classes = (html: string) => [...html.matchAll(/<div class="([^"]+)"/g)].slice(0, 2).map((match) => match[1].split(' ').length);
      const [block, scroll] = classes(_renderElement(element(true)));
      const [plainBlock, plainScroll] = classes(_renderElement(element(false)));
      expect(block).toBeGreaterThan(plainBlock!);
      expect(scroll).toBeGreaterThan(plainScroll!);
      // The copy button is the block's last child, after the scroll's closing tag
      expect(_renderElement(element(true))).toMatch(/<\/code><\/pre><\/div><\/div><button /);
    });
  });

  describe('getLineMarkers', () => {
    // The markers of a file's lines, from hand-written issues.

    it("Marks the lines of the file's issues with a line, offset by the lines shown before the file", () => {
      const issues = [
        { severity: 'error' as const, message: 'Broke', path: 'a.ts', line: 1 },
        { severity: 'warning' as const, message: 'Elsewhere', path: 'b.ts', line: 1 },
        { severity: 'warning' as const, message: 'No line', path: 'a.ts' },
      ];
      expect([...getLineMarkers(issues, 'a.ts')]).toEqual([[1, { severity: 'error', messages: ['Broke'] }]]);
      expect([...getLineMarkers(issues, 'a.ts', 1)]).toEqual([[2, { severity: 'error', messages: ['Broke'] }]]);
      expect(getLineMarkers(issues, 'c.ts').size).toBe(0);
    });

    it("Keeps an error's severity over a warning's on one line, with every message in order", () => {
      const markers = getLineMarkers(
        [
          { severity: 'error', message: 'First', path: 'a.ts', line: 4 },
          { severity: 'warning', message: 'Second', path: 'a.ts', line: 4 },
        ],
        'a.ts',
      );
      expect(markers.get(4)).toEqual({ severity: 'error', messages: ['First', 'Second'] });
    });
  });

  describe('SegmentedCode', () => {
    // Segments highlighted in languages of their own, as one code block.

    it('Highlights each segment in its language, in one code block numbered across them', () => {
      const html = _renderElement(
        <SegmentedCode
          segments={[
            { text: '```ts showcase=ts', language: 'md' },
            { text: 'const a = 1;\nconst b = 2;', language: 'ts' },
            { text: '```', language: 'md' },
          ]}
        />,
      );
      // One pre holds every segment (the gutter is one element per line)
      expect(html.match(/<pre/g)).toHaveLength(1);
      expect(html).toMatch(/<div [^>]*aria-hidden="true"[^>]*><div>1<\/div><div>2<\/div><div>3<\/div><div>4<\/div><\/div>/);
      expect(html).toMatch(
        /<code class="hljs language-md">.*\n(<\/span>)?<\/code><code class="hljs language-ts">.*\n(<\/span>)?<\/code><code class="hljs language-md">/s,
      );
      expect(html.match(/aria-label="Copy code"/g)).toHaveLength(1);
    });

    it('Takes other classes as a showcase view, with no margin and a capped height', () => {
      // Griffel's classes are atomic, one per property: the view's margin and corners replace the plain ones, and its height cap adds its own
      const classes = (view: boolean) =>
        [..._renderElement(<SegmentedCode segments={[{ text: 'a', language: 'md' }]} view={view} />).matchAll(/<div class="([^"]+)"/g)]
          // The block and its scroll, before the gutter's and the code's own
          .slice(-4, -2)
          .map((match) => match[1].split(' '));
      const [block, scroll] = classes(true);
      const [plainBlock, plainScroll] = classes(false);
      expect(block).not.toEqual(plainBlock);
      expect(scroll!.length).toBeGreaterThan(plainScroll!.length);
      expect(MAX_CODE_LINES).toBe(20);
    });
  });

  describe('HighlightedCode', () => {
    // The highlighted code block, rendered on the server.

    it('Highlights the code as Markdown does, with a line number per line', () => {
      const html = _render('const answer = 42;\n// Done\n', 'ts');
      expect(html).toContain('class="hljs language-ts"');
      expect(html).toContain('<span class="hljs-keyword">const</span>');
      expect(html).toMatch(/<div [^>]*aria-hidden="true"[^>]*><div>1<\/div><div>2<\/div><\/div>/);
      expect(html).toMatch(/<button [^>]*aria-label="Copy code"/);
    });

    it('Shows the whole text as code, fences and HTML included', () => {
      const html = _render('# Title\n\n```js\n<script>alert(1)</script>\n```\n', 'md');
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
      expect(html.match(/<code/g)).toHaveLength(1);
      expect(html).toMatch(/><div>1<\/div><div>2<\/div><div>3<\/div><div>4<\/div><div>5<\/div><\/div>/);
    });

    it("Shows an excerpt's lines alone, each with its real number, an elision row for each run left out", () => {
      // D967, D993: rows in the gutter and in the code alike, an empty code line for each elision row
      const content = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'].join('\n');
      const html = _renderElement(
        <HighlightedCode
          content={content}
          language="no-such-language"
          excerpt={[
            { from: 2, to: 3 },
            { from: 5, to: 5 },
          ]}
        />,
      );
      expect(html).toMatch(
        /aria-hidden="true"[^>]*><div class="[^"]+" data-elision-row="1-1">⋯<\/div><div>2<\/div><div>3<\/div><div class="[^"]+" data-elision-row="4-4">⋯<\/div><div>5<\/div><div class="[^"]+" data-elision-row="6-7">⋯<\/div><\/div>/,
      );
      expect(html).toContain('<code class="hljs language-no-such-language">\nb2\nc3\n\ne5\n\n</code>');
    });

    it('Keeps the colours of a part cut through a block comment and a template string', () => {
      const content = ['/*', ' * A comment', ' */', 'const a = `one', 'two ${b}', 'three`;'].join('\n');
      const html = _renderElement(
        <HighlightedCode
          content={content}
          language="ts"
          excerpt={[
            { from: 2, to: 2 },
            { from: 5, to: 5 },
          ]}
        />,
      );
      const code = html.match(/<code [^>]*>([\s\S]*?)<\/code>/)![1];
      expect(code).toBe('\n<span class="hljs-comment"> * A comment</span>\n\n<span class="hljs-string">two <span class="hljs-subst">${b}</span></span>\n\n');
    });

    it('Gets the rows of an excerpt: none before line 1 or after the end, none between adjacent parts, cut at the end', () => {
      expect(getExcerptRows(5, [{ from: 1, to: 5 }])).toEqual([1, 2, 3, 4, 5].map((line) => ({ kind: 'line', line })));
      expect(
        getExcerptRows(6, [
          { from: 1, to: 1 },
          { from: 2, to: 2 },
          { from: 5, to: 6 },
        ]),
      ).toEqual([
        { kind: 'line', line: 1 },
        { kind: 'line', line: 2 },
        { kind: 'elision', from: 3, to: 4 },
        { kind: 'line', line: 5 },
        { kind: 'line', line: 6 },
      ]);
      // The file changed since check resolved it: parts past its end are cut, or dropped
      expect(
        getExcerptRows(3, [
          { from: 2, to: 9 },
          { from: 7, to: 8 },
        ]),
      ).toEqual([
        { kind: 'elision', from: 1, to: 1 },
        { kind: 'line', line: 2 },
        { kind: 'line', line: 3 },
      ]);
    });

    it("Copies an excerpt's lines alone, one line feed between its parts", () => {
      const rows = getExcerptRows(4, [
        { from: 1, to: 1 },
        { from: 3, to: 4 },
      ]);
      expect(getExcerptText(['a', 'b', 'c', 'd'], rows)).toBe('a\nc\nd');
    });

    it('Marks an elision row with the issues on the lines it stands for, an error over a warning, each message with its line', () => {
      // D968, D986: no issue is hidden by an excerpt
      const markers = getLineMarkers(
        [
          { severity: 'warning', message: 'Slow', path: 'a.ts', line: 4 },
          { severity: 'error', message: 'Broke', path: 'a.ts', line: 3 },
          { severity: 'warning', message: 'Odd', path: 'a.ts', line: 1 },
        ],
        'a.ts',
      );
      expect(getElisionMarker(markers, 2, 4)).toEqual({ severity: 'error', messages: ['Line 3: Broke', 'Line 4: Slow'] });
      expect(getElisionMarker(markers, 5, 9)).toBeUndefined();
      const html = _renderElement(<HighlightedCode content={'a\nb\nc\nd\ne'} language="txt" markers={markers} excerpt={[{ from: 5, to: 5 }]} />);
      // The elision row is the first row: its band at the top, its number coloured
      expect(html).toMatch(/<div class="[^"]+" data-line-marker="error" data-elision-row="1-4">⋯<\/div><div>5<\/div>/);
      expect(html).toContain(
        'style="top:calc(var(--spacingHorizontalM) + 0 * var(--lineHeightBase300))" title="Line 1: Odd\nLine 3: Broke\nLine 4: Slow" data-line-band="1-4"',
      );
    });

    it('Dedents every shown line by the whitespace prefix they all share, across elision rows', () => {
      // D1032, D1035: one prefix for the whole view, 4 spaces here; a blank line is ignored, and loses what it has of the prefix
      const lines = ['    a', '      b', '  ', 'x', '    c', '        d'];
      const rows = getExcerptRows(lines.length, [
        { from: 1, to: 3 },
        { from: 5, to: 6 },
      ]);
      expect(getRowDedents(lines, rows)).toEqual([4, 4, 2, 0, 4, 4]);
      expect(getExcerptText(lines, rows, getRowDedents(lines, rows))).toBe('a\n  b\n\nc\n    d');
    });

    it('Keeps a run indented deeper than the others indented under them', () => {
      // A wrapper removed (D1032): the lines inside it keep their indentation under the lines around it
      const lines = ['  return (', '    <Theme>', '      <div />', '    </Theme>', '  );'];
      const rows = getExcerptRows(lines.length, [
        { from: 1, to: 1 },
        { from: 3, to: 3 },
        { from: 5, to: 5 },
      ]);
      expect(getExcerptText(lines, rows, getRowDedents(lines, rows))).toBe('return (\n    <div />\n);');
      // Runs indented with tabs and with spaces share nothing, so none is dedented
      const mixed = ['\t\ta', 'x', '    b'];
      expect(
        getRowDedents(
          mixed,
          getExcerptRows(mixed.length, [
            { from: 1, to: 1 },
            { from: 3, to: 3 },
          ]),
        ),
      ).toEqual([0, 0, 0]);
    });

    it('Matches tabs and spaces character by character, never assuming a tab width', () => {
      const all = (lines: string[]) => getRowDedents(lines, getExcerptRows(lines.length, [{ from: 1, to: lines.length }]));
      expect(all(['\ta', '    b'])).toEqual([0, 0]);
      expect(all(['\t  a', '\t b'])).toEqual([2, 2]);
      expect(all(['', '  '])).toEqual([0, 0]);
      expect(all(['a', '  b'])).toEqual([0, 0]);
    });

    it('Dedents a whole file, and cuts inside a token, keeping its colour', () => {
      const html = _renderElement(<HighlightedCode content={'  /* one\n     two */\n  const a = 1;\n'} language="ts" dedent />);
      const code = html.match(/<code [^>]*>([\s\S]*?)<\/code>/)![1];
      expect(code).toBe(
        '<span class="hljs-comment">/* one</span>\n<span class="hljs-comment">   two */</span>\n<span class="hljs-keyword">const</span> a = <span class="hljs-number">1</span>;\n',
      );
      expect(html).toMatch(/aria-hidden="true"[^>]*><div>1<\/div><div>2<\/div><div>3<\/div><\/div>/);
      // Without dedent, the same text stays as written
      expect(_renderElement(<HighlightedCode content={'  const a = 1;'} language="ts" />)).toContain('>  <span class="hljs-keyword">const');
    });

    it("Shows a language highlight.js doesn't know as plain text", () => {
      const html = _render('a = b\n', 'no-such-language');
      expect(html).toContain('a = b');
      expect(html).not.toContain('hljs-');
    });
  });
});
