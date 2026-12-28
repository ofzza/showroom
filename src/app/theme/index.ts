/**
 * The showroom's theme: FluentUI's light and dark themes, of its web brand palette or of `showroom.json`'s accent colour, starting from the toggle's
 * choice kept in `localStorage`, else the configured default theme, else the browser's preference; and the page's favicon. Every access to `window`
 * is guarded or in an effect, so the application also renders on the server.
 */

import { createContext, useEffect } from 'react';
import { createDarkTheme, createLightTheme, webDarkTheme, webLightTheme, type BrandVariants, type Theme } from '@fluentui/react-components';

// #region Themes

/**
 * Represents the name of a theme
 */
export type ThemeName = 'light' | 'dark';

/**
 * Context holding the current theme's name, for the components that pass it on outside FluentUI (the showcase frames), without remounting them
 * when it changes
 */
export const ThemeContext = createContext<ThemeName>('light');

/**
 * Key under which the toggle's choice of theme is kept in `localStorage`
 */
export const THEME_STORAGE_KEY = 'showroom-theme';

/**
 * Represents an accent colour, as `showroom.json`'s `styling.accentColor` gives it: a hex colour, or the 16 shades of a brand palette by their keys
 */
export type AccentColor = string | Record<string, string>;

/**
 * The themes built for each accent colour so far, by the accent colour as JSON, so each is built once
 */
const _themes = new Map<string, { light: Theme; dark: Theme }>();

/**
 * Gets the FluentUI theme of a theme name (D1270 in PLAN-P43-styling.md)
 * @param name Name of the theme
 * @param accent The accent colour, if one is configured
 * @returns FluentUI's web light or dark theme without an accent colour; else the light or dark theme of its brand palette (see getBrandPalette()),
 * built once per accent colour
 */
export function getTheme(name: ThemeName, accent?: AccentColor): Theme {
  if (accent === undefined) return name === 'dark' ? webDarkTheme : webLightTheme;
  const key = JSON.stringify(accent);
  let themes = _themes.get(key);
  if (!themes) {
    const palette = getBrandPalette(accent);
    themes = { light: createLightTheme(palette), dark: createDarkTheme(palette) };
    _themes.set(key, themes);
  }
  return themes[name];
}

/**
 * Gets the theme to start with (D1272 in PLAN-P43-styling.md): the toggle's earlier choice if one is kept, otherwise the configured default theme
 * (`light` or `dark`), otherwise (`system`, or none configured) the browser's `prefers-color-scheme`, and light when none of them can be read (e.g. on
 * the server, or when storage is blocked)
 * @param defaultTheme The configured default theme, if any
 * @returns Name of the theme
 */
export function getInitialTheme(defaultTheme?: ThemeName | 'system'): ThemeName {
  if (typeof window === 'undefined') {
    return defaultTheme === 'dark' ? 'dark' : 'light';
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // Storage can be unavailable (e.g. blocked site data); fall back to the default theme, or the browser's preference
  }
  if (defaultTheme === 'light' || defaultTheme === 'dark') {
    return defaultTheme;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/**
 * Keeps the toggle's choice of theme in `localStorage`, ignoring storage that is unavailable
 * @param name Name of the theme
 */
export function storeTheme(name: ThemeName): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, name);
  } catch {
    // Storage can be unavailable; the choice then only lasts until the page is reloaded
  }
}

/**
 * Styles the page's `body` for a theme: no margin, and the theme's background, so the page follows the theme everywhere
 * @param name Name of the theme
 */
export function useBodyStyle(name: ThemeName): void {
  useEffect(() => {
    const theme = getTheme(name);
    document.body.style.margin = '0';
    document.body.style.background = theme.colorNeutralBackground1;
    document.body.style.colorScheme = name;
  }, [name]);
}

// #endregion

// #region Brand palette

/**
 * Keys of a brand palette's 16 shades, darkest first
 */
export const BRAND_SHADES = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160] as const;

/**
 * The OKLCH lightness of each shade of FluentUI's web brand palette (`brandWeb`, `@fluentui/tokens`), in `BRAND_SHADES`' order: the profile a
 * generated palette follows
 */
const _BRAND_WEB_LIGHTNESS = [
  0.1973, 0.2478, 0.292, 0.3412, 0.3883, 0.4364, 0.4764, 0.5263, 0.611, 0.6863, 0.725, 0.7617, 0.8117, 0.8634, 0.9101, 0.9607,
] as const;

/**
 * Index of the primary shade, 80, in `BRAND_SHADES`
 */
const _PRIMARY = BRAND_SHADES.indexOf(80);

/**
 * Gets the brand palette of an accent colour (D1270 in PLAN-P43-styling.md): its 16 shades as they are given, or generated from a hex colour in
 * OKLCH, keeping its hue and chroma, each shade's lightness following `brandWeb`'s profile rescaled so shade 80 is the colour itself (below it,
 * from black to the colour; above it, from the colour to white), its chroma reduced where the shade would fall outside sRGB
 * @param accent The accent colour: a hex colour (`#rgb` or `#rrggbb`), or 16 shades by their keys
 * @returns The palette, every shade a lower-case `#rrggbb` hex colour where generated
 */
