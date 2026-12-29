/**
 * Tests of resolving showroom.json's navigation
 */

import { describe, it, expect } from 'vitest';
import type { DocumentationFile, NavigationItem } from '../host/index.js';
import { isNavigationGlob, isNavigationUrl, NAVIGATION_HOME_PATH, resolveNavigation, type NavigationHost } from './index.js';

/**
 * Makes a documentation file
 * @param path Its path
 * @param heading Its first heading, if it has one
 * @returns The documentation file
 */
function _file(path: string, heading?: string): DocumentationFile {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const kind = /^readme/i.test(name) ? 'readme' : /^license/i.test(name) ? 'license' : 'other';
  return { path, kind, extension: name.includes('.') ? name.slice(name.lastIndexOf('.')) : '', content: '', ...(heading ? { heading } : {}) };
}

/**
 * A host's documentation files, sorted by path, with their headings' ids
 */
const _HOST: NavigationHost = {
  documentation: [
    _file('LICENSE'),
    _file('README.md', 'Host'),
    _file('docs/api.md', 'API'),
    _file('docs/guide.md', 'Guide'),
    _file('docs/plain.md'),
    _file('examples/a/README.md', 'A'),
    _file('examples/b/README.md', 'B'),
  ],
  headingIds: new Map([
    ['README.md', ['host', 'usage']],
    ['docs/guide.md', ['guide', 'install']],
  ]),
  projectName: 'host-project',
};

