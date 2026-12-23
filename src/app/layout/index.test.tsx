/**
 * Tests of the showroom's layout
 */

import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FluentProvider, SSRProvider, webLightTheme } from '@fluentui/react-components';
import type { ProjectInformation } from '../../host/index.js';
import type { ShownNavigationItem } from '../navigation/index.js';
import type { ThemeName } from '../theme/index.js';
import { CONTENT_MAX_WIDTH, LAYOUT_MAX_WIDTH, Layout, NAVIGATION_WIDTH } from './index.js';

/**
 * The default navigation's items, as getNavigationItems() gives them
 */
const _NAVIGATION: ShownNavigationItem[] = [
  { kind: 'page', label: 'README', href: '#/', route: '#/', path: 'README.md' },
  { kind: 'page', label: 'docs/guide.md', href: '#/docs/guide.md', route: '#/docs/guide.md', path: 'docs/guide.md' },
];

/**
 * A configured navigation's items: nested groups, an anchor and a URL
 */
const _GROUPED: ShownNavigationItem[] = [
  { kind: 'page', label: 'Home', href: '#/', route: '#/' },
  {
    kind: 'group',
    label: 'Guides',
    items: [
      { kind: 'page', label: 'Install', href: '#/docs/guide.md#install', route: '#/docs/guide.md', path: 'docs/guide.md' },
      { kind: 'group', label: 'Deeper', items: [{ kind: 'page', label: 'Deep', href: '#/docs/deep.md', route: '#/docs/deep.md', path: 'docs/deep.md' }] },
    ],
  },
  { kind: 'url', label: 'npm', href: 'https://www.npmjs.com/package/p' },
];

/**
 * Renders the layout around a placeholder page to HTML on the server
 * @param project Project information
 * @param current URL hash of the page shown
 * @param theme Name of the theme in use
 * @param navigation Navigation items
 * @param anchor The route's anchor
 * @returns The rendered HTML, without the empty comments React puts between adjacent text nodes, nor the navigation's icons before its links' text
 */
function _render(project: ProjectInformation, current?: string, theme: ThemeName = 'light', navigation = _NAVIGATION, anchor?: string): string {
  return _renderWithIcons(project, current, theme, navigation, anchor).replace(/<svg[^>]*data-navigation-icon="[^"]*"[^>]*>.*?<\/svg>/gs, '');
}

/**
 * Renders the layout around a placeholder page to HTML on the server, keeping the navigation's icons
 * @param project Project information
 * @param current URL hash of the page shown
 * @param theme Name of the theme in use
 * @param navigation Navigation items
 * @param anchor The route's anchor
 * @returns The rendered HTML, without the empty comments React puts between adjacent text nodes
 */
function _renderWithIcons(project: ProjectInformation, current?: string, theme: ThemeName = 'light', navigation = _NAVIGATION, anchor?: string): string {
  return renderToString(
    <SSRProvider>
      <FluentProvider theme={webLightTheme}>
        <Layout project={project} navigation={navigation} current={current} anchor={anchor} theme={theme} onThemeChange={() => undefined}>
          <p>The page</p>
        </Layout>
      </FluentProvider>
    </SSRProvider>,
  ).replaceAll('<!-- -->', '');
}

