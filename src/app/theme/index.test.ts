/**
 * Tests of the showroom's theme
 */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { createDarkTheme, createLightTheme, webDarkTheme, webLightTheme } from '@fluentui/react-components';
import { BRAND_SHADES, THEME_STORAGE_KEY, applyFavicon, getBrandPalette, getFaviconType, getInitialTheme, getTheme, storeTheme } from './index.js';

/**
 * Gets a hex colour's OKLCH lightness and chroma, as the tests judge a palette's shades
 * @param hex The colour, `#rrggbb`
 * @returns Its lightness and chroma
 */
function _oklch(hex: string): { lightness: number; chroma: number } {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, chroma: Math.hypot(a, bb) };
}

/**
 * Stubs the browser's `window`, with its storage and colour scheme preference
 * @param options What the stub holds: the stored theme, the preferred colour scheme, and whether storage or `matchMedia` throw
 * @returns The stubbed storage's items
 */
function _stubWindow(options: { stored?: string; dark?: boolean; storageThrows?: boolean; matchMediaThrows?: boolean }): Map<string, string> {
  const items = new Map<string, string>(options.stored === undefined ? [] : [[THEME_STORAGE_KEY, options.stored]]);
  const localStorage = {
    getItem: (key: string) => {
      if (options.storageThrows) throw new Error('blocked');
      return items.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (options.storageThrows) throw new Error('blocked');
      items.set(key, value);
    },
  };
  const matchMedia = (query: string) => {
    if (options.matchMediaThrows) throw new Error('unsupported');
    return { matches: query === '(prefers-color-scheme: dark)' && !!options.dark };
  };
  vi.stubGlobal('window', { localStorage, matchMedia });
  return items;
}