describe('navigation', () => {
  // Resolving showroom.json's navigation with resolveNavigation(), on hand-written documentation files and headings; check() runs it on the
  // navigation fixtures (src/cli/check/).

  describe('Paths', () => {
    // Telling a page's path, a URL and a pattern apart.

    it('Tells absolute URLs apart', () => {
      expect(['https://example.com', 'mailto:a@b.c', '//example.com'].map(isNavigationUrl)).toEqual([true, true, true]);
      expect(['README.md', '/', 'docs/a.md#b'].map(isNavigationUrl)).toEqual([false, false, false]);
    });

    it('Tells patterns apart', () => {
      expect(['docs/*.md', 'docs/?.md', 'docs/[ab].md'].map(isNavigationGlob)).toEqual([true, true, true]);
      expect(['docs/a.md', NAVIGATION_HOME_PATH].map(isNavigationGlob)).toEqual([false, false]);
    });
  });

  describe('resolveNavigation()', () => {
    // The resolved items and the issues, one rule at a time.

    it('Labels pages by their title, else their first heading, else their path', () => {
      const { items } = resolveNavigation(
        [{ path: 'docs/api.md', title: 'Reference' }, { path: 'docs/guide.md' }, { path: 'docs/plain.md' }, { title: 'npm', path: 'https://npmjs.com' }],
        _HOST,
      );
      expect(items).toEqual([
        { kind: 'page', label: 'Reference', path: 'docs/api.md' },
        { kind: 'page', label: 'Guide', path: 'docs/guide.md' },
        { kind: 'page', label: 'docs/plain.md', path: 'docs/plain.md' },
        { kind: 'url', label: 'npm', url: 'https://npmjs.com' },
      ]);
    });

    it('Matches paths as routes are matched', () => {
      const { items, issues } = resolveNavigation([{ path: './DOCS/Guide.md' }, { path: 'docs/missing.md' }], _HOST);
      expect(items).toEqual([{ kind: 'page', label: 'Guide', path: 'docs/guide.md' }]);
      expect(issues[0]).toEqual({ severity: 'error', message: '"navigation" item 2: "docs/missing.md" is not a documentation file' });
    });

    it('Names the home page by "/" or the root README, labelled by its heading', () => {
      expect(resolveNavigation([{ path: '/' }], _HOST).items).toEqual([{ kind: 'page', label: 'Host', path: '' }]);
      expect(resolveNavigation([{ path: 'readme.md', title: 'Home' }], _HOST).items).toEqual([{ kind: 'page', label: 'Home', path: '' }]);
    });

    it("Labels the home page by the project's name without a root README", () => {
      const host = { ..._HOST, documentation: _HOST.documentation.filter(({ path }) => path !== 'README.md') };
      expect(resolveNavigation([{ path: '/' }], host).items).toEqual([{ kind: 'page', label: 'host-project', path: '' }]);
    });

    it('Keeps anchors, and warns about those leading to no heading', () => {
      const { items, issues } = resolveNavigation([{ path: 'docs/guide.md#install' }, { path: '/#usage' }, { path: 'docs/api.md#nowhere' }], _HOST);
      expect(items).toEqual([
        { kind: 'page', label: 'Guide', path: 'docs/guide.md', anchor: 'install' },
        { kind: 'page', label: 'Host', path: '', anchor: 'usage' },
        { kind: 'page', label: 'API', path: 'docs/api.md', anchor: 'nowhere' },
      ]);
      expect(issues.filter(({ path }) => !path)).toEqual([{ severity: 'warning', message: '"navigation" item 3: "docs/api.md" has no heading "#nowhere"' }]);
    });

    it('Expands patterns in path order, skipping what is listed explicitly or taken', () => {
      const { items, issues } = resolveNavigation(
        [{ path: 'docs/*.md' }, { title: 'Examples', items: [{ path: '*' }, { path: 'docs/api.md' }] }, { path: 'docs/g*.md' }],
        _HOST,
      );
      // docs/api.md is listed explicitly after the first pattern, and the second pattern takes everything else, the root README as the home page
      expect(items).toEqual([
        { kind: 'page', label: 'Guide', path: 'docs/guide.md' },
        { kind: 'page', label: 'docs/plain.md', path: 'docs/plain.md' },
        {
          kind: 'group',
          label: 'Examples',
          items: [
            { kind: 'page', label: 'LICENSE', path: 'LICENSE' },
            { kind: 'page', label: 'Host', path: '' },
            { kind: 'page', label: 'A', path: 'examples/a/README.md' },
            { kind: 'page', label: 'B', path: 'examples/b/README.md' },
            { kind: 'page', label: 'API', path: 'docs/api.md' },
          ],
        },
      ]);
      expect(issues).toEqual([
        { severity: 'warning', message: '"navigation" item 3: "docs/g*.md" matches no documentation file the navigation doesn\'t already list' },
      ]);
    });

    it('Leaves out groups whose patterns matched nothing', () => {
      expect(resolveNavigation([{ title: 'Empty', items: [{ path: 'nothing/*' }] }], _HOST).items).toEqual([]);
    });

    it("Carries a group's collapsed only when true, at any depth", () => {
      const { items } = resolveNavigation(
        [{ title: 'Outer', collapsed: true, items: [{ title: 'Inner', collapsed: false, items: [{ path: 'LICENSE' }] }] }],
        _HOST,
      );
      expect(items).toEqual([
        {
          kind: 'group',
          label: 'Outer',
          collapsed: true,
          items: [{ kind: 'group', label: 'Inner', items: [{ kind: 'page', label: 'LICENSE', path: 'LICENSE' }] }],
        },
      ]);
      expect(items[0].kind === 'group' && items[0].items[0]).not.toHaveProperty('collapsed');
    });

    it("Passes a group's collapsed down to the groups that set none, at any depth", () => {
      // See D934 (SPEC-S13-navigation.md): an explicit collapsed, true or false, decides it for the group and the groups below it
      const leaf = { path: 'LICENSE' };
      const { items } = resolveNavigation(
        [
          {
            title: 'Collapsed',
            collapsed: true,
            items: [
              { title: 'Inherits collapsed', items: [leaf] },
              {
                title: 'Expanded',
                collapsed: false,
                items: [
                  { title: 'Inherits expanded', items: [leaf] },
                  { title: 'Collapsed again', collapsed: true, items: [{ title: 'Inherits collapsed again', items: [leaf] }] },
                ],
              },
            ],
          },
          { title: 'Top level', items: [{ title: 'Inherits the default', items: [leaf] }] },
        ],
        _HOST,
      );
      const states: Record<string, boolean> = {};
      const walk = (list: NavigationItem[]): void =>
        list.forEach((item) => {
          if (item.kind !== 'group') return;
          states[item.label] = item.collapsed === true;
          walk(item.items);
        });
      walk(items);
      expect(states).toEqual({
        Collapsed: true,
        'Inherits collapsed': true,
        Expanded: false,
        'Inherits expanded': false,
        'Collapsed again': true,
        'Inherits collapsed again': true,
        'Top level': false,
        'Inherits the default': false,
      });
    });

    it('Nests groups', () => {
      const { items } = resolveNavigation([{ title: 'Outer', items: [{ title: 'Inner', items: [{ path: 'LICENSE' }] }] }], _HOST);
      expect(items).toEqual([
        { kind: 'group', label: 'Outer', items: [{ kind: 'group', label: 'Inner', items: [{ kind: 'page', label: 'LICENSE', path: 'LICENSE' }] }] },
      ]);
    });

    it('Lists a documentation file again under another anchor without a warning', () => {
      // See D668 (SPEC-S13-navigation.md): a page may be listed once per anchor, and once without one
      const entries = [{ path: '/' }, { title: 'Usage', path: '/#usage' }, { title: 'Host', path: 'README.md#host' }];
      const { items, issues } = resolveNavigation([...entries, { path: 'docs/guide.md' }, { title: 'Install', path: 'docs/guide.md#install' }], _HOST);
      expect(items).toHaveLength(5);
      expect(issues.filter((issue) => issue.message.includes('more than once'))).toEqual([]);
    });

    it('Warns about a documentation file listed twice under the same anchor', () => {
      const { issues } = resolveNavigation(
        [
          { title: 'Usage', path: '/#usage' },
          { title: 'Again', path: 'README.md#usage' },
        ],
        _HOST,
      );
      expect(issues).toContainEqual({ severity: 'warning', message: '"navigation" item 2: "/#usage" is listed more than once' });
    });

    it('Warns about a documentation file listed more than once, keeping both', () => {
      const { items, issues } = resolveNavigation([{ path: '/' }, { title: 'Again', path: 'README.md' }], _HOST);
      expect(items).toHaveLength(2);
      expect(issues[0]).toEqual({ severity: 'warning', message: '"navigation" item 2: "/" is listed more than once' });
    });

    it('Leads a path naming a folder to its README, a documentation file first, a trailing "/" naming a folder only', () => {
      const host = { ..._HOST, documentation: [..._HOST.documentation, _file('notes', 'Notes file'), _file('notes/README.md', 'Notes')] };
      const { items, issues } = resolveNavigation(
        [{ path: 'examples/a' }, { path: './Examples/B/#top' }, { path: 'notes' }, { path: 'notes/' }, { path: 'docs' }],
        host,
      );
      expect(items).toEqual([
        { kind: 'page', label: 'A', path: 'examples/a/README.md' },
        { kind: 'page', label: 'B', path: 'examples/b/README.md', anchor: 'top' },
        { kind: 'page', label: 'Notes file', path: 'notes' },
        { kind: 'page', label: 'Notes', path: 'notes/README.md' },
      ]);
      expect(issues.filter(({ severity }) => severity === 'error')).toEqual([
        { severity: 'error', message: '"navigation" item 5: "docs" is not a documentation file' },
      ]);
    });

    it('Warns about each documentation file left out, at the file', () => {
      const { issues } = resolveNavigation([{ path: '/' }, { path: 'docs/*' }, { path: 'examples/a/README.md' }], _HOST);
      const message = 'Not listed in showroom.json\'s "navigation", so the navigation leaves it out';
      expect(issues).toEqual([
        { severity: 'warning', message, path: 'LICENSE' },
        { severity: 'warning', message, path: 'examples/b/README.md' },
      ]);
    });
  });

  describe("resolveNavigation() of a group's page", () => {
    // A group's own page (`page`): resolved as a page's path is, listed before the group's items, labelling a group without a title, and keeping a
    // group whose items lead nowhere.

    it("Resolves a group's page, labelled by its title, else as a page is", () => {
      const { items, issues } = resolveNavigation(
        [
          { title: 'Docs', page: 'docs/guide.md#install', items: [{ path: 'docs/api.md' }] },
          { page: 'examples/a/', collapsed: true, items: [{ path: 'examples/b/README.md' }] },
          { page: '/', items: [{ path: 'LICENSE' }] },
        ],
        _HOST,
      );
      expect(items).toEqual([
        { kind: 'group', label: 'Docs', items: [{ kind: 'page', label: 'API', path: 'docs/api.md' }], page: { path: 'docs/guide.md', anchor: 'install' } },
        {
          kind: 'group',
          label: 'A',
          items: [{ kind: 'page', label: 'B', path: 'examples/b/README.md' }],
          page: { path: 'examples/a/README.md' },
          collapsed: true,
        },
        { kind: 'group', label: 'Host', items: [{ kind: 'page', label: 'LICENSE', path: 'LICENSE' }], page: { path: '' } },
      ]);
      expect(issues.filter(({ path }) => !path)).toEqual([]);
    });

    it("Skips a group's page in every pattern, wherever the pattern is", () => {
      // The pattern comes before the group, and would otherwise take examples/a/README.md as its first page
      const { items } = resolveNavigation([{ path: 'examples/*/README.md' }, { page: 'examples/a', items: [{ path: 'docs/*.md' }] }], _HOST);
      expect(items[0]).toEqual({ kind: 'page', label: 'B', path: 'examples/b/README.md' });
      expect(items[1]).toMatchObject({ kind: 'group', label: 'A', page: { path: 'examples/a/README.md' } });
    });

    it('Keeps a group with a page whose items lead nowhere, and leaves out one without a page', () => {
      const { items, issues } = resolveNavigation(
        [
          { page: 'docs/api.md', items: [{ path: 'nothing/*' }] },
          { title: 'Empty', items: [{ path: 'nowhere/*' }] },
        ],
        _HOST,
      );
      expect(items).toEqual([{ kind: 'group', label: 'API', items: [], page: { path: 'docs/api.md' } }]);
      expect(issues.filter(({ path }) => !path).map(({ message }) => message)).toEqual([
        '"navigation" item 1.1: "nothing/*" matches no documentation file the navigation doesn\'t already list',
        '"navigation" item 2.1: "nowhere/*" matches no documentation file the navigation doesn\'t already list',
      ]);
    });

    it("Reports a group's page leading nowhere, or to no heading, and listed again", () => {
      const { items, issues } = resolveNavigation(
        [
          { page: 'docs/missing.md', items: [{ path: 'LICENSE' }] },
          { title: 'Guide', page: 'docs/guide.md#nowhere', items: [{ path: '/' }] },
          { page: 'docs/api.md', items: [{ path: 'docs/api.md' }] },
        ],
        _HOST,
      );
      // Without a title, a group whose page leads nowhere is captioned by its page's path as written
      expect(items[0]).toEqual({ kind: 'group', label: 'docs/missing.md', items: [{ kind: 'page', label: 'LICENSE', path: 'LICENSE' }] });
      expect(issues.filter(({ path }) => !path)).toEqual([
        { severity: 'error', message: '"navigation" item 1: "docs/missing.md" is not a documentation file' },
        { severity: 'warning', message: '"navigation" item 2: "docs/guide.md" has no heading "#nowhere"' },
        { severity: 'warning', message: '"navigation" item 3.1: "docs/api.md" is listed more than once' },
      ]);
    });

    it("Counts a group's page as listing its file", () => {
      const { issues } = resolveNavigation([{ page: '/', items: [{ path: 'docs/*' }, { path: 'examples/*/README.md' }] }], _HOST);
      expect(issues).toEqual([
        { severity: 'warning', message: 'Not listed in showroom.json\'s "navigation", so the navigation leaves it out', path: 'LICENSE' },
      ]);
    });
  });

  describe('resolveNavigation() with embedded pages', () => {
    // The pages' embeds (DocumentationFile.embeds) and the embedded pages' prefixed ids, as check gives them, on hand-written documentation files.

    it('Counts the files a listed page embeds as listed, the home page among them, but never those only an embedded page embeds', () => {
      // D1297, D1303 in PLAN-P44-embedded-pages.md: docs/b.md counts, as the listed docs/any.md embeds it, but docs/c.md, which only docs/b.md
      // embeds, doesn't
      const embeds = (...paths: string[]) => ({ embeds: paths.map((path, index) => ({ path, line: index + 1, offset: index })) });
      const documentation = [
        _file('LICENSE'),
        { ..._file('README.md', 'Host'), ...embeds('LICENSE') },
        { ..._file('docs/any.md'), ...embeds('docs/a.md', 'docs/b.md') },
        _file('docs/a.md', 'A'),
        { ..._file('docs/b.md', 'B'), ...embeds('docs/c.md') },
        _file('docs/c.md', 'C'),
        { ..._file('docs/unlisted.md'), ...embeds('docs/d.md') },
        _file('docs/d.md', 'D'),
      ];
      const { items, issues } = resolveNavigation([{ path: '/' }, { title: 'All', path: 'docs/any.md' }, { path: 'docs/a*.md' }], {
        ..._HOST,
        documentation,
      });
      // The pattern still lists an embedded page (D1288)
      expect(items.slice(2)).toEqual([{ kind: 'page', label: 'A', path: 'docs/a.md' }]);
      const message = 'Not listed in showroom.json\'s "navigation", so the navigation leaves it out';
      expect(issues).toEqual(['docs/c.md', 'docs/unlisted.md', 'docs/d.md'].map((path) => ({ severity: 'warning', message, path })));
    });

    it("Takes an anchor into an embedded page from the page's heading ids", () => {
      const headingIds = new Map([['docs/any.md', ['any', 'embed-docs-a-md-install']]]);
      const { issues } = resolveNavigation(
        [{ path: 'docs/any.md#embed-docs-a-md-install' }, { title: 'Nowhere', path: 'docs/any.md#embed-docs-a-md-nowhere' }],
        { ..._HOST, documentation: [_file('docs/any.md', 'Any')], headingIds },
      );
      expect(issues).toEqual([{ severity: 'warning', message: '"navigation" item 2: "docs/any.md" has no heading "#embed-docs-a-md-nowhere"' }]);
    });
  });
});