export function getBrandPalette(accent: AccentColor): BrandVariants {
  if (typeof accent !== 'string') return Object.fromEntries(BRAND_SHADES.map((shade) => [shade, accent[shade]])) as unknown as BrandVariants;
  const hex = _normaliseHex(accent);
  const [lightness, chroma, hue] = _toOklch(_parseHex(hex));
  const primary = _BRAND_WEB_LIGHTNESS[_PRIMARY];
  const shades = BRAND_SHADES.map((shade, index) => {
    if (index === _PRIMARY) return [shade, hex];
    const profile = _BRAND_WEB_LIGHTNESS[index];
    const shifted = index < _PRIMARY ? (profile / primary) * lightness : lightness + ((profile - primary) / (1 - primary)) * (1 - lightness);
    return [shade, _toHex(_fitToSrgb(shifted, chroma, hue))];
  });
  return Object.fromEntries(shades) as unknown as BrandVariants;
}

/**
 * Gets a hex colour as lower-case `#rrggbb`
 * @param hex The colour: `#rgb` or `#rrggbb`, in any case
 * @returns The colour as `#rrggbb`
 */
function _normaliseHex(hex: string): string {
  const digits = hex.slice(1).toLowerCase();
  return `#${digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits}`;
}

/**
 * Parses a `#rrggbb` hex colour
 * @param hex The colour
 * @returns Its red, green and blue, each from 0 to 1
 */
function _parseHex(hex: string): [number, number, number] {
  return [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255) as [number, number, number];
}

/**
 * Gets an sRGB colour as a hex colour, each channel clamped and rounded
 * @param rgb Its red, green and blue, each from 0 to 1
 * @returns The colour as `#rrggbb`
 */
function _toHex(rgb: readonly number[]): string {
  return `#${rgb
    .map((channel) =>
      Math.round(Math.min(1, Math.max(0, channel)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/**
 * Converts an sRGB colour to OKLCH
 * @param rgb Its red, green and blue, each from 0 to 1
 * @returns Its lightness, chroma and hue (in radians; 0 for a grey)
 */
function _toOklch(rgb: readonly number[]): [number, number, number] {
  const [r, g, b] = rgb.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const chroma = Math.hypot(a, bb);
  return [lightness, chroma, chroma < 1e-6 ? 0 : Math.atan2(bb, a)];
}

/**
 * Converts an OKLCH colour to linear sRGB, its channels left unclamped
 * @param lightness Its lightness
 * @param chroma Its chroma
 * @param hue Its hue, in radians
 * @returns Its linear red, green and blue
 */
function _toLinearSrgb(lightness: number, chroma: number, hue: number): [number, number, number] {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/**
 * Gets an OKLCH colour in sRGB, its chroma reduced (by bisection) until it fits
 * @param lightness Its lightness, from 0 to 1
 * @param chroma Its chroma
 * @param hue Its hue, in radians
 * @returns Its red, green and blue, each from 0 to 1
 */
function _fitToSrgb(lightness: number, chroma: number, hue: number): [number, number, number] {
  const fits = (candidate: number) => _toLinearSrgb(lightness, candidate, hue).every((channel) => channel >= -1e-4 && channel <= 1 + 1e-4);
  let fitting = fits(chroma) ? chroma : 0;
  if (fitting !== chroma) {
    let over = chroma;
    for (let step = 0; step < 24; step++) {
      const middle = (fitting + over) / 2;
      if (fits(middle)) fitting = middle;
      else over = middle;
    }
  }
  return _toLinearSrgb(lightness, fitting, hue).map((channel) => {
    const clamped = Math.min(1, Math.max(0, channel));
    return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
  }) as [number, number, number];
}

// #endregion

// #region Favicon

/**
 * Gets a favicon's content type from its URL's extension
 * @param url The favicon's URL, its query ignored
 * @returns `image/svg+xml`, `image/png` or `image/x-icon`; undefined for another extension
 */
export function getFaviconType(url: string): string | undefined {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.svg')) return 'image/svg+xml';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.ico')) return 'image/x-icon';
  return undefined;
}

/**
 * Sets the page's favicon (D1271 in PLAN-P43-styling.md): the `link rel="icon"` of `index.html` (or a new one in the head, without it) gets the URL
 * and the type of its extension; without a URL, `showroom`'s own inline favicon stays
 * @param document The page's document
 * @param url The favicon's URL (the shown styling's), if any
 */
export function applyFavicon(document: Pick<Document, 'querySelector' | 'createElement' | 'head'>, url?: string): void {
  if (url === undefined) return;
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  const type = getFaviconType(url);
  if (type) link.type = type;
  else link.removeAttribute('type');
  link.href = url;
}

// #endregion