describe('app/layout', () => {
  // Tests the layout by rendering it to HTML with `react-dom/server`, around a placeholder page. Which navigation a viewport shows is switched by
  // media queries alone, which the rendered HTML doesn't apply, so both are rendered in every test.

  it('Shows the project name and version, the theme toggle, the navigation and the page', () => {
    const html = _render({ name: 'my-library', version: '1.2.3' });
    expect(html).toMatch(/<header[^>]*>.*my-library.*1\.2\.3.*Dark theme.*<\/header>/s);
    expect(html).toMatch(/<nav aria-label="Documentation">.*href="#\/"[^>]*>README<\/a>.*href="#\/docs\/guide.md"[^>]*>docs\/guide.md<\/a>.*<\/nav>/s);
    expect(html).toMatch(/<main[^>]*><p>The page<\/p><\/main>/);
  });

  it('Shows no version without one', () => {
    const html = _render({ name: 'my-library' });
    expect(html).toContain('my-library');
    expect(html).not.toContain('fui-Badge');
  });

  it("Marks the current page's navigation item", () => {
    const html = _render({ name: 'p' }, '#/docs/guide.md');
    expect(html).toMatch(/<a [^>]*href="#\/docs\/guide.md"[^>]*aria-current="page"[^>]*>|<a [^>]*aria-current="page"[^>]*href="#\/docs\/guide.md"[^>]*>/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(_render({ name: 'p' })).not.toContain('aria-current');
  });

  it('Shows a tooltip with the path of each documentation file', () => {
    expect(_render({ name: 'p' })).toMatch(/<a [^>]*title="docs\/guide.md"[^>]*>docs\/guide.md<\/a>/);
  });

  it('Shows groups expanded, their items nested under a caption button', () => {
    const html = _render({ name: 'p' }, undefined, 'light', _GROUPED);
    expect(html).toMatch(/<button[^>]*aria-expanded="true"[^>]*>.*Guides<\/button><ul[^>]*><li><a [^>]*href="#\/docs\/guide.md#install"[^>]*>Install<\/a>/s);
    expect(html).toMatch(/Deeper<\/button><ul[^>]*><li><a [^>]*>Deep<\/a><\/li><\/ul>/s);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(2);
  });

  it('Shows a group collapsed at first, unless it holds the current page', () => {
    // See D929 (SPEC-S13-navigation.md): a collapsed group still shows the open page
    const navigation = _GROUPED.map((item) => (item.kind === 'group' ? { ...item, collapsed: true as const } : item));
    const html = _render({ name: 'p' }, undefined, 'light', navigation);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*Guides<\/button>/s);
    expect(html).not.toContain('Install');
    const current = _render({ name: 'p' }, '#/docs/guide.md', 'light', navigation);
    expect(current).toMatch(/<button[^>]*aria-expanded="true"[^>]*>.*Guides<\/button>/s);
    expect(current).toContain('Install');
  });

  it('Keeps a nested group collapsed, as resolved, when its parent expands for the current page', () => {
    // See D934 (SPEC-S13-navigation.md): resolveNavigation() passes a collapsed group's state down, and each group expands only for its own items
    const collapse = (items: ShownNavigationItem[]): ShownNavigationItem[] =>
      items.map((item) => (item.kind === 'group' ? { ...item, collapsed: true as const, items: collapse(item.items) } : item));
    const html = _render({ name: 'p' }, '#/docs/guide.md', 'light', collapse(_GROUPED));
    expect(html).toMatch(/<button[^>]*aria-expanded="true"[^>]*>.*Guides<\/button>/s);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*Deeper<\/button>/s);
    expect(html).not.toContain('>Deep<');
  });

  it("Shows a group's own page as its caption, a link, after a chevron button of its own", () => {
    // See D1129 (SPEC-S13-navigation.md), D1135 (PLAN-P37-group-page.md)
    const navigation: ShownNavigationItem[] = [
      {
        kind: 'group',
        label: 'API',
        collapsed: true,
        page: { href: '#/docs/api/README.md', route: '#/docs/api/README.md', path: 'docs/api/README.md' },
        items: [{ kind: 'page', label: 'Types', href: '#/docs/api/types.md', route: '#/docs/api/types.md', path: 'docs/api/types.md' }],
      },
      { kind: 'group', label: 'Alone', page: { href: '#/docs/alone.md', route: '#/docs/alone.md', path: 'docs/alone.md' }, items: [] },
    ];
    const html = _render({ name: 'p' }, undefined, 'light', navigation);
    expect(html).toMatch(
      /<button[^>]*aria-expanded="false"[^>]*aria-label="Expand API"[^>]*>.*?<\/button><a [^>]*href="#\/docs\/api\/README.md"[^>]*title="docs\/api\/README.md"[^>]*>API<\/a>/s,
    );
    expect(html).not.toContain('Types');
    expect(html).not.toContain('aria-current');
    // A group whose items lead nowhere has no chevron
    expect(html).toMatch(/<div[^>]*><a [^>]*href="#\/docs\/alone.md"[^>]*>Alone<\/a><\/div>/);
    expect(html.match(/aria-label="(Expand|Collapse) /g)).toHaveLength(1);
    // Its page shown, its caption is the current item, and the group expands
    const current = _render({ name: 'p' }, '#/docs/api/README.md', 'light', navigation);
    expect(current).toMatch(/aria-expanded="true"[^>]*aria-label="Collapse API"/);
    expect(current).toMatch(/<a [^>]*aria-current="page"[^>]*>API<\/a>/);
    expect(current).toContain('>Types</a>');
  });

  it("Marks a page by its route, whatever its item's anchor", () => {
    const html = _render({ name: 'p' }, '#/docs/guide.md', 'light', _GROUPED);
    expect(html).toMatch(/<a [^>]*aria-current="page"[^>]*>Install<\/a>/);
  });

  it("Marks only the item whose anchor the route names, of a page's items", () => {
    // See D668 (SPEC-S13-navigation.md)
    const navigation: ShownNavigationItem[] = [
      { kind: 'page', label: 'Overview', href: '#/', route: '#/' },
      { kind: 'page', label: 'Usage', href: '#/#usage', route: '#/', anchor: 'usage' },
    ];
    const html = _render({ name: 'p' }, '#/', 'light', navigation, 'usage');
    expect(html).toMatch(/<a [^>]*aria-current="page"[^>]*>Usage<\/a>/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(_render({ name: 'p' }, '#/', 'light', navigation)).toMatch(/<a [^>]*aria-current="page"[^>]*>Overview<\/a>/);
  });

  it("Shows an icon before each link's text: a page's for a page and a group's own page, a new tab's for a URL, none for a caption button", () => {
    const navigation: ShownNavigationItem[] = [
      ..._GROUPED,
      { kind: 'group', label: 'API', page: { href: '#/docs/api.md', route: '#/docs/api.md', path: 'docs/api.md' }, items: [] },
    ];
    const html = _renderWithIcons({ name: 'p' }, undefined, 'light', navigation);
    const icon = (kind: string) => `<svg[^>]*aria-hidden="true"[^>]*data-navigation-icon="${kind}"[^>]*>.*?<\\/svg>`;
    for (const label of ['Home', 'Install', 'Deep', 'API']) expect(html).toMatch(new RegExp(`<a [^>]*>${icon('page')}${label}<\\/a>`, 's'));
    expect(html).toMatch(new RegExp(`<a [^>]*>${icon('url')}npm<\\/a>`, 's'));
    expect(html.match(/data-navigation-icon=/g)).toHaveLength(5);
  });

  it('Opens a URL in a new tab', () => {
    const html = _render({ name: 'p' }, undefined, 'light', _GROUPED);
    expect(html).toMatch(/<a [^>]*href="https:\/\/www.npmjs.com\/package\/p"[^>]*>npm<\/a>/);
    const link = html.match(/<a [^>]*>npm<\/a>/)![0];
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
  });

  it('Shows the theme toggle switched on in the dark theme', () => {
    expect(_render({ name: 'p' }, undefined, 'dark')).toMatch(/<input [^>]*checked=""/);
    expect(_render({ name: 'p' }, undefined, 'light')).not.toMatch(/<input [^>]*checked=""/);
  });

  it("Has a menu button for the narrow viewport's navigation, closed at first", () => {
    const html = _render({ name: 'p' });
    expect(html).toMatch(/<header[^>]*><div[^>]*><button [^>]*aria-label="Open the navigation"[^>]*>/);
    expect(html).toMatch(/<button [^>]*aria-expanded="false"/);
  });

  it('Renders the navigation once while the overlay navigation is closed', () => {
    // The overlay drawer renders nothing while closed, so the inline drawer's navigation is the only one in the page
    expect(_render({ name: 'p' }).match(/<nav /g)).toHaveLength(1);
  });

  it("Links the project's name to the home page, with its full text as a tooltip", () => {
    // The name is cut off with an ellipsis when the header is too narrow for it
    const html = _render({ name: 'a-very-long-project-name' });
    expect(html).toMatch(/<header[^>]*>.*<a [^>]*href="#\/"[^>]*>a-very-long-project-name<\/a>/s);
    expect(html).toMatch(/<a [^>]*title="a-very-long-project-name"[^>]*>/);
  });

  it("Centers the navigation and the content, and the header's contents, at the same maximum width", () => {
    // The width itself is a style (Griffel's class), checked in a browser; the constants keep the two containers in step
    expect([NAVIGATION_WIDTH, CONTENT_MAX_WIDTH, LAYOUT_MAX_WIDTH]).toEqual([320, 960, 1280]);
    expect(_render({ name: 'p' })).toMatch(/<header[^>]*><div[^>]*>.*Dark theme.*<\/div><\/header>/s);
  });
});
