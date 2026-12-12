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
    // The syntax of what a source view writes after "#" (D963, D964, D974, D1000), each selector optionally removing its lines with "!" (D1027,
    // D1040)

    it('Parses line ranges, regions and their mix, in their order', () => {
      expect(parseSelectors('L14')).toEqual({ selectors: [{ kind: 'lines', from: 14, to: 14, remove: false }] });
      expect(parseSelectors('L14-L16+L20-L24')).toEqual({
        selectors: [
          { kind: 'lines', from: 14, to: 16, remove: false },
          { kind: 'lines', from: 20, to: 24, remove: false },
        ],
      });
      expect(parseSelectors('setup+L40-L42+demo-the-setup')).toEqual({
        selectors: [
          { kind: 'region', name: 'setup', remove: false },
          { kind: 'lines', from: 40, to: 42, remove: false },
          { kind: 'region', name: 'demo-the-setup', remove: false },
        ],
      });
      expect(parseSelectors('l14')).toEqual({ selectors: [{ kind: 'region', name: 'l14', remove: false }] });
      expect(parseSelectors('été_1')).toEqual({ selectors: [{ kind: 'region', name: 'été_1', remove: false }] });
    });

    it('Parses a removal of each kind', () => {
      expect(parseSelectors('!dom+L3+!L5-L6+!L8')).toEqual({
        selectors: [
          { kind: 'region', name: 'dom', remove: true },
          { kind: 'lines', from: 3, to: 3, remove: false },
          { kind: 'lines', from: 5, to: 6, remove: true },
          { kind: 'lines', from: 8, to: 8, remove: true },
        ],
      });
    });

    it('Refuses a "!" alone or doubled, and a removed line range or name that would be refused without it', () => {
      expect(parseSelectors('!')).toEqual({ error: expect.stringContaining('Empty selector "!"') });
      expect(parseSelectors('L1+!')).toEqual({ error: expect.stringContaining('Empty selector "!"') });
      expect(parseSelectors('!!dom')).toEqual({ error: expect.stringContaining('Invalid region name "!!dom"') });
      expect(parseSelectors('!L0')).toEqual({ error: expect.stringContaining('line 0') });
      expect(parseSelectors('!L5-L3')).toEqual({ error: 'Line range "!L5-L3" is reversed' });
      expect(parseSelectors('!L1-14')).toEqual({ error: expect.stringContaining('Invalid line range "!L1-14"') });
      expect(parseSelectors('!Dom')).toEqual({ error: expect.stringContaining('Invalid region name "!Dom"') });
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
    // The lines an excerpt picks (D979): its selectors applied left to right, adding or removing lines (D1027, D1034), each step changing something
    // (D1030), returned as runs in the file's order (D1038), from a file that balances where a region is named, removed or added (D992, D1041)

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

    it('Mixes regions and line ranges', () => {
      expect(resolveExcerpt(_FILE, 'L1+setup+L6-L7')).toEqual({
        lines: [
          { from: 1, to: 1 },
          { from: 3, to: 4 },
          { from: 6, to: 7 },
        ],
      });
    });

    it("Gives runs of consecutive lines, in the file's order, whatever the selectors' order", () => {
      // D1038: adjacent selectors make one run
      expect(resolveExcerpt(_FILE, 'L1-L3+L4-L5')).toEqual({ lines: [{ from: 1, to: 5 }] });
      expect(resolveExcerpt(_FILE, 'L1+L2')).toEqual({ lines: [{ from: 1, to: 2 }] });
      expect(resolveExcerpt(_FILE, 'demo-the-call+setup')).toEqual({
        lines: [
          { from: 3, to: 4 },
          { from: 8, to: 8 },
        ],
      });
      expect(resolveExcerpt(_FILE, 'L8+L1')).toEqual({
        lines: [
          { from: 1, to: 1 },
          { from: 8, to: 8 },
        ],
      });
      // Overlapping selectors, each adding something
      expect(resolveExcerpt(_FILE, 'L3+setup+L4-L6')).toEqual({ lines: [{ from: 3, to: 6 }] });
    });

    it('Starts from the whole file when the first selector removes lines', () => {
      expect(resolveExcerpt(_FILE, '!L1')).toEqual({ lines: [{ from: 2, to: 10 }] });
      expect(resolveExcerpt(_FILE, '!L1+!L10')).toEqual({ lines: [{ from: 2, to: 9 }] });
    });

    it("Removes a region with its start and end lines, and other regions' lines as they are", () => {
      // D1028, D1031
      expect(resolveExcerpt(_FILE, '!setup')).toEqual({
        lines: [
          { from: 1, to: 1 },
          { from: 6, to: 10 },
        ],
      });
      // An empty region removed is no error: its start and end lines go
      expect(resolveExcerpt('a\n// #region e\n// #endregion\nb', '!e')).toEqual({
        lines: [
          { from: 1, to: 1 },
          { from: 4, to: 4 },
        ],
      });
    });

    it('Removes lines from what earlier steps added, and adds back what they removed', () => {
      expect(resolveExcerpt(_FILE, 'setup+!L4')).toEqual({ lines: [{ from: 3, to: 3 }] });
      expect(resolveExcerpt(_FILE, 'L1-L10+!setup+L4')).toEqual({
        lines: [
          { from: 1, to: 1 },
          { from: 4, to: 4 },
          { from: 6, to: 10 },
        ],
      });
      expect(resolveExcerpt(_FILE, '!demo-the-call+L8')).toEqual({
        lines: [
          { from: 1, to: 6 },
          { from: 8, to: 8 },
          { from: 10, to: 10 },
        ],
      });
    });

    it('Refuses a step that changes nothing, and a selection left empty', () => {
      expect(resolveExcerpt(_FILE, 'L1-L5+!L10')).toEqual({ error: '"!L10" removes no line the excerpt shows' });
      expect(resolveExcerpt(_FILE, 'L1-L3+L3')).toEqual({ error: '"L3" adds no line the excerpt doesn\'t show already' });
      // A region holding a line range added before it, which adds the region's other line
      expect(resolveExcerpt(_FILE, 'L3+setup')).toEqual({ lines: [{ from: 3, to: 4 }] });
      expect(resolveExcerpt(_FILE, 'setup+L3')).toEqual({ error: '"L3" adds no line the excerpt doesn\'t show already' });
      expect(resolveExcerpt(_FILE, '!setup+!L3')).toEqual({ error: '"!L3" removes no line the excerpt shows' });
      expect(resolveExcerpt(_FILE, '!L1-L10')).toEqual({ error: 'the selectors leave no line to show' });
      expect(resolveExcerpt(_FILE, 'setup+!setup')).toEqual({ error: 'the selectors leave no line to show' });
    });

    it("Reports a selector's own error before a step that changes nothing", () => {
      // D1041: a line past the end, not a removal of nothing; an empty region, not an addition of nothing
      expect(resolveExcerpt(_FILE, 'L1-L5+!L11')).toEqual({ error: "line 11 is past the file's end (10 lines)" });
      expect(resolveExcerpt('// #region a\n// #endregion\nx', 'L1-L3+a')).toEqual({ error: 'the region "a" at line 1 is empty' });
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

    it('Requires a file a region is named in to balance, whichever region is named', () => {
      // D992: a stray start before, a stray end after, and a Markdown heading read as a start are reported, rather than shifting the excerpt
      expect(resolveExcerpt(`// #region stray\n${_FILE}`, 'setup')).toEqual({ error: expect.stringContaining('started at line 1 has no end') });
      expect(resolveExcerpt(`${_FILE}\n// end region of interest`, 'setup')).toEqual({ error: expect.stringContaining('end at line 11 has no start') });
      expect(resolveExcerpt(`# Region overview\n${_FILE}`, 'setup')).toEqual({ error: expect.stringContaining('started at line 1') });
      // A removed region too (D1041)
      expect(resolveExcerpt(`// #region stray\n${_FILE}`, '!setup')).toEqual({ error: expect.stringContaining('started at line 1 has no end') });
      // Line ranges alone never need it to
      expect(resolveExcerpt(`# Region overview\n${_FILE}`, 'L2')).toEqual({ lines: [{ from: 2, to: 2 }] });
    });

    it('Counts lines as splitLines() does, a byte order mark and carriage returns included', () => {
      expect(resolveExcerpt('\uFEFF// #region a\r\nx\r\n// #endregion\r\n', 'a+L2')).toEqual({ error: '"L2" adds no line the excerpt doesn\'t show already' });
      expect(resolveExcerpt('\uFEFF// #region a\r\nx\r\n// #endregion\r\n', '!L3')).toEqual({ lines: [{ from: 1, to: 2 }] });
      expect(resolveExcerpt('\uFEFF// #region a\r\nx\r\n// #endregion\r\n', 'a')).toEqual({ lines: [{ from: 2, to: 2 }] });
    });

    it('Refuses selectors that fail to parse', () => {
      expect(resolveExcerpt(_FILE, 'L0')).toEqual({ error: expect.stringContaining('line 0') });
    });
  });
});
