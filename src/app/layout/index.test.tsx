/**
 * Tests of the showroom's layout
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FluentProvider, RendererProvider, SSRProvider, createDOMRenderer, renderToStyleElements, webLightTheme } from '@fluentui/react-components';
import type { ProjectInformation } from '../../host/index.js';
import type { ShownStyling } from '../host/index.js';
import type { ShownNavigationItem } from '../navigation/index.js';
import type { ThemeName } from '../theme/index.js';
import {
  CONTENT_MAX_WIDTH,
  CONTENT_MAX_WIDTH_PROPERTY,
  LAYOUT_MAX_WIDTH,
  LAYOUT_MAX_WIDTH_PROPERTY,
  Layout,
  NAVIGATION_WIDTH,
  NARROW_VIEWPORT,
  NAVIGATION_WIDTH_PROPERTY,
  NarrowViewportContext,
  createNarrowStyles,
  getLayoutStyle,
  getNarrowViewport,
  prepareNarrowStyles,
} from './index.js';
import { DEFAULT_NAVIGATION_WIDTH, LAYOUT_SPACING } from '../../styling/index.js';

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

  describe('Styling', () => {
    // showroom.json's styling in the layout (D1269, D1271 in PLAN-P43-styling.md): the widths as CSS custom properties on the layout's root, read by
    // Griffel's styles (collected with its server renderer) with the defaults as their fallbacks, each width checked first with a stubbed `CSS`;
    // the logo for each theme.

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    /**
     * Renders the layout with a styling to HTML on the server, collecting the CSS Griffel's styles give
     * @param styling The shown styling
     * @param theme Name of the theme in use
     * @returns The rendered HTML and the collected CSS
     */
    function _renderStyled(styling?: ShownStyling, theme: ThemeName = 'light'): { html: string; css: string } {
      const renderer = createDOMRenderer();
      const html = renderToString(
        <RendererProvider renderer={renderer}>
          <SSRProvider>
            <FluentProvider theme={webLightTheme}>
              <Layout project={{ name: 'p' }} navigation={_NAVIGATION} theme={theme} styling={styling} onThemeChange={() => undefined}>
                <p>The page</p>
              </Layout>
            </FluentProvider>
          </SSRProvider>
        </RendererProvider>,
      ).replaceAll('<!-- -->', '');
      return { html, css: renderToString(<>{renderToStyleElements(renderer)}</>) };
    }

    it('Reads the widths from the custom properties, with the defaults as their fallbacks', () => {
      const { css } = _renderStyled();
      expect(css).toContain(`width:var(${NAVIGATION_WIDTH_PROPERTY}, ${NAVIGATION_WIDTH}px)`);
      expect(css).toContain(`max-width:var(${CONTENT_MAX_WIDTH_PROPERTY}, ${CONTENT_MAX_WIDTH}px)`);
      expect(css).toContain(`max-width:var(${LAYOUT_MAX_WIDTH_PROPERTY}, ${LAYOUT_MAX_WIDTH}px)`);
    });

    it("Never shrinks the inline drawer below the Navigation's width", () => {
      // Regression: a wide content (a long code line) once squashed the drawer, as both flex items shrank to fit the layout's width
      const { html, css } = _renderStyled();
      const _classOf = (declaration: string): string => {
        const match = new RegExp(`\\.([\\w-]+)\\{${declaration.replace(/[()]/g, '\\$&')};?\\}`).exec(css);
        expect(match, declaration).not.toBeNull();
        return match![1];
      };
      const width = _classOf(`width:var(${NAVIGATION_WIDTH_PROPERTY}, ${NAVIGATION_WIDTH}px)`);
      const drawer = new RegExp(`class="([^"]*\\b${width}\\b[^"]*)"`).exec(html);
      expect(drawer).not.toBeNull();
      expect(drawer![1].split(' ')).toContain(_classOf('flex-shrink:0'));
    });

    it("Sets no custom property without a configured width, and the configured ones on the layout's root", () => {
      expect(_renderStyled().html).not.toContain('--showroom-');
      expect(_renderStyled({ defaultTheme: 'dark' }).html).not.toContain('--showroom-');
      const { html } = _renderStyled({ navigationWidth: '22rem', contentMaxWidth: '70ch' });
      expect(html).toMatch(
        /<\/style><div class="[^"]*" style="--showroom-navigation-width:22rem;--showroom-content-max-width:70ch;--showroom-layout-max-width:calc\(var\(--showroom-navigation-width, 320px\) \+ var\(--showroom-content-max-width, 960px\)\)"/,
      );
    });

    it('Sets the layout without a maximum width where the content has none', () => {
      expect(getLayoutStyle({ contentMaxWidth: 'none' })).toEqual({ [CONTENT_MAX_WIDTH_PROPERTY]: 'none', [LAYOUT_MAX_WIDTH_PROPERTY]: 'none' });
      expect(getLayoutStyle({ navigationWidth: '20rem', contentMaxWidth: ' None ' })).toEqual({
        [NAVIGATION_WIDTH_PROPERTY]: '20rem',
        [CONTENT_MAX_WIDTH_PROPERTY]: ' None ',
        [LAYOUT_MAX_WIDTH_PROPERTY]: 'none',
      });
      // The default content width still counts with the Navigation's alone
      expect(getLayoutStyle({ navigationWidth: '20rem' })).toEqual({
        [NAVIGATION_WIDTH_PROPERTY]: '20rem',
        [LAYOUT_MAX_WIDTH_PROPERTY]: `calc(var(${NAVIGATION_WIDTH_PROPERTY}, 320px) + var(${CONTENT_MAX_WIDTH_PROPERTY}, 960px))`,
      });
    });

    it('Leaves out a width the browser rejects, warning once about each, so its default applies', () => {
      // Without the check, an invalid custom property would make the drawer size to its content (K38 in SPEC-pitfalls.md)
      const supports = vi.fn((property: string, value: string) => !value.startsWith('bad'));
      vi.stubGlobal('CSS', { supports });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect(getLayoutStyle({ navigationWidth: 'bad-navigation', contentMaxWidth: '50rem' })).toEqual({
        [CONTENT_MAX_WIDTH_PROPERTY]: '50rem',
        [LAYOUT_MAX_WIDTH_PROPERTY]: `calc(var(${NAVIGATION_WIDTH_PROPERTY}, 320px) + var(${CONTENT_MAX_WIDTH_PROPERTY}, 960px))`,
      });
      expect(supports.mock.calls).toEqual([
        ['width', 'bad-navigation'],
        ['max-width', '50rem'],
      ]);
      expect(getLayoutStyle({ navigationWidth: 'bad-navigation', contentMaxWidth: 'bad-content' })).toEqual({});
      expect(getLayoutStyle({ navigationWidth: 'bad-navigation' })).toEqual({});
      expect(warn.mock.calls).toEqual([
        [`showroom.json's "styling": "navigationWidth" "bad-navigation" is not a width this browser takes; the default applies`],
        [`showroom.json's "styling": "contentMaxWidth" "bad-content" is not a max-width this browser takes; the default applies`],
      ]);
    });

    it("Shows the logo for the theme in use before the project's name", () => {
      const logo = { light: 'files/light.svg?hash=1', dark: 'files/dark.svg?hash=2' };
      expect(_renderStyled({ logo }).html).toMatch(
        /<a [^>]*href="#\/"[^>]*><img [^>]*src="files\/light.svg\?hash=1" alt="" data-showroom-logo="light"\/>p<\/a>/,
      );
      expect(_renderStyled({ logo }, 'dark').html).toMatch(/<img [^>]*src="files\/dark.svg\?hash=2" alt="" data-showroom-logo="dark"\/>p<\/a>/);
      expect(_renderStyled().html).not.toContain('<img');
    });
  });
  describe('Narrow layout', () => {
    // The Narrow layout's styles made per media query before rendering (D1319, D1323 in PLAN-P45-narrow-breakpoint.md): rendered on the server with
    // the default media query and with a derived one (prepared first, provided by the context), the CSS Griffel's server renderer collects read for
    // each; and the derivation's constants kept equal to the layout's (D1320).

    afterEach(() => {
      vi.restoreAllMocks();
    });

    /**
     * Renders the layout to HTML on the server with a media query of the Narrow layout, collecting the CSS Griffel's styles give
     * @param query The media query provided, if any (the default otherwise)
     * @returns The rendered HTML and the collected CSS
     */
    function _renderNarrow(query?: string): { html: string; css: string } {
      const renderer = createDOMRenderer();
      const layout = (
        <Layout project={{ name: 'p' }} navigation={_NAVIGATION} theme="light" onThemeChange={() => undefined}>
          <p>The page</p>
        </Layout>
      );
      const html = renderToString(
        <RendererProvider renderer={renderer}>
          <SSRProvider>
            <FluentProvider theme={webLightTheme}>
              {query === undefined ? layout : <NarrowViewportContext.Provider value={query}>{layout}</NarrowViewportContext.Provider>}
            </FluentProvider>
          </SSRProvider>
        </RendererProvider>,
      ).replaceAll('<!-- -->', '');
      return { html, css: renderToString(<>{renderToStyleElements(renderer)}</>) };
    }

    it("Gets the Narrow layout's media query from the derived breakpoint, else the default", () => {
      expect(NARROW_VIEWPORT).toBe('@media (max-width: 767.98px)');
      expect(getNarrowViewport()).toBe(NARROW_VIEWPORT);
      expect(getNarrowViewport('calc(320px + 400px + 48px)')).toBe('@media (max-width: calc(calc(320px + 400px + 48px) - 0.02px))');
    });

    it("Switches the layout's styles at the default breakpoint", () => {
      const { css } = _renderNarrow();
      expect(css).toContain('@media (max-width: 767.98px){');
      expect(css).toMatch(/@media \(max-width: 767\.98px\)\{\.[\w-]+\{display:inline-flex;\}/);
      expect(css).toMatch(/@media \(max-width: 767\.98px\)\{\.[\w-]+\{display:none;\}/);
    });

    it("Switches the layout's styles at a derived breakpoint, prepared before rendering, with the same classes on each render", () => {
      const query = getNarrowViewport('calc(20rem + 30em + 48px)');
      prepareNarrowStyles(query);
      const first = _renderNarrow(query);
      expect(first.css).toContain('@media (max-width: calc(calc(20rem + 30em + 48px) - 0.02px)){');
      expect(first.css).toMatch(/calc\(20rem \+ 30em \+ 48px\) - 0\.02px\)\)\{\.[\w-]+\{display:inline-flex;\}/);
      // Only the derived breakpoint's rules: the layout's styles never switch at 768 px too
      expect(first.css).not.toContain('767.98px');
      expect(_renderNarrow(query)).toEqual(first);
      expect(_renderNarrow().html).not.toEqual(first.html);
    });

    it("Takes the default breakpoint's classes for a media query not prepared, warning once", () => {
      // makeStyles() can't be called while rendering (D1319), so a query mount() didn't prepare can't get styles of its own
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const query = getNarrowViewport('calc(1px + 2px + 48px)');
      expect(_renderNarrow(query)).toEqual(_renderNarrow());
      _renderNarrow(query);
      expect(warn.mock.calls).toEqual([[`The Narrow layout's media query "${query}" wasn't prepared; the default breakpoint applies`]]);
    });

    it('Prepares a style set created later for the queries prepared before it, and each query once', () => {
      const build = vi.fn((narrow: string) => ({ slot: { [narrow]: { color: 'red' } } }));
      const useSet = createNarrowStyles(build);
      expect(build.mock.calls).toEqual([[NARROW_VIEWPORT]]);
      prepareNarrowStyles('@media (max-width: 100px)');
      prepareNarrowStyles('@media (max-width: 100px)');
      expect(build.mock.calls).toEqual([[NARROW_VIEWPORT], ['@media (max-width: 100px)']]);
      expect(typeof useSet).toBe('function');
    });

    it("Keeps the derivation's constants equal to the layout's", () => {
      // The breakpoint counts the content's padding on each side (D1317 in SPEC-S26-narrow-breakpoint.md); a change to it must change LAYOUT_SPACING
      expect(DEFAULT_NAVIGATION_WIDTH).toBe(`${NAVIGATION_WIDTH}px`);
      expect(LAYOUT_SPACING).toBe(`${2 * parseFloat(webLightTheme.spacingHorizontalXXL)}px`);
      expect(_renderNarrow().css).toMatch(/\{padding[\w-]*:[^;}]*var\(--spacingHorizontalXXL\)/);
    });
  });
});
