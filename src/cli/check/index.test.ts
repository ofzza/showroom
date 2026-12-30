/**
 * Tests of checking a host repository
 */

import { describe, it, expect } from 'vitest';
import { readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINKED_FILE_SIDEBAR_LIMIT } from '../../linked-files/index.js';
import { copyFixture, createCanaryHost, createScratchFolder } from '../../testing/index.js';
import { DotNetStackAdapter, TypeScriptStackAdapter } from '../../adapters/stack/index.js';
import { BUILT_IN_DOCUMENTATION } from '../../configuration/index.js';
import type { ShowcaseView } from '../../host/index.js';
import { getViewName, isSourceView } from '../../markdown/index.js';
import { check, checkHost, type TrustRequest } from './index.js';

/**
 * Gets the path of a fixture host repository
 * @param name Name of the fixture
 * @returns Path of the fixture's root
 */
function _fixture(name: string): string {
  return fileURLToPath(new URL(`../../../test/fixtures/${name}`, import.meta.url));
}

describe('cli/check', () => {
  // Tests check() end to end on the fixture host repositories in `test/fixtures/`, each built to exercise one area: the defaults, file name
  // variants, duplicates, configured patterns, a .NET host repository, every error, the output folder, showcases and links.

  it('Starts the documentation patterns with README anywhere and the rest in the root only', () => {
    expect(BUILT_IN_DOCUMENTATION).toContain('README.md');
    expect(BUILT_IN_DOCUMENTATION).toContain('/LICENCE.txt');
    expect(BUILT_IN_DOCUMENTATION).toContain('/CONTRIBUTING');
    expect(BUILT_IN_DOCUMENTATION).not.toContain('LICENSE');
  });

  describe('Cache folder', () => {
    // A SHOWROOM_CACHE_DIR inside the host repository is refused before anything is read or made (D1201, D1215 in
    // .workflow/PLAN-P39-temporary-folders-and-serve-memory.md), on the minimal fixture with the variable set for the test.

    it('Fails with an error when SHOWROOM_CACHE_DIR is inside the host repository, and passes when it is outside', async () => {
      const previous = process.env.SHOWROOM_CACHE_DIR;
      const root = _fixture('minimal');
      try {
        process.env.SHOWROOM_CACHE_DIR = join(root, '.cache');
        const refused = await check(root);
        expect(refused.passed).toBe(false);
        expect(refused.host).toBeUndefined();
        expect(refused.issues).toEqual([{ severity: 'error', message: expect.stringContaining('(SHOWROOM_CACHE_DIR) is inside the host repository') }]);
        process.env.SHOWROOM_CACHE_DIR = join(dirname(root), 'outside-cache');
        expect((await check(root)).passed).toBe(true);
      } finally {
        if (previous === undefined) delete process.env.SHOWROOM_CACHE_DIR;
        else process.env.SHOWROOM_CACHE_DIR = previous;
      }
    });
  });

  describe('Defaults', () => {
    // The minimal fixture, configured with nothing but the stack.

    it('Passes with the full host information and no issues', async () => {
      const result = await check(_fixture('minimal'));
      expect(result.passed).toBe(true);
      expect(result.issues).toEqual([]);
      expect(result.host?.project.name).toBe('minimal-host');
    });

    it('Collects the root documentation and README files anywhere, sorted', async () => {
      const { host } = await check(_fixture('minimal'));
      expect(host?.documentation).toEqual([
        { path: 'CONTRIBUTING.md', kind: 'contribute', extension: '.md', content: '# Contributing\n', heading: 'Contributing' },
        { path: 'LICENSE', kind: 'license', extension: '', content: 'MIT License\n' },
        { path: 'README.md', kind: 'readme', extension: '.md', content: '# Minimal host\n', heading: 'Minimal host' },
        { path: 'src/module/README.md', kind: 'readme', extension: '.md', content: '# Module\n', heading: 'Module' },
        { path: 'vendor/README.md', kind: 'readme', extension: '.md', content: '# Vendor\n', heading: 'Vendor' },
      ]);
    });

    it('Finds no showcases or virtual files where the documentation embeds none', async () => {
      const { host } = await check(_fixture('minimal'));
      expect(host?.showcases).toEqual([]);
      expect(host?.virtualFiles).toEqual([]);
    });

    it('Indexes only code files under the source root', async () => {
      // vendor/vendor.js is code, but outside the source root; styles.css is under it, but not code
      const { host } = await check(_fixture('minimal'));
      expect(host?.code).toEqual(['src/index.test.ts', 'src/index.ts', 'src/module/index.tsx']);
    });
  });

  describe('File names', () => {
    // The names fixture: built-in documentation names in other cases, spellings and extensions.

    it('Matches names regardless of case, spelling and extension', async () => {
      const { host } = await check(_fixture('names'));
      expect(host?.documentation.map(({ path, kind, extension }) => ({ path, kind, extension }))).toEqual([
        { path: 'Licence.txt', kind: 'license', extension: '.txt' },
        { path: 'contribute', kind: 'contribute', extension: '' },
        { path: 'readme.MD', kind: 'readme', extension: '.MD' },
        { path: 'src/sub/ReadMe.txt', kind: 'readme', extension: '.txt' },
      ]);
    });
  });

  describe('Duplicates', () => {
    // The duplicates fixture: README.md, README and README.txt, and LICENCE and LICENSE.txt, side by side in the root.

    it('Keeps one file of each kind, by extension priority', async () => {
      const { host } = await check(_fixture('duplicates'));
      expect(host?.documentation.map(({ path }) => path)).toEqual(['LICENCE', 'README.md']);
    });

    it('Warns about each folder with duplicates, without failing', async () => {
      // Warnings come in path order of the files kept
      const result = await check(_fixture('duplicates'));
      expect(result.passed).toBe(true);
      expect(result.issues).toEqual([
        { severity: 'warning', message: 'Several license files in the root (LICENCE, LICENSE.txt); using LICENCE', path: 'LICENCE' },
        {
          severity: 'warning',
          message: 'Several readme files in the root (README.md, README, README.txt); using README.md',
          path: 'README.md',
        },
      ]);
    });
  });

  describe('Patterns', () => {
    // The patterns fixture: a configuration extending each of the stack adapter's pattern lists, re-including with `!`, and a custom source root.

    it('Ignores files, and re-includes them with !', async () => {
      const { host } = await check(_fixture('patterns'));
      const paths = host?.documentation.map(({ path }) => path);
      expect(paths).toContain('vendor/keep/README.md');
      expect(paths).not.toContain('vendor/drop/README.md');
    });

    it('Adds and removes code files under the configured source root', async () => {
      const { host } = await check(_fixture('patterns'));
      expect(host?.code).toEqual(['lib/component.vue', 'lib/index.ts', 'lib/internal/index.ts']);
    });

    it('Adds documentation files of kind other, and removes built-in ones', async () => {
      const { host } = await check(_fixture('patterns'));
      expect(host?.documentation.map(({ path, kind }) => ({ path, kind }))).toEqual([
        { path: 'README.md', kind: 'readme' },
        { path: 'docs/guide.md', kind: 'other' },
        { path: 'vendor/keep/README.md', kind: 'readme' },
      ]);
    });
  });

  describe('dotnet', () => {
    // The dotnet fixture: a .NET host repository, its project information read from the project file `project` names, and the stack adapter's
    // patterns indexing C#, F# and Razor files, never those in bin/ or obj/.

    it('Passes with the project information of the configured project file', async () => {
      const result = await check(_fixture('dotnet'));
      expect(result.issues).toEqual([]);
      expect(result.passed).toBe(true);
      expect(result.host?.project).toEqual({
        name: 'Numbers.Core',
        version: '2.1.0-beta.1',
        description: 'Numbers & figures, formatted',
        license: 'MIT',
        author: 'Jane Doe',
        homepage: 'https://example.com/numbers/wiki',
        repository: 'https://example.com/numbers',
      });
    });

    it('Indexes the .NET code files under the source root, skipping build output', async () => {
      // src/Numbers/bin/Numbers.cs and src/Numbers/obj/Generated.cs would be code, if bin/ and obj/ weren't ignored
      const { host } = await check(_fixture('dotnet'));
      expect(host?.code).toEqual(['src/Numbers.FSharp/Library.fs', 'src/Numbers/Format.cs', 'src/Numbers/Views/Counter.razor']);
      expect(host?.documentation.map(({ path }) => path)).toEqual(['README.md', 'src/Numbers/README.md']);
    });

    it('Fails on a project outside the host repository, without reading it', async () => {
      const scratch = await copyFixture('dotnet');
      try {
        await writeFile(join(scratch.path, 'showroom.json'), JSON.stringify({ stack: 'dotnet', project: { path: '../Other/Other.csproj' } }));
        expect(await check(scratch.path)).toEqual({
          passed: false,
          issues: [{ severity: 'error', message: '"project": "path" "../Other/Other.csproj" is outside the host repository', path: 'showroom.json' }],
          trusted: false,
        });
      } finally {
        await scratch.remove();
      }
    });

    it('Fails without a project, as the dotnet stack adapter requires one', async () => {
      const scratch = await copyFixture('dotnet');
      try {
        await writeFile(join(scratch.path, 'showroom.json'), JSON.stringify({ stack: 'dotnet' }));
        const result = await check(scratch.path);
        expect(result.passed).toBe(false);
        expect(result.issues).toEqual([
          { severity: 'error', message: 'The dotnet stack adapter needs "project": "path" in showroom.json: the path of a .csproj, .fsproj or .vbproj' },
        ]);
      } finally {
        await scratch.remove();
      }
    });
  });

  describe('Without a stack adapter', () => {
    // The stackless and stackless-unnamed fixtures: a mock Java host repository, its project information given in `project`, with a `stack`
    // naming no stack adapter or none, so no stack adapter is used (D877); its `reporter` custom showcase adapter's host check reports the stack
    // and project it is given as a warning.

    const project = {
      name: 'library',
      version: '1.2.3',
      description: 'A Java library with no stack adapter',
      license: 'MIT',
      author: 'Example Author',
      homepage: 'https://example.com/library',
      repository: 'https://example.com/library.git',
    };

    it('Takes the project information from the object', async () => {
      const result = await check(_fixture('stackless'));
      expect(result.passed).toBe(true);
      expect(result.host?.project).toEqual(project);
    });

    it('Indexes the configured code files under the root, ignoring only what the configuration ignores', async () => {
      // The source root is the root, and only `code` counts as code: never the adapter's .js or package.json; target/ is the configuration's
      const { host } = await check(_fixture('stackless'));
      expect(host?.code).toEqual(['src/main/java/com/example/library/Greeter.java']);
      expect(host?.documentation.map(({ path }) => path)).toEqual(['README.md']);
    });

    it('Ignores nothing by default', async () => {
      // Without a stack adapter, nothing is ignored unless the configuration says so (D866, D875)
      const scratch = await copyFixture('stackless');
      try {
        await writeFile(
          join(scratch.path, 'showroom.json'),
          JSON.stringify({ stack: 'java', project: { name: 'library' }, customShowcaseAdapters: { reporter: './adapters/reporter.js' } }),
        );
        const { host } = await check(scratch.path);
        expect(host?.code).toEqual([]);
        expect(host?.documentation.map(({ path }) => path)).toEqual(['README.md', 'target/README.md']);
      } finally {
        await scratch.remove();
      }
    });

    it('Gives showcase adapters the stack the configuration names, and the merged project', async () => {
      // The project's settings follow its information, with no path, as no stack adapter read one (D882, D886)
      const settings = { sourceRoot: '.', ignore: ['.git', 'node_modules', 'target'], code: ['*.java'], documentation: [...BUILT_IN_DOCUMENTATION] };
      const result = await check(_fixture('stackless'), { trust: true });
      expect(result.issues).toEqual([
        { severity: 'warning', message: `Showcase adapter "reporter": stack "java", project ${JSON.stringify({ ...project, ...settings })}` },
      ]);
    });

    it('Names the stack custom when the configuration names none', async () => {
      const result = await check(_fixture('stackless-unnamed'), { trust: true });
      expect(result.passed).toBe(true);
      expect(result.host?.project).toEqual({ name: 'library' });
      const given = {
        name: 'library',
        sourceRoot: '.',
        ignore: ['.git', 'node_modules', 'target'],
        code: ['*.java'],
        documentation: [...BUILT_IN_DOCUMENTATION],
      };
      expect(result.issues).toEqual([{ severity: 'warning', message: `Showcase adapter "reporter": stack "custom", project ${JSON.stringify(given)}` }]);
    });
  });

  describe('Project overrides', () => {
    // The project-overrides fixture (typescript: a package.json without a name, project giving it, unsetting the version, replacing the source
    // root, dropping the stack adapter's ignore patterns and adding code and documentation patterns) and project-overrides-dotnet (a .csproj by
    // path, its description unset, its code patterns dropped), each with the reporter custom showcase adapter reporting the project it is given;
    // and scratch copies of the first for the name's errors (D881–D883, D889, D890).

    it("Overrides the stack adapter's project information, taking the name from showroom.json", async () => {
      const result = await check(_fixture('project-overrides'), { trust: true });
      expect(result.passed).toBe(true);
      expect(result.host?.project).toEqual({ name: 'overridden', description: 'Given by showroom.json', license: 'MIT' });
    });

    it('Indexes the code and documentation files by the merged patterns and source root', async () => {
      const { host } = await check(_fixture('project-overrides'));
      expect(host?.code).toEqual(['lib/index.ts', 'lib/view.vue']);
      expect(host?.documentation.map(({ path }) => path)).toEqual(['README.md', 'docs/guide.md']);
    });

    it("Gives showcase adapters the merged project, its path the stack adapter's default", async () => {
      const result = await check(_fixture('project-overrides'), { trust: true });
      const project = {
        name: 'overridden',
        description: 'Given by showroom.json',
        license: 'MIT',
        path: 'package.json',
        sourceRoot: 'lib',
        ignore: [],
        code: [...new TypeScriptStackAdapter().code, '*.vue'],
        documentation: [...BUILT_IN_DOCUMENTATION, 'docs/*.md'],
      };
      expect(result.issues).toEqual([{ severity: 'warning', message: `Showcase adapter "reporter": stack "typescript", project ${JSON.stringify(project)}` }]);
    });

    it("Overrides a .NET project's information and patterns, reading its project file by path", async () => {
      const result = await check(_fixture('project-overrides-dotnet'), { trust: true });
      expect(result.passed).toBe(true);
      const information = { name: 'Renamed', version: '1.0.0', author: 'Jane Doe', homepage: 'https://example.com/app' };
      expect(result.host?.project).toEqual(information);
      // code: null drops the stack adapter's code patterns; Generated/ is ignored by showroom.json, bin/ by the stack adapter
      expect(result.host?.code).toEqual([]);
      expect(result.host?.documentation.map(({ path }) => path)).toEqual(['App/NOTES.md', 'README.md']);
      const project = {
        ...information,
        path: 'App/App.csproj',
        sourceRoot: 'App',
        ignore: [...new DotNetStackAdapter().ignore, 'Generated/'],
        code: [],
        documentation: [...BUILT_IN_DOCUMENTATION, '**/NOTES.md'],
      };
      expect(result.issues).toEqual([{ severity: 'warning', message: `Showcase adapter "reporter": stack "dotnet", project ${JSON.stringify(project)}` }]);
    });

    it('Fails when neither the project file nor showroom.json gives a name, running no host check', async () => {
      const scratch = await copyFixture('project-overrides');
      try {
        const configuration = JSON.parse(await readFile(join(scratch.path, 'showroom.json'), 'utf8'));
        delete configuration.project.name;
        await writeFile(join(scratch.path, 'showroom.json'), JSON.stringify(configuration));
        // Every other issue is still collected, but the reporter's host check, given no project, doesn't run (D890)
        expect(await check(scratch.path, { trust: true })).toEqual({
          passed: false,
          issues: [{ severity: 'error', message: `The project has no name: package.json gives none, and showroom.json's "project" gives none` }],
          trusted: true,
        });
        configuration.project.name = null;
        await writeFile(join(scratch.path, 'showroom.json'), JSON.stringify(configuration));
        expect((await check(scratch.path, { trust: true })).issues).toEqual([
          { severity: 'error', message: `The project has no name: showroom.json's "project" unsets it` },
        ]);
      } finally {
        await scratch.remove();
      }
    });

    it("Fails when the stack adapter can't read the project file, even with every field given, running no host check", async () => {
      // A stack adapter that is named must run (D880)
      const scratch = await copyFixture('project-overrides');
      try {
        await rm(join(scratch.path, 'package.json'));
        const result = await check(scratch.path, { trust: true });
        expect(result.passed).toBe(false);
        expect(result.issues).toEqual([{ severity: 'error', message: expect.stringMatching(/^package\.json not found in /) }]);
      } finally {
        await scratch.remove();
      }
    });
  });

  describe('Errors', () => {
    // A fixture per error: each fails the check, reports the error, and gives no host information.

    it.each([
      ['no-configuration', /^showroom\.json not found in /, 'showroom.json'],
      ['invalid-configuration', /^showroom\.json is not valid JSON: /, 'showroom.json'],
      ['wrong-configuration', /^"project": "sourceRoot" must be /, 'showroom.json'],
      [
        'unknown-stack',
        /^"project" has no "name", which a host repository without a stack adapter must give \("stack" "cobol" names no stack adapter; they are: dotnet, typescript\)$/,
        'showroom.json',
      ],
      ['no-project', /^package\.json not found in /, undefined],
      ['no-source-root', /^Source root "lib" is not a directory$/, undefined],
      ['outside-source-root', /^"project": "sourceRoot" "\.\.\/minimal" is outside the host repository$/, 'showroom.json'],
    ])('Fails on %s', async (name, message, path) => {
      const result = await check(_fixture(name));
      expect(result.passed).toBe(false);
      expect(result.host).toBeUndefined();
      expect(result.issues[0]).toEqual({ severity: 'error', message: expect.stringMatching(message), ...(path ? { path } : {}) });
    });

    it('Reports every configuration error at once', async () => {
      // Each names showroom.json as its path, and not again in its message (O144)
      const result = await check(_fixture('wrong-configuration'));
      expect(result.issues.every(({ path }) => path === 'showroom.json')).toBe(true);
      expect(result.issues.map(({ message }) => message)).toEqual([
        '"project": "sourceRoot" must be a non-empty string or null',
        '"project": "ignore" must be an array of strings or null',
        'unknown key "extra"',
      ]);
    });
  });

  describe('Output folder', () => {
    // The output folder fixture (source root `.`) holds a built showroom in `showroom/` and another folder, `unmarked/`, each with a README
    // and a JavaScript file; the out-dir fixtures configure an output folder that isn't allowed. The override is passed as `showroom build` passes it.

    it('Never collects anything in the default output folder', async () => {
      const { passed, host } = await check(_fixture('output-folder'));
      expect(passed).toBe(true);
      expect(host?.documentation.map((file) => file.path)).toEqual(['README.md', 'unmarked/README.md']);
      expect(host?.code).toEqual(['src/index.ts', 'unmarked/index.js']);
    });

    it('Never collects anything in an overriding output folder', async () => {
      const { passed, host } = await check(_fixture('output-folder'), { outDir: join(_fixture('output-folder'), 'unmarked') });
      expect(passed).toBe(true);
      expect(host?.documentation.map((file) => file.path)).toEqual(['README.md', 'showroom/README.md']);
      expect(host?.code).toEqual(['showroom/assets/index.js', 'src/index.ts']);
    });

    it("Fails on a configured output folder that is the host repository's root, or outside it", async () => {
      expect(await check(_fixture('out-dir-root'))).toEqual({
        passed: false,
        issues: [{ severity: 'error', message: `Output folder "./" is the host repository's root`, path: 'showroom.json' }],
        trusted: false,
      });
      expect(await check(_fixture('out-dir-outside'))).toEqual({
        passed: false,
        issues: [{ severity: 'error', message: 'Output folder "../site" is outside the host repository', path: 'showroom.json' }],
        trusted: false,
      });
    });

    it("Fails on an overriding output folder that is the host repository's root, or outside it, without blaming the configuration", async () => {
      const root = _fixture('minimal');
      expect((await check(root, { outDir: root })).issues).toEqual([{ severity: 'error', message: `Output folder "${root}" is the host repository's root` }]);
      expect((await check(root, { outDir: dirname(root) })).issues).toEqual([
        { severity: 'error', message: `Output folder "${dirname(root)}" is outside the host repository` },
      ]);
    });

    it('Accepts an overriding output folder that fixes a configured one', async () => {
      expect((await check(_fixture('out-dir-outside'), { outDir: join(_fixture('out-dir-outside'), 'site') })).passed).toBe(true);
    });
  });

  describe('Showcases', () => {
    // The showcases fixture embeds code block, linked and custom showcases, and virtual files with no showcase adapter, in Markdown documentation files, and passes; the
    // showcase-errors fixture holds one documentation file per kind of broken showcase, the showcase-adapters fixture lists one custom showcase
    // adapter per way of getting it wrong, and the showcase-ts-invalid fixture holds ts showcases the ts showcase adapter rejects. The
    // showcase-views fixture gives its showcases views through each layer of defaults, and the showcase-views-errors fixture misuses them.

    it('Reports ts showcases in other languages, or with invalid options, and accepts every language of the ts showcase adapter', async () => {
      // The showcase-ts-invalid fixture: tsx, html, jsx and cjs entry points, invalid options, then one valid showcase per accepted language
      const { passed, issues } = await check(_fixture('showcase-ts-invalid'), { trust: true });
      expect(passed).toBe(false);
      expect(issues.map(({ path, line, message }) => `${path}:${line}: ${message}`)).toEqual([
        'README.md:3: The ts showcase adapter needs a "ts", "js", "mts" or "mjs" code block; for tsx and jsx, use the react showcase adapter',
        'README.md:7: The ts showcase adapter needs a "ts", "js", "mts" or "mjs" code block',
        'README.md:11: The ts showcase adapter needs a link to a .ts, .mts, .js or .mjs file, not "demos/app.jsx"; for tsx and jsx, use the react showcase adapter',
        'README.md:11: The ts showcase adapter needs a link to a .ts, .mts, .js or .mjs file, not "demos/common.cjs"',
        'README.md:13: The ts showcase adapter\'s option "typeCheck" must be true or false',
        'README.md:13: Unknown option "size" of the ts showcase adapter; its options are "typeCheck" and "allowJs"',
      ]);
    });

    it('Collects the showcases, with the options their showcase adapters validated', async () => {
      const { passed, issues, host } = await check(_fixture('showcases'), { trust: true });
      expect(passed).toBe(true);
      expect(issues).toEqual([]);
      expect(host?.showcases.map(({ id, line, kind, adapter, options, entry }) => ({ id, line, kind, adapter, options, entry }))).toEqual([
        { id: 'README.md#1', line: 3, kind: 'code-block', adapter: 'html', options: undefined, entry: 'README.showcase-1.html' },
        { id: 'README.md#2', line: 11, kind: 'link', adapter: 'html', options: undefined, entry: 'demos/demo.html' },
        { id: 'README.md#3', line: 11, kind: 'link', adapter: 'demo', options: { size: 2 }, entry: 'demos/widget.js' },
        { id: 'docs/guide.md#1', line: 3, kind: 'code-block', adapter: 'html', options: undefined, entry: 'docs/guide.showcase-1.html' },
        { id: 'docs/guide.md#2', line: 7, kind: 'code-block', adapter: 'demo', options: { size: 1 }, entry: 'docs/guide.showcase-2.js' },
      ]);
      // An adapter's validation may drop options the marker gave, but html takes none, so they are never set
      expect(host?.showcases.filter((showcase) => 'options' in showcase).map((showcase) => showcase.id)).toEqual(['README.md#3', 'docs/guide.md#2']);
    });

    it('Collects how showcases are shown and their included files, and the included real files as linked files', async () => {
      // The showcase-keys fixture: inline and block linked showcases, in a list item and a blockquote; included virtual files, real files (a binary one
      // among them, and one named like the include key's keyword "source"), a documentation file, a code block showcase's entry point and another
      // folder's virtual file (on a custom showcase adapter, as an html showcase can't include outside its entry point's folder); named showcases
      // (greeting.html, docs/helper.js), included by name
      const { passed, issues, host } = await check(_fixture('showcase-keys'), { trust: true });
      expect(issues).toEqual([]);
      expect(passed).toBe(true);
      expect(host?.showcases.map(({ id, kind, display, include }) => ({ id, kind, display, include }))).toEqual([
        { id: 'README.md#1', kind: 'code-block', display: 'block', include: ['theme.css', 'greeting.html'] },
        { id: 'README.md#2', kind: 'link', display: 'inline', include: ['demos/demo.css', 'demos/logo.png'] },
        { id: 'README.md#3', kind: 'link', display: 'block', include: ['demos/demo.css', 'demos/source'] },
        {
          id: 'README.md#4',
          kind: 'link',
          display: 'block',
          include: ['docs/guide.md', 'README.showcase-1.html', 'docs/guide.showcase-1.js', 'docs/helper.js'],
        },
        { id: 'README.md#5', kind: 'code-block', display: 'block', include: [] },
        { id: 'docs/guide.md#1', kind: 'code-block', display: 'block', include: [] },
        { id: 'docs/guide.md#2', kind: 'code-block', display: 'block', include: [] },
      ]);
      // The include key's keywords place the tabs, among the included files (demos/source is a real file, named like the keyword)
      expect(host?.showcases.slice(0, 3).map(({ tabs }) => tabs)).toEqual([
        [{ kind: 'source' }, { kind: 'file', path: 'theme.css' }, { kind: 'file', path: 'greeting.html' }],
        [{ kind: 'file', path: 'demos/demo.css' }, { kind: 'source' }, { kind: 'file', path: 'demos/logo.png' }],
        [{ kind: 'markdown' }, { kind: 'source' }, { kind: 'file', path: 'demos/demo.css' }, { kind: 'file', path: 'demos/source' }],
      ]);
      expect(host?.virtualFiles.map(({ path, named, showcase }) => ({ path, named, showcase }))).toEqual([
        { path: 'README.showcase-1.html', named: false, showcase: 'README.md#1' },
        { path: 'theme.css', named: true, showcase: undefined },
        { path: 'greeting.html', named: true, showcase: 'README.md#5' },
        { path: 'docs/guide.showcase-1.js', named: false, showcase: 'docs/guide.md#1' },
        { path: 'docs/helper.js', named: true, showcase: 'docs/guide.md#2' },
      ]);
      // Included real files are linked files; virtual and documentation files aren't
      expect(host?.linkedFiles).toEqual([
        { path: 'demos/demo.css', size: 23, text: true },
        { path: 'demos/demo.html', size: 121, text: true },
        { path: 'demos/logo.png', size: 70, text: false },
        { path: 'demos/source', size: 35, text: true },
        { path: 'demos/widget.js', size: 25, text: true },
      ]);
    });

    it('Collects the virtual files, and parses Markdown documentation files only', async () => {
      // docs/notes.txt holds a broken marker, ignored as the file is plain text
      const { host } = await check(_fixture('showcases'), { trust: true });
      // Each offset is its fence's, in its documentation file
      for (const file of host!.virtualFiles) {
        expect(host!.documentation.find(({ path }) => path === file.documentation)!.content.slice(file.offset)).toMatch(/^```/);
      }
      expect(host?.virtualFiles.map(({ offset: _offset, ...file }) => file)).toEqual([
        { path: 'README.showcase-1.html', named: false, showcase: 'README.md#1', content: '<p class="hello">Hello</p>', documentation: 'README.md', line: 3 },
        {
          path: 'styles.css',
          named: true,
          views: [{ kind: 'source', path: 'styles.css' }],
          content: '.hello { color: red; }',
          documentation: 'README.md',
          line: 7,
        },
        {
          path: 'docs/guide.showcase-1.html',
          named: false,
          showcase: 'docs/guide.md#1',
          content: '<link rel="stylesheet" href="../styles.css" />',
          documentation: 'docs/guide.md',
          line: 3,
        },
        { path: 'docs/guide.showcase-2.js', named: false, showcase: 'docs/guide.md#2', content: "console.log('Hi');", documentation: 'docs/guide.md', line: 7 },
      ]);
    });

    it('Reports every broken showcase, with its documentation file and line', async () => {
      const result = await check(_fixture('showcase-errors'), { trust: true });
      expect(result.passed).toBe(false);
      expect(result.host).toBeUndefined();
      expect(result.issues.map(({ path, line, message }) => `${path}:${line}: ${message}`)).toEqual([
        // The markers, as the documentation files are scanned
        `errors/entries.md:9: A linked showcase's entry point must be a relative path, not "https://example.com/a.html"`,
        `errors/entries.md:11: A linked showcase's entry point "../../a.html" is outside the host repository`,
        `errors/entries.md:13: A linked showcase's entry point can't have a query or fragment: "./linked.html?a"`,
        'errors/keys.md:3: A code block showcase is always shown as a block; the keys "inline" and "block" are for linked showcases only',
        'errors/keys.md:16: A linked showcase shown as a block must be alone in its paragraph',
        'errors/keys.md:18: A linked showcase shown as a block must be alone in a paragraph, not in a "emphasis" node',
        "errors/keys.md:22: A linked showcase shown as a block can't be in a footnote",
        'errors/keys.md:24: The keyword "source" is listed twice in "include=source,./linked.css,source" in showcase marker "showcase include=source,./linked.css,source"',
        'errors/markers.md:3: The showcase marker must follow the code block\'s language ("```<language> showcase=html")',
        'errors/markers.md:6: Invalid showcase adapter name "Html" in showcase marker "showcase=Html": use lower-case letters, digits and "-", starting with a letter',
        `errors/markers.md:9: The code block showcase's name "a.htm" must end in ".html", the extension its language "html" gives`,
        'errors/markers.md:12: Invalid virtual file name "a/b.css": use a plain file name, with no "/" or "\\"',
        'errors/markers.md:15: Invalid showcase options (JSON5: invalid end of input at 1:6) in showcase marker "showcase=needy({ a: )"',
        'errors/markers.md:18: The key "anchor" is reserved for later, in showcase marker "showcase anchor=here"',
        "errors/markers.md:21: Only inline links can be showcases; an image can't hold a showcase marker",
        "errors/markers.md:23: Only inline links can be showcases; a reference definition can't hold a showcase marker",
        'errors/markers.md:25: Unknown key "of" in showcase marker "showcase of buttons"',
        `errors/markers.md:27: A linked showcase can't have a "file" key: its entry point is a real file already; "file=<name>" names a code block's virtual file`,
        // The virtual files' names, across documentation files, on disk, and against generated names
        'errors/collisions.md:6: Virtual file "errors/shared.css" collides with the virtual file at errors/collisions-more.md:3',
        'errors/collisions.md:9: Virtual file "errors/Existing.TXT" collides with "errors/existing.txt" on disk',
        'errors/collisions.md:15: Virtual file "errors/collisions.showcase-1.html" collides with the virtual file at errors/collisions.md:12',
        // A named showcase's name against a later showcase's generated name, which counts the named one (D533, .workflow/SPEC-S12-showcase-views.md)
        'errors/collisions.md:21: Virtual file "errors/collisions.showcase-3.html" collides with the virtual file at errors/collisions.md:18',
        // The showcases, before trust is decided: unknown adapters (the custom ones listed are known, loaded or not), linked entry points, the
        // built-in showcase adapters' validation
        'errors/adapters.md:3: Unknown showcase adapter "nope"; the showcase adapters are: angular, broken, cs, html, jsonschema, needy, react, throwing, ts',
        `errors/entries.md:3: A linked showcase's entry point "errors/missing.html" not found`,
        `errors/entries.md:5: A linked showcase's entry point "errors/folder" is a folder`,
        'errors/entries.md:5: The html showcase adapter needs a link to an .html or .htm file, not "errors/folder"',
        `errors/entries.md:7: A linked showcase's entry point "errors/linked-virtual.html" is a virtual file; use a code block showcase instead`,
        'errors/html.md:3: The html showcase adapter needs an "html" or "htm" code block',
        'errors/html.md:6: The html showcase adapter needs a link to an .html or .htm file, not "adapters/needy.js"',
        'errors/html.md:8: The html showcase adapter takes no options',
        `errors/keys.md:12: The html showcase adapter can't include "README.md": it must be inside the entry point's folder ("errors")`,
        `errors/keys.md:14: The html showcase adapter can't include "errors/Index.html": it would replace the showcase frame's page`,
        // Once trusted, the custom showcase adapters, loaded, then their showcases' validation
        'showroom.json:undefined: Custom showcase adapter "broken": "./adapters/missing.js" not found',
        'errors/adapters.md:12: needy takes no options',
        'errors/adapters.md:15: Showcase adapter "throwing" failed to validate the showcase: validate broke',
        // The host requirements of the showcase adapters in use, and closing them
        // (needy's host check is given only the showcase whose validation passed)
        'undefined:undefined: Showcase adapter "needy": needs "left-pad" installed',
        'undefined:undefined: Showcase adapter "needy": checked errors/adapters.md#3',
        'undefined:undefined: Showcase adapter "throwing" failed to check the host repository: check broke',
        'undefined:undefined: Showcase adapter "throwing" failed to close: close broke',
        // The included files, on disk
        'errors/keys.md:6: Included file "errors/missing.css" not found',
        'errors/keys.md:8: Included file "errors/Existing.txt" not found; did you mean "errors/existing.txt"? (included paths are matched exactly)',
        'errors/keys.md:10: Included file "errors/folder" is a folder',
      ]);
      expect(result.issues.filter((issue) => issue.severity === 'warning').map(({ message }) => message)).toEqual([
        'Showcase adapter "needy": checked errors/adapters.md#3',
      ]);
    });

    it('Loads every custom showcase adapter, used or not, reporting those that fail', async () => {
      const result = await check(_fixture('showcase-adapters'), { trust: true });
      expect(result.passed).toBe(false);
      expect(result.issues.map(({ path, message }) => `${path}: ${message}`)).toEqual([
        'showroom.json: Custom showcase adapter "html": the name is taken by a built-in showcase adapter',
        'showroom.json: Custom showcase adapter "react": the name is taken by a built-in showcase adapter',
        'showroom.json: Custom showcase adapter "Bad_Name": invalid name: use lower-case letters, digits and "-", starting with a letter',
        'showroom.json: Custom showcase adapter "outside": "../outside.js" is outside the host repository',
        'showroom.json: Custom showcase adapter "missing": "./adapters/missing.js" not found',
        'showroom.json: Custom showcase adapter "typescript": "./adapters/adapter.ts" must be a .js or .mjs file',
        'showroom.json: Custom showcase adapter "folder": "./adapters" must be a .js or .mjs file',
        'showroom.json: Custom showcase adapter "no-default": "./adapters/no-default.js" must have a default export: a function returning an object implementing the showcase adapter interface',
        'showroom.json: Custom showcase adapter "incomplete": "./adapters/incomplete.js"\'s default export must return an object implementing the showcase adapter interface; check "build", "check"',
        'showroom.json: Custom showcase adapter "throws": "./adapters/throws.js" failed to load: broken on purpose',
      ]);
    });

    it("Gives each showcase its views: the marker's, or showroom.json's default for its showcase adapter, or the showcase adapter's own", async () => {
      // The showcase-views fixture sets html's and the custom bare showcase adapter's defaults in showroom.json; the custom plain one declares its own
      const { passed, issues, host } = await check(_fixture('showcase-views'), { trust: true });
      expect({ passed, issues }).toEqual({ passed: true, issues: [] });
      expect(host!.showcases.map(({ adapter, views }) => `${adapter}: ${views.map(getViewName).join(',')}`)).toEqual([
        'html: source,demo',
        'html: console',
        'ts: source,console',
        'plain: source',
        'bare: markdown',
        'bare: demo,console',
        // The inline links: none by default, whatever showroom.json says for html; or their markers' views
        'html: none',
        'html: demo',
        'html: source,console',
        'html: none',
      ]);
      expect(host!.virtualFiles.filter(({ named }) => named).map(({ path, views }) => `${path}: ${views!.map(getViewName).join(',')}`)).toEqual([
        'notes.css: source',
        'shown.css: markdown',
        'hidden.css: none',
      ]);
    });

    it('Reports every misused view, and default views for a showcase adapter there is not', async () => {
      // The showcase-views-errors fixture: one showcase per rule, and showroom.json naming an unknown showcase adapter and giving html "none"; its
      // inline link with "none" and included files is no error (line 21), as the showcase sidebar shows its tabs
      const result = await check(_fixture('showcase-views-errors'), { trust: true });
      expect(result.passed).toBe(false);
      expect(result.issues.map(({ path, line, message }) => `${path}${line ? `:${line}` : ''}: ${message}`)).toEqual([
        'README.md:5: Unknown view "Demo"; the views are: markdown, source, demo, console, none, in showcase marker "showcase view=Demo"',
        'README.md:9: The view "none" can\'t be combined with other views, in showcase marker "showcase view=none,demo"',
        'README.md:23: A virtual file with no showcase adapter is never built, so it can\'t have the view "demo"; its views are source, markdown and none',
        'showroom.json: "showcaseViews" names "nowhere", which is neither a built-in showcase adapter nor one of "customShowcaseAdapters"',
        'README.md:13: A showcase shown with the view "none" can\'t have "include=", as nothing would show its tabs',
        'README.md:17: A showcase shown with the view "none" can\'t have "include=", as nothing would show its tabs',
      ]);
    });

    it('Reports the overlay key where no demo view shows the showcase frame', async () => {
      // The showcase-overlays fixture: overlay on a code block showcase, a linked showcase shown as a block and an inline one with a demo view
      // pass (README.md); an inline one with no views (no defaults), a showcase whose view= has no demo, a ts showcase (whose default views have no
      // demo) and a virtual file with no showcase adapter fail (errors.md; D912, D925 in .workflow/SPEC-S19-overlays.md)
      const result = await check(_fixture('showcase-overlays'), { trust: false });
      expect(result.issues.filter(({ severity }) => severity === 'error').map(({ path, line, message }) => `${path}:${line}: ${message}`)).toEqual([
        'errors.md:15: A virtual file with no showcase adapter has no showcase frame, so it can\'t have the key "overlay"',
        'errors.md:5: A showcase without the view "demo" can\'t have "overlay", as nothing shows its showcase frame (its views: none)',
        'errors.md:7: A showcase without the view "demo" can\'t have "overlay", as nothing shows its showcase frame (its views: source, console)',
        'errors.md:11: A showcase without the view "demo" can\'t have "overlay", as nothing shows its showcase frame (its views: source, console)',
      ]);
    });

    it("Resolves each showcase's overlay setting: its marker's, else showroom.json's, else auto", async () => {
      // See D1052 (SPEC-S19-overlays.md), D1056 and D1069 (PLAN-P35-overlay-setting.md); without the key, none
      const scratch = await copyFixture('showcase-overlays');
      try {
        await rm(join(scratch.path, 'errors.md'));
        const overlays = async () => {
          const result = await check(scratch.path, { trust: false });
          expect(result.issues.filter(({ severity }) => severity === 'error')).toEqual([]);
          return result.host!.showcases.map((showcase) => ('overlay' in showcase ? showcase.overlay : 'none'));
        };
        expect(await overlays()).toEqual(['.popover-container', 'all', 'auto', '.pane', 'none']);
        await writeFile(
          join(scratch.path, 'showroom.json'),
          JSON.stringify({ stack: 'typescript', project: { sourceRoot: '.', documentation: ['errors.md'] } }),
        );
        expect(await overlays()).toEqual(['auto', 'all', 'auto', '.pane', 'none']);
      } finally {
        await scratch.remove();
      }
    });
  });

  describe('Trust', () => {
    // Whether the host repository's code runs (D740, D748, D749 and D756 in .workflow/): on a canary host repository whose custom showcase
    // adapter, `sass` package and PostCSS configuration record that they ran, and on the showcases fixture, without trust, with it, and with a
    // function deciding it.

    it("Runs nothing of the host repository without trust, and reports its showcases' views as resolved", async () => {
      const host = await createCanaryHost();
      try {
        for (const options of [{}, { trust: false }, { showcases: true }]) {
          const result = await check(host.path, options);
          expect(result).toMatchObject({ passed: true, trusted: false });
          // The custom showcase adapter's showcase gets the views of its marker, else showcaseViews', else demo (D754)
          expect(result.host?.showcases.map(({ adapter, views }) => [adapter, views.map(getViewName)])).toEqual([
            ['ts', ['source', 'console']],
            ['html', ['demo']],
            ['canary', ['demo']],
          ]);
        }
        expect([host.ran('adapter'), host.ran('sass'), host.ran('postcss')]).toEqual([false, false, false]);
        // The canary itself works
        expect((await check(host.path, { trust: true })).trusted).toBe(true);
        expect(host.ran('adapter')).toBe(true);
      } finally {
        await host.remove();
      }
    });

    it('Warns by showcase adapter in a plain check, and about the showcases not built otherwise', async () => {
      const host = await createCanaryHost();
      try {
        expect((await check(host.path)).issues).toEqual([
          { severity: 'warning', message: `Custom showcase adapter "canary" not loaded, as the host repository isn't trusted (1 showcase)` },
          { severity: 'warning', message: `Showcase adapter "ts": its host check didn't run, as the host repository isn't trusted (1 showcase)` },
        ]);
        const built = [
          { severity: 'warning', message: `3 showcases not built, as the host repository isn't trusted; they are shown as their source` },
          { severity: 'warning', message: `Custom showcase adapters not loaded, as the host repository isn't trusted: "canary"` },
        ];
        expect((await check(host.path, { showcases: true })).issues).toEqual(built);
        // serve and build report them as not built, as they build the showcases themselves
        expect((await checkHost(host.path, {}, 'build')).issues).toEqual(built);
      } finally {
        await host.remove();
      }
    });

    it('Asks a function once, before anything of the host repository runs, with what would run, and follows its answer', async () => {
      const host = await createCanaryHost();
      try {
        const requests: TrustRequest[] = [];
        const ran: boolean[] = [];
        const ask = (answer: boolean) => async (request: TrustRequest) => {
          requests.push(request);
          ran.push(host.ran('adapter'));
          return answer;
        };
        expect((await check(host.path, { trust: ask(false) })).trusted).toBe(false);
        expect(host.ran('adapter')).toBe(false);
        expect((await check(host.path, { trust: ask(true), showcases: false })).trusted).toBe(true);
        expect(host.ran('adapter')).toBe(true);
        // Asked once per check, each time before the custom showcase adapter loaded (D722)
        expect(ran).toEqual([false, false]);
        const real = await realpath(host.path);
        expect(requests[0]).toEqual({
          customShowcaseAdapters: [{ name: 'canary', path: join(real, 'canary.js') }],
          tools: expect.arrayContaining([{ name: 'sass', path: join(real, 'node_modules', 'sass') }]),
          executables: [],
          showcases: 3,
          recorded: 0,
        });
        expect(requests[0].tools.map(({ name }) => name)).toEqual(['sass', 'typescript']);
      } finally {
        await host.remove();
      }
    });

    it('Asks only when the host repository has a showcase, or lists a custom showcase adapter', async () => {
      let asked = 0;
      const ask = async () => (asked++, true);
      expect(await check(_fixture('minimal'), { trust: ask })).toMatchObject({ passed: true, trusted: false });
      expect(asked).toBe(0);
      // An html showcase alone is something to trust too (D756)
      expect((await check(_fixture('links'), { trust: ask })).trusted).toBe(true);
      expect(asked).toBe(1);
      // trust: true is trusted whatever there is
      expect((await check(_fixture('minimal'), { trust: true })).trusted).toBe(true);
    });

    it('Runs without trust when the function rejects', async () => {
      const host = await createCanaryHost();
      try {
        expect((await check(host.path, { trust: () => Promise.reject(new Error('Interrupted')) })).trusted).toBe(false);
        expect(host.ran('adapter')).toBe(false);
      } finally {
        await host.remove();
      }
    });
  });

  describe('Links', () => {
    // The links fixture: working and broken links, in Markdown documentation files and a plain text one, with an ignored folder.

    it('Warns about every broken relative link, without failing', async () => {
      // Absolute URLs, fragments, linked showcases, ignored files and plain text documentation files are not warned about; images are
      const result = await check(_fixture('links'));
      expect(result.passed).toBe(true);
      expect(result.issues).toEqual([
        { severity: 'warning', message: 'Broken link "docs/missing.md": nothing at "docs/missing.md"', path: 'README.md', line: 7 },
        { severity: 'warning', message: 'Broken link "../outside.md": it leads outside the host repository', path: 'README.md', line: 7 },
        { severity: 'warning', message: `Broken link "%E0%A4%A.md": it can't be URL-decoded`, path: 'README.md', line: 7 },
        { severity: 'warning', message: 'Broken image "./missing.png": nothing at "missing.png"', path: 'README.md', line: 9 },
        { severity: 'warning', message: 'Broken link "./docs/missing-reference.md": nothing at "docs/missing-reference.md"', path: 'README.md', line: 12 },
        { severity: 'warning', message: 'Broken link "./sub/nowhere.md": nothing at "docs/sub/nowhere.md"', path: 'docs/guide.md', line: 3 },
      ]);
    });
  });

  describe('Linked files', () => {
    // The linked-files fixture: text, code, extensionless, binary (linked and shown as an image) and ignored files, a linked showcase's entry point,
    // and links that name no linked file (a documentation file, folders, a missing file, the output folder, an absolute URL); scratch copies of it
    // for a symbolic link leading outside the host repository, and a text file over the showcase sidebar's limit.

    it('Collects the linked files, once each, ignored or not, sorted by path', async () => {
      const result = await check(_fixture('linked-files'));
      expect(result.passed).toBe(true);
      expect(result.host?.linkedFiles).toEqual([
        { path: 'Makefile', size: 19, text: true },
        { path: 'assets/logo.png', size: 70, text: false },
        { path: 'demo/demo.html', size: 12, text: true },
        { path: 'notes.txt', size: 22, text: true },
        { path: 'src/index.ts', size: 75, text: true },
        { path: 'vendor/data.json', size: 22, text: true },
      ]);
    });

    it('Warns about a link into the output folder, and leaves it out', async () => {
      const result = await check(_fixture('linked-files'));
      expect(result.issues).toEqual([
        { severity: 'warning', message: 'Broken link "missing.txt": nothing at "missing.txt"', path: 'README.md', line: 9 },
        {
          severity: 'warning',
          message: 'Linked file "out/stale.txt" is in the output folder, which `showroom build` empties; it isn\'t copied into the showroom',
          path: 'README.md',
          line: 9,
        },
      ]);
    });

    it('Warns about a linked file whose real path is outside the host repository, and leaves it out', async () => {
      const host = await copyFixture('linked-files');
      const outside = await createScratchFolder('outside-');
      try {
        await writeFile(join(outside.path, 'secret.txt'), 'Outside\n');
        await symlink(join(outside.path, 'secret.txt'), join(host.path, 'outside.txt'));
        await writeFile(join(host.path, 'docs', 'README.md'), '# Guide\n\n[outside](../outside.txt)\n');
        const result = await check(host.path);
        expect(result.host?.linkedFiles.map(({ path }) => path)).not.toContain('outside.txt');
        expect(result.issues).toContainEqual({
          severity: 'warning',
          message: 'Linked file "outside.txt" is outside the host repository (through a symbolic link); it isn\'t copied into the showroom',
          path: 'docs/README.md',
          line: 3,
        });
      } finally {
        await host.remove();
        await outside.remove();
      }
    });

    it('Fails on an included file in the output folder, or outside the host repository, instead of warning about its link', async () => {
      // An included file's guards are errors (D378), where a link's are warnings; a file both linked and included gets only the errors
      const host = await copyFixture('linked-files');
      const outside = await createScratchFolder('outside-');
      try {
        await writeFile(join(outside.path, 'secret.txt'), 'Outside\n');
        await symlink(join(outside.path, 'secret.txt'), join(host.path, 'outside.txt'));
        await writeFile(
          join(host.path, 'docs', 'README.md'),
          '# Guide\n\n[A showcase](../demo/demo.html "showcase=x include=../out/stale.txt,../outside.txt")\n',
        );
        const result = await check(host.path);
        expect(result.passed).toBe(false);
        expect(result.issues.filter(({ path }) => path === 'docs/README.md')).toEqual([
          {
            severity: 'error',
            message: 'Unknown showcase adapter "x"; the showcase adapters are: angular, cs, html, jsonschema, react, ts',
            path: 'docs/README.md',
            line: 3,
          },
          {
            severity: 'error',
            message: 'Included file "out/stale.txt" is in the output folder, which `showroom build` empties',
            path: 'docs/README.md',
            line: 3,
          },
          {
            severity: 'error',
            message: 'Included file "outside.txt" is outside the host repository (through a symbolic link)',
            path: 'docs/README.md',
            line: 3,
          },
        ]);
        expect(result.issues.map(({ message }) => message)).not.toContainEqual(expect.stringMatching(/^Linked file "out\/stale.txt"/));
      } finally {
        await host.remove();
        await outside.remove();
      }
    });

    it("Marks a text file over the showcase sidebar's limit as not text", async () => {
      const host = await copyFixture('linked-files');
      try {
        await writeFile(join(host.path, 'notes.txt'), 'a'.repeat(LINKED_FILE_SIDEBAR_LIMIT + 1));
        await writeFile(join(host.path, 'src', 'index.ts'), 'a'.repeat(LINKED_FILE_SIDEBAR_LIMIT));
        const linkedFiles = (await check(host.path)).host?.linkedFiles;
        expect(linkedFiles).toContainEqual({ path: 'notes.txt', size: LINKED_FILE_SIDEBAR_LIMIT + 1, text: false });
        expect(linkedFiles).toContainEqual({ path: 'src/index.ts', size: LINKED_FILE_SIDEBAR_LIMIT, text: true });
      } finally {
        await host.remove();
      }
    });
  });

  describe('Styling', () => {
    // showroom.json's styling (D1267 in PLAN-P43-styling.md): carried in the host information, its logo's and favicon's paths resolved from the root
    // and their files collected as linked files, on the styling fixture; each path error on styling-errors (outside the root, another case, the
    // output folder) and on scratch copies of it (a missing file, a folder, a documentation file, a symbolic link leading outside).

    it('Carries the styling, its images resolved from the root and collected as linked files, once each', async () => {
      const result = await check(_fixture('styling'));
      expect(result.issues).toEqual([]);
      expect(result.host?.styling).toEqual({
        navigationWidth: 'calc(18rem + 2vw)',
        contentMaxWidth: 'none',
        accentColor: '#8a3ffc',
        logo: { light: 'assets/logo-light.svg', dark: 'assets/logo-dark.svg' },
        favicon: 'assets/favicon.svg',
        defaultTheme: 'dark',
      });
      expect(result.host?.linkedFiles.map(({ path }) => path)).toEqual(['assets/favicon.svg', 'assets/logo-dark.svg', 'assets/logo-light.svg']);
    });

    it('Carries no styling without one', async () => {
      const result = await check(_fixture('minimal'));
      expect(result.host).not.toHaveProperty('styling');
    });

    it('Fails on images outside the host repository, in another case, or in the output folder, at showroom.json', async () => {
      const result = await check(_fixture('styling-errors'));
      expect(result.passed).toBe(false);
      expect(result.issues).toEqual([
        { severity: 'error', message: '"styling": "logo": "../outside.svg" is outside the host repository', path: 'showroom.json' },
        {
          severity: 'error',
          message: '"styling": "logo": "assets/Logo.svg" not found; did you mean "assets/logo.svg"? (paths are matched exactly)',
          path: 'showroom.json',
        },
        {
          severity: 'error',
          message: '"styling": "favicon": "out/favicon.svg" is in the output folder, which `showroom build` empties',
          path: 'showroom.json',
        },
      ]);
    });

    it('Fails on a missing image, a folder, a documentation file, and an image whose real path is outside the host repository', async () => {
      const host = await copyFixture('styling-errors');
      const outside = await createScratchFolder('outside-');
      try {
        await writeFile(join(outside.path, 'secret.svg'), '<svg/>');
        await symlink(join(outside.path, 'secret.svg'), join(host.path, 'outside.svg'));
        const write = (styling: unknown) => writeFile(join(host.path, 'showroom.json'), JSON.stringify({ stack: 'typescript', outDir: 'out', styling }));
        await write({ logo: { light: 'missing.svg', dark: 'assets' }, favicon: 'outside.svg' });
        expect((await check(host.path)).issues).toEqual([
          { severity: 'error', message: '"styling": "logo": "missing.svg" not found', path: 'showroom.json' },
          { severity: 'error', message: '"styling": "logo": "assets" is a folder', path: 'showroom.json' },
          { severity: 'error', message: '"styling": "favicon": "outside.svg" is outside the host repository (through a symbolic link)', path: 'showroom.json' },
        ]);
        await write({ logo: { light: 'README.md', dark: 'assets/' } });
        expect((await check(host.path)).issues).toEqual([
          { severity: 'error', message: '"styling": "logo": "README.md" is a documentation file', path: 'showroom.json' },
          { severity: 'error', message: '"styling": "logo": "assets/" is a folder', path: 'showroom.json' },
        ]);
      } finally {
        await host.remove();
        await outside.remove();
      }
    });
  });

  describe('Narrow breakpoint', () => {
    // contentMinWidth's warnings (D1322 in PLAN-P45-narrow-breakpoint.md) on a scratch copy of the styling fixture, rewriting its showroom.json for
    // each case: none where the breakpoint is derived, and where the widths aren't compared.

    /**
     * Checks a scratch copy of the styling fixture with a styling of its own
     * @param styling The styling written into its showroom.json
     * @returns The check's issues and the carried styling
     */
    async function _checkWith(styling: Record<string, string>) {
      const host = await copyFixture('styling');
      try {
        await writeFile(join(host.path, 'showroom.json'), JSON.stringify({ stack: 'typescript', styling }));
        const result = await check(host.path);
        return { issues: result.issues, styling: result.host?.styling };
      } finally {
        await host.remove();
      }
    }

    it("Carries the content's minimum width, with no warning where the breakpoint is derived", async () => {
      expect(await _checkWith({ contentMinWidth: '400px' })).toEqual({ issues: [], styling: { contentMinWidth: '400px' } });
      expect((await _checkWith({ navigationWidth: '20rem', contentMinWidth: '30em', contentMaxWidth: '60em' })).issues).toEqual([]);
    });

    it("Warns of a Navigation width a media query can't take", async () => {
      expect((await _checkWith({ navigationWidth: 'calc(18rem + 2vw)', contentMinWidth: '400px' })).issues).toEqual([
        {
          severity: 'warning',
          message:
            '"styling": "contentMinWidth" can\'t be applied: "navigationWidth" "calc(18rem + 2vw)" is not a number followed by "px", "em" or "rem", so the Narrow layout\'s breakpoint stays 768px',
          path: 'showroom.json',
        },
      ]);
      // Without a content's minimum width, the Navigation's width is never judged
      expect((await _checkWith({ navigationWidth: 'calc(18rem + 2vw)' })).issues).toEqual([]);
    });

    it("Warns of a content's minimum width larger than its maximum width in the same unit only", async () => {
      expect((await _checkWith({ contentMinWidth: '70rem', contentMaxWidth: '60rem' })).issues).toEqual([
        {
          severity: 'warning',
          message:
            '"styling": "contentMinWidth" "70rem" is larger than "contentMaxWidth" "60rem": the content stays at most "60rem" wide, and the Navigation moves into the overlay drawer earlier than needed',
          path: 'showroom.json',
        },
      ]);
      for (const contentMaxWidth of ['700px', '70rem', 'none', 'calc(50rem + 10px)', '50em']) {
        expect((await _checkWith({ contentMinWidth: '70rem', contentMaxWidth })).issues).toEqual([]);
      }
    });
  });

  describe('Embedded pages', () => {
    // Embeds resolved and checked on the embeds fixture (a page embedding Markdown files, one with a showcase, a link, an image and an embed of its
    // own, a folder's README, and the home page embedding a non-Markdown file; a navigation listing an anchor into an embedded page, and a pattern
    // over embedded files) and the embeds-errors fixture (every error, and the clash warning) (D1293, D1296, D1297, D1303 in PLAN-P44-embedded-pages.md).

    it("Gives each documentation file its embeds, as found, by the link's line and offset", async () => {
      const { passed, host } = await check(_fixture('embeds'));
      expect(passed).toBe(true);
      const embeds = Object.fromEntries(host!.documentation.filter((file) => file.embeds).map(({ path, embeds }) => [path, embeds]));
      expect(embeds).toEqual({
        'README.md': [{ path: 'LICENSE', line: 5, offset: 54 }],
        'docs/any.md': [
          { path: 'docs/parts/a.md', line: 1, offset: 0 },
          { path: 'docs/parts/b.md', line: 5, offset: 54 },
          { path: 'docs/guide/README.md', line: 7, offset: 84 },
        ],
        'docs/parts/b.md': [{ path: 'docs/c.md', line: 5, offset: 22 }],
      });
      // An embedded page's showcase is its own, found once
      expect(host!.showcases.map(({ id }) => id)).toEqual(['docs/parts/a.md#1']);
    });

    it("Checks the navigation's anchors against the embedded pages' ids, and lists embedded pages only a listed page embeds", async () => {
      const { host, issues } = await check(_fixture('embeds'));
      expect(host!.navigation![2]).toEqual({ kind: 'page', label: "Part B's install", path: 'docs/any.md', anchor: 'embed-docs-parts-b-md-install' });
      // A pattern still lists an embedded page (D1288); docs/parts/b.md, which no item lists, counts as listed as a listed page embeds it, but
      // docs/c.md, embedded only by it, doesn't (D1303)
      expect(host!.navigation![3]).toMatchObject({ kind: 'group', items: [{ path: 'docs/parts/a.md' }] });
      expect(issues).toEqual([
        { severity: 'warning', message: 'Not listed in showroom.json\'s "navigation", so the navigation leaves it out', path: 'docs/c.md' },
      ]);
    });

    it("Reports an embed's errors, and a heading id given twice", async () => {
      const { passed, issues } = await check(_fixture('embeds-errors'));
      expect(passed).toBe(false);
      const at = (line: number, severity: 'error' | 'warning', message: string) => ({ severity, message, path: 'README.md', line });
      expect(issues).toEqual([
        at(21, 'error', "An embedded page's link must be alone in its paragraph"),
        at(23, 'error', 'An embedded page\'s link must be titled "embed" alone, not "embed block"'),
        at(5, 'error', 'Embedded page "missing.md" is no documentation file'),
        at(7, 'error', 'Embedded page "notes.txt" is no documentation file'),
        at(9, 'error', "A documentation file can't embed itself"),
        at(13, 'error', 'Embedded page "docs/a.md" is embedded twice in this file'),
        at(17, 'error', 'Embedded pages "docs/a-b.md" and "docs/a/b.md" give their heading ids the same prefix, "embed-docs-a-b-md-"; rename one of them'),
        at(
          19,
          'warning',
          'Heading id "embed-docs-h-md-x" is given twice on this page, by a heading of its own and by embedded page "docs/h.md"; links to it lead to the first',
        ),
      ]);
    });
  });

  describe('Navigation', () => {
    // showroom.json's navigation, resolved on the navigation fixture (pages, an anchor, a URL, nested groups, a group's collapsed passed down and
    // overridden, a group's page by its folder, labelling it, a pattern skipping files listed explicitly, the home page, a file left out) and judged
    // on the navigation-errors fixture (every error and warning, a group's page's among them).

    it('Resolves the navigation into the host information', async () => {
      const { passed, host } = await check(_fixture('navigation'));
      expect(passed).toBe(true);
      expect(host?.navigation).toEqual([
        { kind: 'page', label: 'Navigation host', path: '' },
        {
          kind: 'group',
          label: 'Guide',
          items: [
            { kind: 'page', label: 'The guide', path: 'docs/guide.md' },
            { kind: 'page', label: 'API', path: 'docs/api.md', anchor: 'api-reference' },
          ],
        },
        {
          kind: 'group',
          label: 'Examples',
          collapsed: true,
          items: [
            { kind: 'page', label: 'Three first', path: 'examples/three/README.md' },
            {
              kind: 'group',
              label: 'One',
              collapsed: true,
              items: [{ kind: 'page', label: 'Two', path: 'examples/two/README.md' }],
              page: { path: 'examples/one/README.md' },
            },
            { kind: 'group', label: 'More', items: [{ kind: 'page', label: 'LICENSE', path: 'LICENSE' }] },
          ],
        },
        { kind: 'page', label: 'Contributing', path: 'CONTRIBUTING.md' },
        { kind: 'url', label: 'npm', url: 'https://www.npmjs.com/package/navigation-host' },
      ]);
    });

    it('Gives each Markdown documentation file its first heading', async () => {
      const { host } = await check(_fixture('navigation'));
      // docs/api.md's first heading is a second-level one, and LICENSE isn't Markdown
      expect(Object.fromEntries(host!.documentation.map(({ path, heading }) => [path, heading]))).toMatchObject({
        'docs/api.md': 'API reference',
        'docs/guide.md': 'The guide',
        LICENSE: undefined,
      });
    });

    it('Warns about the documentation files the navigation leaves out', async () => {
      const { issues } = await check(_fixture('navigation'));
      expect(issues).toEqual([
        { severity: 'warning', message: 'Not listed in showroom.json\'s "navigation", so the navigation leaves it out', path: 'notes/hidden.md' },
      ]);
    });

    it('Leaves the navigation out of the host information without one', async () => {
      const { host } = await check(_fixture('minimal'));
      expect(host).not.toHaveProperty('navigation');
    });

    it("Reports the navigation's errors and warnings", async () => {
      const { passed, issues } = await check(_fixture('navigation-errors'));
      expect(passed).toBe(false);
      const left = 'Not listed in showroom.json\'s "navigation", so the navigation leaves it out';
      const unmatched = "matches no documentation file the navigation doesn't already list";
      expect(issues).toEqual([
        { severity: 'error', message: '"navigation" item 1: "docs/missing.md" is not a documentation file', path: 'showroom.json' },
        { severity: 'warning', message: '"navigation" item 2: "docs/a.md" has no heading "#nowhere"', path: 'showroom.json' },
        { severity: 'warning', message: `"navigation" item 4: "guides/*.md" ${unmatched}`, path: 'showroom.json' },
        { severity: 'warning', message: `"navigation" item 5.1: "docs/a*.md" ${unmatched}`, path: 'showroom.json' },
        { severity: 'warning', message: '"navigation" item 6: "/" has no heading "#usage"', path: 'showroom.json' },
        { severity: 'warning', message: '"navigation" item 7: "docs/a.md" is listed more than once', path: 'showroom.json' },
        { severity: 'error', message: '"navigation" item 8: "docs/missing.md" is not a documentation file', path: 'showroom.json' },
        { severity: 'warning', message: `"navigation" item 8.1: "nothing/*" ${unmatched}`, path: 'showroom.json' },
        { severity: 'warning', message: '"navigation" item 9: "docs/b.md" has no heading "#nowhere"', path: 'showroom.json' },
        { severity: 'warning', message: `"navigation" item 9.1: "docs/b*.md" ${unmatched}`, path: 'showroom.json' },
        { severity: 'warning', message: left, path: 'LICENSE' },
      ]);
    });
  });

  describe('Recorded showcases', () => {
    // Checks scratch copies of the `showcase-recorded` fixture, whose custom showcase adapter `node-run` records its showcases (PLAN-P20 D769,
    // D790 C3, C20), trusted, so it loads; without building them.

    it('Passes the fixture, giving the host check the configured project and stack', async () => {
      const result = await check(fileURLToPath(new URL('../../../test/fixtures/showcase-recorded', import.meta.url)), { trust: true });
      expect(result.passed).toBe(true);
      expect(result.issues).toEqual([
        { severity: 'warning', message: 'Showcase adapter "node-run": 11 showcases, stack typescript, project showcase-recorded-host' },
      ]);
      expect(result.host!.showcases[0].views).toEqual([{ kind: 'source', path: result.host!.showcases[0].entry }, 'console']);
    });

    it('Refuses the view "demo" on a recorded showcase, by its marker or showroom.json\'s "showcaseViews"', async () => {
      const scratch = await copyFixture('showcase-recorded');
      try {
        await writeFile(join(scratch.path, 'errors', 'demo.md'), "# Demo\n\n```mjs showcase=node-run view=demo\nconsole.log('x');\n```\n");
        const marker = await check(scratch.path, { trust: true });
        expect(marker.issues).toContainEqual({
          severity: 'error',
          message: 'Showcase adapter "node-run" records its showcases, which have no showcase frame: they can\'t have the view "demo"',
          path: 'errors/demo.md',
          line: 3,
        });
        // Without trust, the custom showcase adapter isn't loaded, so nobody knows it records (D732)
        expect((await check(scratch.path, { trust: false })).issues.filter((issue) => issue.severity === 'error')).toEqual([]);
        await writeFile(join(scratch.path, 'errors', 'demo.md'), '# Demo\n');
        const configuration = JSON.parse(await readFile(join(scratch.path, 'showroom.json'), 'utf8'));
        await writeFile(join(scratch.path, 'showroom.json'), JSON.stringify({ ...configuration, showcaseViews: { 'node-run': ['console', 'demo'] } }));
        expect((await check(scratch.path, { trust: true })).issues).toContainEqual({
          severity: 'error',
          message: '"showcaseViews" gives "node-run" the view "demo", but it records its showcases, which have no showcase frame',
          path: 'showroom.json',
        });
      } finally {
        await scratch.remove();
      }
    });

    it('Refuses a recorded custom showcase adapter without its default views, or with invalid declarations', async () => {
      const scratch = await copyFixture('showcase-recorded');
      try {
        const adapter = join(scratch.path, 'adapters', 'node-run.js');
        const source = await readFile(adapter, 'utf8');
        await writeFile(adapter, source.replace("defaultViews: ['source', 'console'],", ''));
        expect((await check(scratch.path, { trust: true })).issues).toContainEqual({
          severity: 'error',
          message:
            'Custom showcase adapter "node-run": "./adapters/node-run.js"\'s showcase adapter records its showcases, so it must declare "defaultViews", ' +
            'without "demo" (its showcases have no showcase frame)',
          path: 'showroom.json',
        });
      } finally {
        await scratch.remove();
      }
    });
  });

  describe('Source excerpts', () => {
    // Source views naming other files and excerpts (S20, P32.1), removals among them (P34): resolved on the showcase-excerpts fixture (every form) and the
    // showcase-excerpts-errors one (every resolution error, each at its marker's line), and on scratch copies for the files check never reads.

    /**
     * Gets a showcase's or virtual file's views, written as `<path>#<selectors>:<lines>` for an excerpt, `<path>` for a plain source view
     * @param views The views
     * @returns The views, as text
     */
    const _written = (views: readonly ShowcaseView[] = []) =>
      views.map((view) =>
        isSourceView(view)
          ? `${view.path}${view.excerpt ? `#${view.excerpt.selectors}:${view.excerpt.lines.map(({ from, to }) => `${from}-${to}`).join(',')}` : ''}`
          : view,
      );

    it('Resolves the lines of every excerpt, and includes the files the views name', async () => {
      const { passed, issues, host } = await check(_fixture('showcase-excerpts'), { trust: true });
      expect({ passed, issues }).toEqual({ passed: true, issues: [] });
      expect(host!.showcases.map(({ views }) => _written(views))).toEqual([
        ['README.showcase-1.html#L1+setup:1-1,3-5', 'demo'],
        ['demo/page.html#body:7-10', 'demo/lib.js#setup+L12:3-4,12-12', 'demo/styles.css#theme:2-4', 'demo/lib.js', 'demo'],
        ['demo/lib.js#theme-helpers:8-10'],
        ['demo/notes.txt#L2:2-2', 'demo'],
        ['widget.js#make:2-2', 'demo'],
        ['docs/guide.md#L1+L3:1-1,3-3', 'demo'],
        // D1027, D1028: the whole file, a region removed with its start and end lines, a line added back; a line and a region next to it removed
        ['demo/lib.js#!theme-helpers+L9:1-6,9-9,12-12', 'demo'],
        ['demo/lib.js#!L1+!setup:6-12', 'demo'],
      ]);
      // Each file once, after include='s, a file include= lists keeping its place (D978, D991, D1001)
      expect(host!.showcases.map(({ include, tabs }) => ({ include, tabs }))).toEqual([
        { include: [], tabs: [{ kind: 'source' }] },
        {
          include: ['demo/lib.js', 'demo/styles.css'],
          tabs: [{ kind: 'source' }, { kind: 'file', path: 'demo/lib.js' }, { kind: 'file', path: 'demo/styles.css' }],
        },
        { include: ['demo/lib.js'], tabs: [{ kind: 'source' }, { kind: 'file', path: 'demo/lib.js' }] },
        { include: ['demo/notes.txt'], tabs: [{ kind: 'source' }, { kind: 'file', path: 'demo/notes.txt' }, { kind: 'markdown' }] },
        { include: ['widget.js'], tabs: [{ kind: 'source' }, { kind: 'file', path: 'widget.js' }] },
        { include: ['docs/guide.md'], tabs: [{ kind: 'source' }, { kind: 'file', path: 'docs/guide.md' }] },
        { include: ['demo/lib.js'], tabs: [{ kind: 'source' }, { kind: 'file', path: 'demo/lib.js' }] },
        { include: ['demo/lib.js'], tabs: [{ kind: 'source' }, { kind: 'file', path: 'demo/lib.js' }] },
      ]);
      expect(host!.virtualFiles.filter(({ named }) => named).map(({ path, views }) => [path, _written(views)])).toEqual([
        ['notes.css', ['notes.css#theme:2-4', 'markdown']],
        ['widget.js', ['widget.js']],
      ]);
      expect(host!.linkedFiles.map(({ path }) => path)).toEqual(['demo/lib.js', 'demo/notes.txt', 'demo/page.html', 'demo/styles.css']);
    });

    it('Resolves excerpts without trust, as reading files runs nothing of the host repository', async () => {
      const { host } = await check(_fixture('showcase-excerpts'));
      expect(_written(host!.showcases[1].views)[1]).toBe('demo/lib.js#setup+L12:3-4,12-12');
    });

    it("Reports each excerpt that can't be resolved at its marker's line, a file whose failure is reported already once", async () => {
      const { passed, issues, host } = await check(_fixture('showcase-excerpts-errors'), { trust: true });
      expect(passed).toBe(false);
      expect(host).toBeUndefined();
      expect(issues.map(({ path, line, message }) => `${path}:${line}: ${message}`)).toEqual([
        'README.md:65: Line range "L0" names line 0; lines are numbered from 1 in "source#L0", in showcase marker "showcase view=source#L0,demo"',
        // D991: the html showcase adapter refuses a named file outside its entry point's folder, as it does an included one
        'docs/outside.md:5: The html showcase adapter can\'t include "lib.js": it must be inside the entry point\'s folder ("docs")',
        'README.md:59: Included file "missing.js" not found',
        'README.md:5: The view "source:lib.js#L99" picks no lines of "lib.js": line 99 is past the file\'s end (8 lines)',
        'README.md:11: The view "source:lib.js#missing" picks no lines of "lib.js": no region is named "missing"',
        'README.md:17: The view "source:lib.js#empty" picks no lines of "lib.js": the region "empty" at line 7 is empty',
        'README.md:23: The view "source:lib.js#a+!b" picks no lines of "lib.js": "!b" removes no line the excerpt shows',
        'README.md:29: The view "source:lib.js#a+L2" picks no lines of "lib.js": "L2" adds no line the excerpt doesn\'t show already',
        'README.md:35: The view "source:twice.js#same" picks no lines of "twice.js": 2 regions are named "same", at lines 1, 4',
        'README.md:41: The view "source:unbalanced.js#open" picks no lines of "unbalanced.js": the region started at line 1 has no end, so its regions can\'t be told apart',
        'README.md:47: The view "source:stray.js#a" picks no lines of "stray.js": the region end at line 4 has no start, so its regions can\'t be told apart',
        'README.md:53: The view "source:image.gif#L1" shows an excerpt of "image.gif", which isn\'t text or is larger than 1 MB, so the showroom can\'t show it',
        'README.md:71: The view "source#L2" picks no lines of "README.showcase-11.html": line 2 is past the file\'s end (1 line)',
        'README.md:77: The view "source:lib.js#a+!a" picks no lines of "lib.js": the selectors leave no line to show',
      ]);
    });

    it("Refuses an excerpt of a text file over the showcase sidebar's limit, but shows it whole", async () => {
      const host = await copyFixture('showcase-excerpts');
      try {
        await writeFile(join(host.path, 'demo', 'notes.txt'), 'a\n'.repeat(LINKED_FILE_SIDEBAR_LIMIT / 2 + 1));
        expect((await check(host.path, { trust: true })).issues).toEqual([
          {
            severity: 'error',
            message:
              'The view "source:demo/notes.txt#L2" shows an excerpt of "demo/notes.txt", which isn\'t text or is larger than 1 MB, so the showroom can\'t show it',
            path: 'README.md',
            line: 22,
          },
        ]);
        const readme = join(host.path, 'README.md');
        await writeFile(readme, (await readFile(readme, 'utf8')).replace('view=source:demo/notes.txt#L2,demo', 'view=source:demo/notes.txt,demo'));
        expect((await check(host.path, { trust: true })).issues).toEqual([]);
      } finally {
        await host.remove();
      }
    });

    it('Never reads a file check leaves out: in the output folder, or outside the host repository through a symbolic link', async () => {
      // D999: a linked entry point left out is an error once its excerpt needs it; an included file left out is reported once, by its own error
      const host = await copyFixture('showcase-excerpts');
      const outside = await createScratchFolder('outside-');
      try {
        await writeFile(join(outside.path, 'page.html'), '<p>Outside</p>\n');
        await rm(join(host.path, 'demo', 'page.html'));
        await symlink(join(outside.path, 'page.html'), join(host.path, 'demo', 'page.html'));
        const linked = await check(host.path, { trust: true });
        expect(linked.issues.filter(({ severity }) => severity === 'error')).toEqual([
          {
            severity: 'error',
            message: 'The view "source#body" shows an excerpt of "demo/page.html", which the showroom doesn\'t copy, so it can\'t show it',
            path: 'README.md',
            line: 16,
          },
        ]);
        const folder = await check(host.path, { trust: true, outDir: join(host.path, 'demo') });
        expect(folder.issues.filter(({ severity, line }) => severity === 'error' && line === 16).map(({ message }) => message)).toEqual([
          'Included file "demo/lib.js" is in the output folder, which `showroom build` empties',
          'Included file "demo/styles.css" is in the output folder, which `showroom build` empties',
          'The view "source#body" shows an excerpt of "demo/page.html", which the showroom doesn\'t copy, so it can\'t show it',
        ]);
      } finally {
        await host.remove();
        await outside.remove();
      }
    });

    it('Takes repeated source views on a recorded showcase', async () => {
      const scratch = await copyFixture('showcase-recorded');
      try {
        const readme = join(scratch.path, 'README.md');
        await writeFile(
          readme,
          `${await readFile(readme, 'utf8')}\n[Again](./scripts/linked.mjs 'showcase=node-run block view=source,source#L1,source,console')\n`,
        );
        const result = await check(scratch.path, { trust: true });
        expect(result.passed).toBe(true);
        expect(_written(result.host!.showcases.filter(({ documentation }) => documentation === 'README.md').at(-1)!.views)).toEqual([
          'scripts/linked.mjs',
          'scripts/linked.mjs#L1:1-1',
          'scripts/linked.mjs',
          'console',
        ]);
      } finally {
        await scratch.remove();
      }
    });
  });
});
