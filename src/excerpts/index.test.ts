/**
 * Tests of source excerpts: splitting lines, parsing selectors, finding regions and resolving excerpts
 */

import { describe, it, expect } from 'vitest';
import { findRegions, parseSelectors, resolveExcerpt, splitLines } from './index.js';

describe('excerpts', () => {
  // Pure functions, tested on hand-written texts: the one way of splitting lines, the selectors' syntax, the language-free region matching rule
  // (every comment convention it reads, and the lines it must not), and resolving an excerpt to its lines or its error.

  describe('splitLines()', () => {
    // How the lines of a file are counted, by check's resolution and the showroom's rows alike (D994)

    it('Ends a line at each kind of line break', () => {
      expect(splitLines('a\nb\r\nc\rd')).toEqual(['a', 'b', 'c', 'd']);
    });

    it('Ends the last line at a final line break, rather than starting an empty one', () => {
      expect(splitLines('a\nb\n')).toEqual(['a', 'b']);
      expect(splitLines('a\nb\r\n')).toEqual(['a', 'b']);
      expect(splitLines('a\n\n')).toEqual(['a', '']);
    });

    it('Leaves a byte order mark out of the first line', () => {
      expect(splitLines('\uFEFFa\nb')).toEqual(['a', 'b']);
    });

    it('Splits an empty text into one empty line', () => {
      expect(splitLines('')).toEqual(['']);
    });
  });

  describe('parseSelectors()', () => {
    // The syntax of what a source view writes after "#" (D963, D964, D974, D1000)

    it('Parses line ranges, regions and their mix, in their order', () => {
      expect(parseSelectors('L14')).toEqual({ selectors: [{ kind: 'lines', from: 14, to: 14 }] });
      expect(parseSelectors('L14-L16+L20-L24')).toEqual({
        selectors: [
          { kind: 'lines', from: 14, to: 16 },
          { kind: 'lines', from: 20, to: 24 },
        ],
      });
      expect(parseSelectors('setup+L40-L42+demo-the-setup')).toEqual({
        selectors: [
          { kind: 'region', name: 'setup' },
          { kind: 'lines', from: 40, to: 42 },
          { kind: 'region', name: 'demo-the-setup' },
        ],
      });
      expect(parseSelectors('l14')).toEqual({ selectors: [{ kind: 'region', name: 'l14' }] });
      expect(parseSelectors('été_1')).toEqual({ selectors: [{ kind: 'region', name: 'été_1' }] });
    });

    it('Refuses line 0, a reversed range, an empty selector, and a name that is no slug', () => {
      expect(parseSelectors('L0')).toEqual({ error: expect.stringContaining('line 0') });
      expect(parseSelectors('L3-L0')).toEqual({ error: expect.stringContaining('line 0') });
      expect(parseSelectors('L16-L14')).toEqual({ error: expect.stringContaining('reversed') });
      expect(parseSelectors('L1+')).toEqual({ error: expect.stringContaining('Empty selector') });
      expect(parseSelectors('')).toEqual({ error: expect.stringContaining('Empty selector') });
      expect(parseSelectors('L1-14')).toEqual({ error: expect.stringContaining('Invalid line range') });
      expect(parseSelectors('L14a')).toEqual({ error: expect.stringContaining('Invalid line range') });
      expect(parseSelectors('Demo')).toEqual({ error: expect.stringContaining('Invalid region name') });
      expect(parseSelectors('a b')).toEqual({ error: expect.stringContaining('Invalid region name') });
      expect(parseSelectors('a.b')).toEqual({ error: expect.stringContaining('Invalid region name') });
    });
  });

  describe('findRegions()', () => {
    // The region matching rule, knowing no language (D966), and the names (D972)

    /**
     * Finds the regions of a text
     * @param text The text
     * @returns Its regions and unpaired lines
     */
    const find = (text: string) => findRegions(splitLines(text));

    it.each([
      ['TypeScript', '// #region demo\nx\n// #endregion'],
      ['TypeScript, unspaced', '//#region demo\nx\n//#endregion'],
      ['TypeScript, no "#"', '//region demo\nx\n//endregion'],
      ['C#', '#region demo\nx\n#endregion'],
      ['VB', '#Region "Demo"\nx\n#End Region'],
      ['C++', '#pragma region demo\nx\n#pragma endregion'],
      ['CSS', '/* #region demo */\nx\n/* #endregion */'],
      ['HTML', '<!-- #region demo -->\nx\n<!-- #endregion -->'],
      ['Python', '# region demo\nx\n# endregion'],
      ['Java', '// region demo\nx\n// endregion'],
      ['Delphi', "{$REGION 'demo'}\nx\n{$ENDREGION}"],
      ['batch', '::#region demo\nx\n::#endregion'],
      ['indented', '      //      #region demo\n  x\n      //   #endregion'],
    ])('Finds a region in the %s convention', (_name, text) => {
      expect(find(text)).toEqual({ regions: [{ name: 'demo', start: 1, end: 3 }], unpaired: [] });
    });

    it('Names a region by the slug of its text, its comment closer left out', () => {
      const names = (text: string) => find(text).regions.map(({ name }) => name);
      expect(names('// #region demo: the setup\n// #endregion')).toEqual(['demo-the-setup']);
      expect(names('#Region "Demo"\n#End Region')).toEqual(['demo']);
      expect(names('/* #region theme */\n/* #endregion */')).toEqual(['theme']);
      expect(names('<!-- #region The Page! -->\n<!-- #endregion -->')).toEqual(['the-page']);
      expect(names("{$REGION 'x y'}\n{$ENDREGION}")).toEqual(['x-y']);
      // No counter for repeats: a name never depends on the regions above it
      expect(names('// #region a\n// #endregion\n// #region a\n// #endregion')).toEqual(['a', 'a']);
    });

    it('Opens an unnamed region for a start with no text, or text that slugs to nothing', () => {
      expect(find('// #region\nx\n// #endregion\n/* #region */\n/* #endregion */\n// #region !!\n// #endregion').regions).toEqual([
        { start: 1, end: 3 },
        { start: 4, end: 5 },
        { start: 6, end: 7 },
      ]);
    });

    it('Nests regions, an end closing the innermost open one', () => {
      expect(find('// #region outer\n// #region inner\nx\n// #endregion\ny\n// #endregion').regions).toEqual([
        { name: 'outer', start: 1, end: 6 },
        { name: 'inner', start: 2, end: 4 },
      ]);
    });

    it('Reads no region in code or prose that only mentions the word', () => {
      const text = [
        'const region = 1;',
        'Region of the map',
        'x = "#region demo";',
        'let a = 1; // #region demo',
        '#regional',
        'regionDemo()',
        '// #regions',
        '// endregions',
      ].join('\n');
      expect(find(text)).toEqual({ regions: [], unpaired: [] });
    });

    it('Reports a start nothing ends, and an end no start opened', () => {
      // K33: an ordinary comment starting with the word, or a Markdown heading, reads as a start
      expect(find('# Region overview\ntext\n// #region a\n// #endregion').unpaired).toEqual([{ line: 1, kind: 'start' }]);
      expect(find('// #region a\n// #endregion\n// end region of interest').unpaired).toEqual([{ line: 3, kind: 'end' }]);
    });
  });

  describe('resolveExcerpt()', () => {
    // The lines an excerpt picks (D979), in the file's order and never overlapping (D965), from a file that balances where a region is named (D992)

    const _FILE = [
      'import { a } from "a";', // 1
      '// #region setup', // 2
      'const x = a();', // 3
      'const y = 2;', // 4
      '// #endregion', // 5
      '', // 6
      '// #region demo: the call', // 7
      'console.log(x, y);', // 8
      '// #endregion', // 9
      'export {};', // 10
    ].join('\n');

    it('Resolves line ranges as written', () => {
      expect(resolveExcerpt(_FILE, 'L1')).toEqual({ lines: [{ from: 1, to: 1 }] });
      expect(resolveExcerpt(_FILE, 'L1+L3-L4+L10')).toEqual({
        lines: [
          { from: 1, to: 1 },
          { from: 3, to: 4 },
          { from: 10, to: 10 },
        ],
      });
    });

    it('Resolves a region to the lines between its start and end lines', () => {
      expect(resolveExcerpt(_FILE, 'setup')).toEqual({ lines: [{ from: 3, to: 4 }] });
      expect(resolveExcerpt(_FILE, 'setup+demo-the-call')).toEqual({
        lines: [
          { from: 3, to: 4 },
          { from: 8, to: 8 },
        ],
      });
    });

    it('Mixes regions and line ranges, adjacent parts allowed', () => {
      expect(resolveExcerpt(_FILE, 'L1+setup+L6-L7')).toEqual({
        lines: [
          { from: 1, to: 1 },
          { from: 3, to: 4 },
          { from: 6, to: 7 },
        ],
      });
    });

    it('Refuses a line past the end, a missing region, a shared name and an empty region', () => {
      expect(resolveExcerpt(_FILE, 'L9-L11')).toEqual({ error: "line 11 is past the file's end (10 lines)" });
      expect(resolveExcerpt(`${_FILE}\n`, 'L11')).toEqual({ error: "line 11 is past the file's end (10 lines)" });
      expect(resolveExcerpt(_FILE, 'teardown')).toEqual({ error: 'no region is named "teardown"' });
      expect(resolveExcerpt('// #region a\n1\n// #endregion\n#region A\n2\n#endregion', 'a')).toEqual({
        error: '2 regions are named "a", at lines 1, 4',
      });
      expect(resolveExcerpt('// #region a\n// #endregion', 'a')).toEqual({ error: 'the region "a" at line 1 is empty' });
    });

    it('Refuses parts out of order, and overlapping ones', () => {
      expect(resolveExcerpt(_FILE, 'demo-the-call+setup')).toEqual({ error: expect.stringContaining('comes before "demo-the-call"') });
      expect(resolveExcerpt(_FILE, 'L8+L1')).toEqual({ error: expect.stringContaining('"L1" comes before "L8"') });
      expect(resolveExcerpt(_FILE, 'L1-L3+L3')).toEqual({ error: '"L3" overlaps "L1-L3"' });
      // A region holding a selected line range
      expect(resolveExcerpt(_FILE, 'L3+setup')).toEqual({ error: '"setup" overlaps "L3"' });
    });

    it('Requires a file a region is named in to balance, whichever region is named', () => {
      // D992: a stray start before, a stray end after, and a Markdown heading read as a start are reported, rather than shifting the excerpt
      expect(resolveExcerpt(`// #region stray\n${_FILE}`, 'setup')).toEqual({ error: expect.stringContaining('started at line 1 has no end') });
      expect(resolveExcerpt(`${_FILE}\n// end region of interest`, 'setup')).toEqual({ error: expect.stringContaining('end at line 11 has no start') });
      expect(resolveExcerpt(`# Region overview\n${_FILE}`, 'setup')).toEqual({ error: expect.stringContaining('started at line 1') });
      // Line ranges alone never need it to
      expect(resolveExcerpt(`# Region overview\n${_FILE}`, 'L2')).toEqual({ lines: [{ from: 2, to: 2 }] });
    });

    it('Counts lines as splitLines() does, a byte order mark and carriage returns included', () => {
      expect(resolveExcerpt('\uFEFF// #region a\r\nx\r\n// #endregion\r\n', 'a+L2')).toEqual({ error: '"L2" overlaps "a"' });
      expect(resolveExcerpt('\uFEFF// #region a\r\nx\r\n// #endregion\r\n', 'a')).toEqual({ lines: [{ from: 2, to: 2 }] });
    });

    it('Refuses selectors that fail to parse', () => {
      expect(resolveExcerpt(_FILE, 'L0')).toEqual({ error: expect.stringContaining('line 0') });
    });
  });
});
