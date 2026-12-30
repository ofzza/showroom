/**
 * Tests of reading and validating the configuration
 */

import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readConfiguration, validateConfiguration } from './index.js';

/**
 * Gets the path of a fixture host repository
 * @param name Name of the fixture
 * @returns Path of the fixture's root
 */
function _fixture(name: string): string {
  return fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url));
}

describe('configuration', () => {
  // Tests reading and validating `showroom.json`: validation directly on parsed values, and reading on the fixture host repositories in
  // `test/fixtures/`.

  describe('validateConfiguration()', () => {
    // Every rule the validation enforces, one at a time.

    it('Accepts a configuration with every key', () => {
      const value = {
        stack: 'dotnet',
        project: { path: 'src/App/App.csproj', sourceRoot: 'lib', ignore: ['a'], code: ['*.cs'], documentation: ['docs/*.md'] },
        outDir: 'out',
        customShowcaseAdapters: { mine: './adapters/mine.js' },
        showcaseViews: { ts: 'source', mine: ['markdown', 'demo'], html: 'none' },
        navigation: [{ path: '/' }],
        overlay: 'auto',
        workers: 2,
        cache: false,
        targets: { js: 'defaults', css: ['chrome >= 120', 'firefox >= 121'] },
        styling: {
          navigationWidth: '22rem',
          contentMaxWidth: 'none',
          contentMinWidth: '30rem',
          accentColor: '#0f6cbd',
          logo: 'logo.svg',
          favicon: 'icon.png',
          defaultTheme: 'dark',
        },
      };
      expect(validateConfiguration(value)).toEqual({ configuration: value, errors: [] });
    });

    it('Accepts a configuration with only a stack', () => {
      expect(validateConfiguration({ stack: 'typescript' })).toEqual({ configuration: { stack: 'typescript' }, errors: [] });
    });

    it('Rejects a value that is not an object', () => {
      for (const value of [null, [], 'typescript', 1]) {
        expect(validateConfiguration(value).errors).toEqual(['showroom.json must contain a JSON object']);
      }
    });

    it('Rejects unknown keys', () => {
      // Catches typos, such as `outdir` for `outDir`
      expect(validateConfiguration({ stack: 'typescript', outdir: 'site' }).errors).toEqual(['showroom.json: unknown key "outdir"']);
      // Removed keys are unknown too: include=markdown replaced exposeShowcaseMarkdownSyntax (D511, D608)
      expect(validateConfiguration({ stack: 'typescript', exposeShowcaseMarkdownSyntax: true }).errors).toEqual([
        'showroom.json: unknown key "exposeShowcaseMarkdownSyntax"',
      ]);
    });

    it('Rejects the keys that moved into project at the top level', () => {
      // Plain unknown keys, with no pointer to their new place (D878)
      expect(validateConfiguration({ stack: 'typescript', sourceRoot: '.', ignore: [], code: [], documentation: [] }).errors).toEqual([
        'showroom.json: unknown key "sourceRoot"',
        'showroom.json: unknown key "ignore"',
        'showroom.json: unknown key "code"',
        'showroom.json: unknown key "documentation"',
      ]);
    });

    it('Rejects values of the wrong type', () => {
      expect(validateConfiguration({ stack: '', outDir: [], project: { name: 'library' } }).errors).toEqual([
        'showroom.json: "stack" must be a non-empty string',
        'showroom.json: "outDir" must be a non-empty string',
      ]);
    });

    it('Rejects custom showcase adapters that are not an object of non-empty strings', () => {
      for (const customShowcaseAdapters of [[], 'x', null, { a: 1 }, { a: '' }]) {
        expect(validateConfiguration({ stack: 'typescript', customShowcaseAdapters }).errors).toEqual([
          'showroom.json: "customShowcaseAdapters" must be an object mapping showcase adapter names to paths (non-empty strings)',
        ]);
      }
    });

    it('Rejects default views that are not a view or an array of views', () => {
      for (const showcaseViews of [[], 'demo', null, { ts: 1 }, { ts: [1] }, { ts: null }]) {
        expect(validateConfiguration({ stack: 'typescript', showcaseViews }).errors).toEqual([
          'showroom.json: "showcaseViews" must be an object mapping showcase adapter names to a view or an array of views',
        ]);
      }
      // Each list is checked as a marker's view key is; whether each showcase adapter exists is check's to say
      expect(
        validateConfiguration({ stack: 'typescript', showcaseViews: { ts: [], html: 'Demo', react: ['demo', 'demo'], x: ['none', 'source'] } }).errors,
      ).toEqual([
        'showroom.json: "showcaseViews" of "ts": no views',
        'showroom.json: "showcaseViews" of "html": unknown view "Demo"; the views are: markdown, source, demo, console, none',
        'showroom.json: "showcaseViews" of "react": repeated view "demo"',
        'showroom.json: "showcaseViews" of "x": the view "none" can\'t be combined with other views',
      ]);
      // D969: per showcase adapter, not per file, so it names neither a file nor an excerpt
      expect(validateConfiguration({ stack: 'typescript', showcaseViews: { ts: 'source#setup', html: ['demo', 'source:lib.ts'] } }).errors).toEqual([
        'showroom.json: "showcaseViews" of "ts": "source#setup" names a file or an excerpt, which only a showcase marker\'s "view=" can; use "source"',
        'showroom.json: "showcaseViews" of "html": "source:lib.ts" names a file or an excerpt, which only a showcase marker\'s "view=" can; use "source"',
      ]);
    });

    it('Accepts a number of build workers that is a positive integer', () => {
      for (const workers of [1, 2, 16]) {
        expect(validateConfiguration({ stack: 'typescript', workers }).errors).toEqual([]);
      }
    });

    it('Accepts the build cache turned on or off, and nothing else', () => {
      for (const cache of [true, false]) expect(validateConfiguration({ stack: 'typescript', cache }).errors).toEqual([]);
      for (const cache of ['false', 0, null, {}]) {
        expect(validateConfiguration({ stack: 'typescript', cache }).errors).toEqual(['showroom.json: "cache" must be a boolean']);
      }
    });

    it('Rejects a number of build workers that is no positive integer', () => {
      for (const workers of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null, true]) {
        expect(validateConfiguration({ stack: 'typescript', workers }).errors).toEqual(['showroom.json: "workers" must be a positive integer']);
      }
    });

    it('Accepts an overlay setting: auto, all or a selector', () => {
      for (const overlay of ['auto', 'all', '.cdk-overlay-popover', '.a .b > c']) {
        expect(validateConfiguration({ stack: 'typescript', overlay }).errors).toEqual([]);
      }
    });

    it('Rejects an overlay setting that is no string, empty, whitespace alone, or auto or all in another case', () => {
      // `null` is refused too: elsewhere in showroom.json it means the default, not "none" (D1046 in .workflow/SPEC-S19-overlays.md)
      for (const overlay of [null, 1, true, ['auto'], {}]) {
        expect(validateConfiguration({ stack: 'typescript', overlay }).errors).toEqual([
          'showroom.json: "overlay" must be a string: "auto", "all" or a selector',
        ]);
      }
      for (const overlay of ['', '  ']) {
        expect(validateConfiguration({ stack: 'typescript', overlay }).errors).toEqual([
          'showroom.json: "overlay": the setting is empty; use "auto", "all" or a selector',
        ]);
      }
      // See D1064 (SPEC-S19-overlays.md): never taken for a selector
      expect(validateConfiguration({ stack: 'typescript', overlay: 'Auto' }).errors).toEqual([
        'showroom.json: "overlay": "Auto" is not a setting; write "auto" in lower case',
      ]);
      expect(validateConfiguration({ stack: 'typescript', overlay: 'ALL' }).errors).toEqual([
        'showroom.json: "overlay": "ALL" is not a setting; write "all" in lower case',
      ]);
    });

    it('Accepts targets by key, each a query or a list of queries, one resolving to no browser among them', () => {
      for (const targets of [{}, { js: 'defaults' }, { css: ['chrome 120', 'not dead'] }, { js: 'chrome > 999', css: 'last 2 versions' }]) {
        expect(validateConfiguration({ stack: 'typescript', targets }).errors).toEqual([]);
      }
    });

    it('Rejects targets that are no object, unknown keys, and values that are no non-empty queries', () => {
      expect(validateConfiguration({ stack: 'typescript', targets: 'defaults' }).errors).toEqual([
        'showroom.json: "targets" must be an object: { "js"?, "css"? }',
      ]);
      expect(validateConfiguration({ stack: 'typescript', targets: { javascript: 'defaults' } }).errors).toEqual([
        'showroom.json: "targets": unknown key "javascript"; the keys are "js", "css"',
      ]);
      for (const css of ['', ' ', [], [''], ['defaults', 1], 1, null, {}]) {
        expect(validateConfiguration({ stack: 'typescript', targets: { css } }).errors).toEqual([
          'showroom.json: "targets": "css" must be a non-empty string or a non-empty array of non-empty strings (browserslist queries)',
        ]);
      }
    });

    it("Rejects queries browserslist doesn't know, and extends and browserslist config queries, without loading anything", () => {
      expect(validateConfiguration({ stack: 'typescript', targets: { js: 'nonsense', css: 'chrome 9999' } }).errors).toEqual([
        'showroom.json: "targets": "js": Unknown browser query `nonsense`',
        expect.stringMatching(/^showroom\.json: "targets": "css": Unknown version 9999 of chrome/),
      ]);
      // Refused by their syntax: the package an extends query names doesn't exist, and would fail otherwise
      expect(validateConfiguration({ stack: 'typescript', targets: { js: 'extends showroom-no-such-config' } }).errors).toEqual([
        'showroom.json: "targets": "js": `extends showroom-no-such-config`: "extends" queries are not supported, as they would load a package',
      ]);
      expect(validateConfiguration({ stack: 'typescript', targets: { css: ['defaults', 'browserslist config'] } }).errors).toEqual([
        'showroom.json: "targets": "css": `browserslist config`: "browserslist config" queries are not supported, as they read the environment',
      ]);
    });
  });

  describe('validateConfiguration() of the styling', () => {
    // `styling`'s keys (D1266 in PLAN-P43-styling.md), each with its valid and invalid values; the widths are checked loosely, the browser judging
    // them (D1261 in SPEC-S24-styling.md).

    /**
     * Gets the errors of a configuration with a given styling
     * @param styling The styling's value
     * @returns The errors found
     */
    function _errors(styling: unknown): string[] {
      return validateConfiguration({ stack: 'typescript', styling }).errors;
    }

    /**
     * The 16 shades of a brand palette, all one colour
     */
    const shades = Object.fromEntries(Array.from({ length: 16 }, (_, index) => [String((index + 1) * 10), '#123456']));

    it('Accepts an empty styling, and each key with its valid values', () => {
      for (const styling of [
        {},
        { navigationWidth: '320px' },
        { navigationWidth: 'calc(20rem + 2vw)', contentMaxWidth: 'min(80ch, 100%)' },
        { contentMaxWidth: 'none' },
        { contentMaxWidth: 'clamp(40rem, 70vw, 80rem)' },
        { contentMinWidth: '400px' },
        { contentMinWidth: '30em', navigationWidth: '20rem' },
        { contentMinWidth: '.5rem' },
        // A Navigation width a media query can't take is no error: check warns, and the breakpoint stays 768 px (D1316 in SPEC-S26-narrow-breakpoint.md)
        { contentMinWidth: '25rem', navigationWidth: 'calc(10rem + 2vw)' },
        { accentColor: '#abc' },
        { accentColor: '#0F6CBD' },
        { accentColor: shades },
        { logo: 'docs/logo.svg' },
        { logo: { light: 'logo-light.svg', dark: 'logo-dark.svg' } },
        { favicon: 'icon.svg' },
        { favicon: 'icon.PNG' },
        { favicon: 'assets/favicon.ico' },
        { defaultTheme: 'light' },
        { defaultTheme: 'dark' },
        { defaultTheme: 'system' },
      ]) {
        expect(_errors(styling)).toEqual([]);
      }
    });

    it('Rejects a styling that is no object, and unknown keys', () => {
      for (const styling of ['dark', [], null, 1]) expect(_errors(styling)).toEqual(['showroom.json: "styling" must be an object']);
      // The user's first names for the widths (D1259, D1260 in SPEC-S24-styling.md) are unknown keys
      expect(_errors({ menuWidth: '20rem', contentWidth: '60rem' })).toEqual([
        'showroom.json: "styling": unknown key "menuWidth"; the keys are "navigationWidth", "contentMaxWidth", "contentMinWidth", "accentColor", "logo", "favicon", "defaultTheme"',
        'showroom.json: "styling": unknown key "contentWidth"; the keys are "navigationWidth", "contentMaxWidth", "contentMinWidth", "accentColor", "logo", "favicon", "defaultTheme"',
      ]);
    });

    it('Rejects widths that are no non-empty string, or could leave a CSS value', () => {
      for (const width of ['', ' ', 320, null, ['320px'], '320px; color: red', '1px}', '{', 'a\\62 c', 'url(x)', 'URL(x)', '1px\n', '1px\r']) {
        expect(_errors({ navigationWidth: width, contentMaxWidth: width })).toEqual([
          'showroom.json: "styling": "navigationWidth" must be a CSS length: a non-empty string without ";", "{", "}", "\\", "url(" or a line break',
          'showroom.json: "styling": "contentMaxWidth" must be a CSS length: a non-empty string without ";", "{", "}", "\\", "url(" or a line break',
        ]);
      }
    });

    it("Rejects a content's minimum width that is no positive number followed by px, em or rem", () => {
      for (const contentMinWidth of ['', '400', '0px', '-1px', '40vw', '50%', 'calc(20rem + 10px)', '400 px', 'none', 400, null]) {
        expect(_errors({ contentMinWidth })).toEqual([
          'showroom.json: "styling": "contentMinWidth" must be a positive number followed by "px", "em" or "rem" (e.g. "400px")',
        ]);
      }
    });

    it('Rejects accent colours that are no hex colour, and shades that are not exactly the 16, each a hex colour', () => {
      for (const accentColor of ['blue', '#12', '#1234', '#12345678', 'rgb(0, 0, 0)', '0f6cbd', '#ggg', 1, null]) {
        expect(_errors({ accentColor })).toEqual([
          'showroom.json: "styling": "accentColor" must be a hex colour ("#rgb" or "#rrggbb"), or an object of 16 hex colours by the keys "10" to "160"',
        ]);
      }
      const { 160: _last, ...fifteen } = shades;
      for (const accentColor of [{}, fifteen, { ...shades, 170: '#123456' }, { ...fifteen, 165: '#123456' }, { ...shades, 80: 'blue' }]) {
        expect(_errors({ accentColor })).toEqual([
          'showroom.json: "styling": "accentColor" must be a hex colour, or an object of 16 hex colours by the keys "10" to "160"',
        ]);
      }
    });

    it('Rejects logos that are no path, or no path for each theme', () => {
      for (const logo of ['', ' ', 1, null, [], {}, { light: 'a.svg' }, { light: 'a.svg', dark: '' }, { light: 'a.svg', dark: 'b.svg', print: 'c.svg' }]) {
        expect(_errors({ logo })).toEqual(['showroom.json: "styling": "logo" must be a path, or { "light": <path>, "dark": <path> }']);
      }
    });

    it('Rejects favicons that are no path of an .svg, .png or .ico file', () => {
      for (const favicon of ['', 'icon', 'icon.jpg', 'icon.svg.txt', 1, null, { light: 'a.svg' }]) {
        expect(_errors({ favicon })).toEqual(['showroom.json: "styling": "favicon" must be a path of an .svg, .png or .ico file']);
      }
    });

    it('Rejects default themes other than light, dark or system', () => {
      for (const defaultTheme of ['Dark', 'auto', '', true, null]) {
        expect(_errors({ defaultTheme })).toEqual(['showroom.json: "styling": "defaultTheme" must be "light", "dark" or "system"']);
      }
    });
  });

  describe('validateConfiguration() of the project', () => {
    // `project`: an object only, whose fields override what a stack adapter gives, `null` unsetting one; and, when `stack` names no stack
    // adapter, what it must and can't give (D877–D881, D888, D893).

    it('Accepts every field, each as a value or null, with a stack adapter', () => {
      const project = {
        path: 'package.json',
        name: 'library',
        version: null,
        description: 'A library',
        license: 'MIT',
        author: null,
        homepage: 'https://example.com',
        repository: 'https://example.com/library.git',
        sourceRoot: null,
        ignore: ['vendor/'],
        code: null,
        documentation: [],
      };
      expect(validateConfiguration({ stack: 'typescript', project })).toEqual({ configuration: { stack: 'typescript', project }, errors: [] });
      // A stack adapter needs no name from showroom.json, and unsetting it is check()'s to report (D883)
      expect(validateConfiguration({ stack: 'typescript', project: { name: null } }).errors).toEqual([]);
    });

    it('Accepts the project information without a stack adapter, with and without a stack', () => {
      expect(validateConfiguration({ stack: 'java', project: { name: 'library', version: '1.0.0', ignore: ['target/'], code: ['*.java'] } }).errors).toEqual(
        [],
      );
      expect(validateConfiguration({ project: { name: 'library' } })).toEqual({ configuration: { project: { name: 'library' } }, errors: [] });
      // The default name, given explicitly, is just another name; and null is the same as leaving a field out
      expect(validateConfiguration({ stack: 'custom', project: { name: 'library', version: null, path: null } }).errors).toEqual([]);
    });

    it('Rejects a string, pointing at path', () => {
      expect(validateConfiguration({ stack: 'dotnet', project: 'App/App.csproj' }).errors).toEqual([
        'showroom.json: "project" must be an object; give the project file\'s path as "project": { "path": "App/App.csproj" }',
      ]);
    });

    it('Rejects a value that is not an object', () => {
      for (const project of [[], null, 1]) {
        expect(validateConfiguration({ stack: 'typescript', project }).errors).toEqual(['showroom.json: "project" must be an object']);
      }
    });

    it('Rejects fields of the wrong type', () => {
      const project = { path: '', name: '', version: 1, author: { name: 'Someone' }, sourceRoot: 1, ignore: 'x', code: [1], documentation: {} };
      expect(validateConfiguration({ stack: 'typescript', project }).errors).toEqual([
        'showroom.json: "project": "path" must be a non-empty string or null',
        'showroom.json: "project": "name" must be a non-empty string or null',
        'showroom.json: "project": "version" must be a non-empty string or null',
        'showroom.json: "project": "author" must be a non-empty string or null',
        'showroom.json: "project": "sourceRoot" must be a non-empty string or null',
        'showroom.json: "project": "ignore" must be an array of strings or null',
        'showroom.json: "project": "code" must be an array of strings or null',
        'showroom.json: "project": "documentation" must be an array of strings or null',
      ]);
    });

    it('Rejects unknown keys, pointing top-level keys out', () => {
      // A top-level key written inside the object is the likely mistake
      expect(validateConfiguration({ stack: 'typescript', project: { outDir: 'site', authors: 'Someone' } }).errors).toEqual([
        'showroom.json: "project": unknown key "outDir"; "outDir" is a top-level key of showroom.json',
        'showroom.json: "project": unknown key "authors"',
      ]);
    });

    it('Requires a name without a stack adapter, naming why', () => {
      const leftOut = '"stack" is left out; the stack adapters are: dotnet, typescript';
      const unknown = '"stack" "java" names no stack adapter; they are: dotnet, typescript';
      expect(validateConfiguration({}).errors).toEqual([
        `showroom.json: "project" has no "name", which a host repository without a stack adapter must give (${leftOut})`,
      ]);
      expect(validateConfiguration({ project: { version: '1.0.0' } }).errors).toEqual([
        `showroom.json: "project" has no "name", which a host repository without a stack adapter must give (${leftOut})`,
      ]);
      // A mistyped stack shows here (D877)
      expect(validateConfiguration({ stack: 'java', project: { name: null } }).errors).toEqual([
        `showroom.json: "project" has no "name", which a host repository without a stack adapter must give (${unknown})`,
      ]);
    });

    it('Rejects a path without a stack adapter, naming why', () => {
      expect(validateConfiguration({ stack: 'java', project: { name: 'library', path: 'pom.xml' } }).errors).toEqual([
        'showroom.json: "project": "path" is only read by a stack adapter ("stack" "java" names no stack adapter; they are: dotnet, typescript)',
      ]);
    });

    it("Refuses a built-in stack adapter's name in another case, and only that", () => {
      // Selecting a stack adapter is case-sensitive (D874, D893)
      for (const [stack, name] of [
        ['TypeScript', 'typescript'],
        ['DOTNET', 'dotnet'],
      ]) {
        expect(validateConfiguration({ stack, project: { path: 'x' } }).errors).toEqual([
          `showroom.json: "stack" "${stack}" names no stack adapter, as a stack adapter is selected by its name exactly as written: write "${name}" for it`,
        ]);
      }
    });

    it('Reports only the type error of a project that is no object, or a stack that is no string', () => {
      expect(validateConfiguration({ stack: 'java', project: 'pom.xml' }).errors).toHaveLength(1);
      expect(validateConfiguration({ stack: 1 }).errors).toEqual(['showroom.json: "stack" must be a non-empty string']);
    });
  });

  describe('validateConfiguration() of the navigation', () => {
    // The navigation's items, checked recursively and named by their position; whether their paths lead to documentation files is check's to say.

    it('Accepts pages, URLs, patterns and nested groups', () => {
      const navigation = [
        { path: '/' },
        { title: 'Guide', path: 'docs/guide.md#install' },
        { title: 'npm', path: 'https://www.npmjs.com/package/x' },
        { title: 'Examples', items: [{ path: 'examples/*/README.md' }, { title: 'Deeper', items: [{ path: './docs/deep.md' }] }] },
      ];
      expect(validateConfiguration({ stack: 'typescript', navigation })).toEqual({ configuration: { stack: 'typescript', navigation }, errors: [] });
    });

    it('Rejects a navigation that is not an array', () => {
      expect(validateConfiguration({ stack: 'typescript', navigation: { path: '/' } }).errors).toEqual([
        'showroom.json: "navigation" must be an array of navigation items',
      ]);
    });

    it('Rejects invalid items, named by their position', () => {
      const navigation = [
        'README.md',
        { path: 'a.md', link: true },
        { title: '', path: 'a.md' },
        { title: 'Both', path: 'a.md', items: [{ path: 'b.md' }] },
        { title: 'Empty', items: [] },
        { items: [{ path: 'b.md' }] },
        { title: 'Neither' },
        { path: ' ' },
        { path: 'https://example.com' },
        { title: 'Labelled', path: 'docs/*.md' },
        { path: '!docs/a.md' },
        { title: 'Nested', items: [{ path: 'a.md' }, { title: 'Deeper', items: [{ path: 3 }] }] },
        { title: 'Script', path: 'JavaScript:alert(1)' },
        { title: 'Data', path: 'data:text/html,<p>hi</p>' },
        { path: 'a.md', collapsed: true },
        { title: 'Npm', path: 'https://www.npmjs.com', collapsed: false },
        { title: 'Group', items: [{ path: 'b.md' }], collapsed: 'yes' },
        { path: 'a.md', page: 'b.md' },
        { title: 'URL', path: 'https://example.com', page: 'b.md' },
        { items: [{ path: 'b.md' }], page: '' },
        { items: [{ path: 'b.md' }], page: 3 },
        { items: [{ path: 'b.md' }], page: '!a.md' },
        { items: [{ path: 'b.md' }], page: 'https://example.com' },
        { items: [{ path: 'b.md' }], page: 'docs/*.md' },
      ];
      expect(validateConfiguration({ stack: 'typescript', navigation }).errors).toEqual([
        'showroom.json: "navigation" item 1: must be an object',
        'showroom.json: "navigation" item 2: unknown key "link"',
        'showroom.json: "navigation" item 3: "title" must be a non-empty string',
        'showroom.json: "navigation" item 4: a page ("path") or a group ("items"), not both',
        'showroom.json: "navigation" item 5: "items" must be a non-empty array of navigation items',
        'showroom.json: "navigation" item 6: a group needs a "title" or a "page"',
        'showroom.json: "navigation" item 7: needs a "path" (a page) or "items" (a group)',
        'showroom.json: "navigation" item 8: "path" must be a non-empty string',
        'showroom.json: "navigation" item 9: a URL needs a "title"',
        'showroom.json: "navigation" item 10: a pattern takes no "title": each documentation file it matches is labelled by its first heading',
        'showroom.json: "navigation" item 11: "path" can\'t be negated ("!")',
        'showroom.json: "navigation" item 12.2.1: "path" must be a non-empty string',
        'showroom.json: "navigation" item 13: a URL must be "http:", "https:", "mailto:" or protocol-relative ("//")',
        'showroom.json: "navigation" item 14: a URL must be "http:", "https:", "mailto:" or protocol-relative ("//")',
        'showroom.json: "navigation" item 15: "collapsed" is only for a group ("items")',
        'showroom.json: "navigation" item 16: "collapsed" is only for a group ("items")',
        'showroom.json: "navigation" item 17: "collapsed" must be true or false',
        'showroom.json: "navigation" item 18: "page" is only for a group ("items")',
        'showroom.json: "navigation" item 19: "page" is only for a group ("items")',
        'showroom.json: "navigation" item 20: "page" must be a non-empty string',
        'showroom.json: "navigation" item 21: "page" must be a non-empty string',
        'showroom.json: "navigation" item 22: "page" can\'t be negated ("!")',
        'showroom.json: "navigation" item 23: "page" must be a documentation file, not a URL',
        'showroom.json: "navigation" item 24: "page" must be a documentation file, not a pattern',
      ]);
    });

    it("Accepts a group's page, with or without a title, and a folder or an anchor as its path", () => {
      const navigation = [
        { page: 'docs/README.md', items: [{ path: 'docs/*.md' }] },
        { title: 'API', page: 'docs/api#reference', collapsed: true, items: [{ path: 'docs/api/*.md' }] },
        { page: '/', items: [{ title: 'Deeper', page: './docs/deep/', items: [{ path: 'docs/deep/a.md' }] }] },
      ];
      expect(validateConfiguration({ stack: 'typescript', navigation })).toEqual({ configuration: { stack: 'typescript', navigation }, errors: [] });
    });

    it("Accepts a group's collapsed, true or false, at any depth", () => {
      const navigation = [{ title: 'Shut', collapsed: true, items: [{ path: 'a.md' }, { title: 'Open', collapsed: false, items: [{ path: 'b.md' }] }] }];
      expect(validateConfiguration({ stack: 'typescript', navigation })).toEqual({ configuration: { stack: 'typescript', navigation }, errors: [] });
    });

    it("Accepts a navigation item's URL of an allowed scheme, in any case, or protocol-relative", () => {
      const navigation = ['HTTPS://example.com', 'http://example.com', 'mailto:a@example.com', '//example.com/a'].map((path) => ({ title: 'URL', path }));
      expect(validateConfiguration({ stack: 'typescript', navigation }).errors).toEqual([]);
    });
  });

  describe('readConfiguration()', () => {
    // Reading the file from a fixture host repository's root.

    it('Reads a valid configuration', async () => {
      expect(await readConfiguration(_fixture('minimal'))).toEqual({ configuration: { stack: 'typescript' }, errors: [] });
    });

    it('Fails when the file is missing', async () => {
      const { configuration, errors } = await readConfiguration(_fixture('no-configuration'));
      expect(configuration).toBeUndefined();
      expect(errors).toEqual([expect.stringMatching(/^showroom\.json not found in /)]);
    });

    it('Fails when the file is not valid JSON', async () => {
      const { configuration, errors } = await readConfiguration(_fixture('invalid-configuration'));
      expect(configuration).toBeUndefined();
      expect(errors).toEqual([expect.stringMatching(/^showroom\.json is not valid JSON: /)]);
    });

    it('Fails when the file is not a valid configuration', async () => {
      const { configuration, errors } = await readConfiguration(_fixture('wrong-configuration'));
      expect(configuration).toBeUndefined();
      expect(errors).toHaveLength(3);
    });
  });
});