describe('app/theme', () => {
  // Tests the theme functions with a stubbed `window` (its `localStorage` and `matchMedia`), and without any, as when rendering on the server; the
  // brand palette's shape on a few accent colours; the favicon on a fake document.

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("Gets FluentUI's web themes", () => {
    expect(getTheme('light')).toBe(webLightTheme);
    expect(getTheme('dark')).toBe(webDarkTheme);
  });

  it('Starts light outside a browser, or as configured', () => {
    expect(getInitialTheme()).toBe('light');
    expect(getInitialTheme('system')).toBe('light');
    expect(getInitialTheme('dark')).toBe('dark');
  });

  it("Starts from the toggle's stored choice, then the configured default theme, then the preferred colour scheme", () => {
    // A reader's kept choice wins over the configured default theme (D1265 in SPEC-S24-styling.md)
    _stubWindow({ stored: 'light', dark: true });
    expect(getInitialTheme('dark')).toBe('light');
    _stubWindow({ dark: true });
    expect(getInitialTheme('light')).toBe('light');
    _stubWindow({ dark: false });
    expect(getInitialTheme('dark')).toBe('dark');
    _stubWindow({ dark: true });
    expect(getInitialTheme('system')).toBe('dark');
    _stubWindow({ storageThrows: true, dark: false });
    expect(getInitialTheme('dark')).toBe('dark');
  });

  it("Starts from the toggle's stored choice", () => {
    _stubWindow({ stored: 'dark' });
    expect(getInitialTheme()).toBe('dark');
    _stubWindow({ stored: 'light', dark: true });
    expect(getInitialTheme()).toBe('light');
  });

  it('Starts from the preferred colour scheme without a valid stored choice', () => {
    _stubWindow({ dark: true });
    expect(getInitialTheme()).toBe('dark');
    _stubWindow({ stored: 'purple', dark: false });
    expect(getInitialTheme()).toBe('light');
  });

  it('Never breaks when storage or matchMedia throw', () => {
    _stubWindow({ storageThrows: true, dark: true });
    expect(getInitialTheme()).toBe('dark');
    expect(() => storeTheme('dark')).not.toThrow();
    _stubWindow({ storageThrows: true, matchMediaThrows: true });
    expect(getInitialTheme()).toBe('light');
  });

  it("Stores the toggle's choice", () => {
    const items = _stubWindow({});
    storeTheme('dark');
    expect(items.get(THEME_STORAGE_KEY)).toBe('dark');
  });

  describe('Accent colour', () => {
    // The brand palette (D1270 in PLAN-P43-styling.md): generated from a hex colour, judged by its shape (16 hex shades, lightness rising from 10 to
    // 160, shade 80 the colour, every shade in sRGB, the hue kept), on a few colours, grey among them; given shades used as they are.

    const colours = ['#0f6cbd', '#8a3ffc', '#e3008c', '#107c10', '#ffd700', '#808080', '#000000', '#ffffff', '#00f'];

    it('Generates 16 hex shades, shade 80 the colour itself, lightness rising from 10 to 160', () => {
      for (const colour of colours) {
        const palette = getBrandPalette(colour);
        expect(Object.keys(palette).map(Number)).toEqual([...BRAND_SHADES]);
        // Every shade is a hex colour, so it is in sRGB
        for (const shade of BRAND_SHADES) expect(palette[shade]).toMatch(/^#[0-9a-f]{6}$/);
        expect(palette[80]).toBe(colour === '#00f' ? '#0000ff' : colour);
        const lightness = BRAND_SHADES.map((shade) => _oklch(palette[shade]).lightness);
        // Rounding to 8 bits a channel can tie two shades at black or white, never reverse them
        lightness.slice(1).forEach((value, index) => expect(value).toBeGreaterThanOrEqual(lightness[index] - 1e-3));
        expect(lightness[0]).toBeLessThan(lightness[15]);
      }
    });

    it("Follows brandWeb's lightness for its own colour", () => {
      // FluentUI's web brand palette's primary shade gives back a palette close to its own, by lightness
      const palette = getBrandPalette('#0f6cbd');
      expect(createLightTheme(palette).colorBrandBackground).toBe('#0f6cbd');
      expect(_oklch(palette[10]).lightness).toBeCloseTo(0.1973, 2);
      expect(_oklch(palette[160]).lightness).toBeCloseTo(0.9607, 2);
    });

    it('Keeps a grey grey, and reduces chroma where a shade would leave sRGB', () => {
      for (const shade of Object.values(getBrandPalette('#808080'))) expect(_oklch(shade).chroma).toBeLessThan(1e-3);
      // A saturated blue's lightest shades can't keep its chroma
      const blue = getBrandPalette('#0000ff');
      expect(_oklch(blue[160]).chroma).toBeLessThan(_oklch(blue[80]).chroma);
    });

    it('Uses the 16 shades given as they are', () => {
      const shades = Object.fromEntries(BRAND_SHADES.map((shade) => [String(shade), `#${String(shade).padStart(6, '0')}`]));
      expect(getBrandPalette(shades)).toEqual(Object.fromEntries(BRAND_SHADES.map((shade) => [shade, `#${String(shade).padStart(6, '0')}`])));
    });

    it("Gets FluentUI's themes of the palette, built once per accent colour", () => {
      expect(getTheme('light', '#8a3ffc')).toEqual(createLightTheme(getBrandPalette('#8a3ffc')));
      expect(getTheme('dark', '#8a3ffc')).toEqual(createDarkTheme(getBrandPalette('#8a3ffc')));
      expect(getTheme('light', '#8a3ffc')).toBe(getTheme('light', '#8a3ffc'));
      expect(getTheme('light', '#8a3ffc').colorBrandBackground).toBe('#8a3ffc');
      expect(getTheme('light', '#8a3ffc')).not.toBe(webLightTheme);
    });
  });

  describe('Favicon', () => {
    // applyFavicon() on a fake document: its `link rel="icon"` given the URL and its type, or a new one; nothing without a URL.

    /**
     * Creates a fake document, with or without a favicon link
     * @param withLink True to give it a `link rel="icon"`
     * @returns The document, its link (if any) and the elements appended to its head
     */
    function _fakeDocument(withLink: boolean) {
      const created = (): Record<string, unknown> => {
        const attributes: Record<string, unknown> = { rel: '', type: 'image/svg+xml', href: 'data:image/svg+xml,…' };
        attributes.removeAttribute = (name: string) => delete attributes[name];
        return attributes;
      };
      const link = withLink ? created() : null;
      const appended: unknown[] = [];
      const document = {
        querySelector: (selector: string) => (selector === 'link[rel="icon"]' ? link : null),
        createElement: () => created(),
        head: { appendChild: (element: unknown) => appended.push(element) },
      };
      return { document: document as unknown as Parameters<typeof applyFavicon>[0], link, appended };
    }

    it("Sets the page's favicon link's URL and type", () => {
      const { document, link } = _fakeDocument(true);
      applyFavicon(document, 'files/assets/icon.png?hash=0123abcd');
      expect(link).toMatchObject({ href: 'files/assets/icon.png?hash=0123abcd', type: 'image/png' });
    });

    it("Keeps showroom's own favicon without a URL", () => {
      const { document, link } = _fakeDocument(true);
      applyFavicon(document);
      expect(link).toMatchObject({ href: 'data:image/svg+xml,…', type: 'image/svg+xml' });
    });

    it('Adds a favicon link to the head without one', () => {
      const { document, appended } = _fakeDocument(false);
      applyFavicon(document, 'files/favicon.ico');
      expect(appended).toEqual([expect.objectContaining({ rel: 'icon', href: 'files/favicon.ico', type: 'image/x-icon' })]);
    });

    it('Types a favicon by its extension, in any case, its query ignored', () => {
      expect(getFaviconType('files/a.SVG?hash=1')).toBe('image/svg+xml');
      expect(getFaviconType('files/a.png#x')).toBe('image/png');
      expect(getFaviconType('files/a.ico')).toBe('image/x-icon');
      expect(getFaviconType('files/a.gif')).toBeUndefined();
    });
  });
});
