/**
 * The Narrow layout's breakpoint, derived from `showroom.json`'s `styling`: the lengths a media query takes, the layout's own spacing, and the
 * derivation (D1320 in PLAN-P45-narrow-breakpoint.md). Node-free, so `showroom.json`'s validation, `check`, the shown host information and the
 * showroom's tests can all use it; internal, never re-exported.
 */

import type { StylingConfiguration } from '../configuration/index.js';

// #region Lengths

/**
 * Matches a length a media query takes as it is: a positive number (`12`, `12.5` or `.5`) directly followed by `px`, `em` or `rem`
 */
const _MEDIA_LENGTH = /^(?:\d+(?:\.\d+)?|\.\d+)(px|em|rem)$/;

/**
 * Checks if a value is a media length: a positive number directly followed by `px`, `em` or `rem`, with no spaces, sign or exponent
 * @param value The value
 * @returns True if it is one
 */
export function isMediaLength(value: unknown): value is string {
  return typeof value === 'string' && _MEDIA_LENGTH.test(value) && parseFloat(value) > 0;
}

/**
 * Gets a media length's unit
 * @param value The media length
 * @returns Its unit, or undefined if the value isn't a media length
 */
export function getMediaLengthUnit(value: string): 'px' | 'em' | 'rem' | undefined {
  return isMediaLength(value) ? (_MEDIA_LENGTH.exec(value)![1] as 'px' | 'em' | 'rem') : undefined;
}

// #endregion

// #region Breakpoint

/**
 * The Navigation's default width, as a media length (`NAVIGATION_WIDTH` in `src/app/layout/`, whose test keeps the two equal)
 */
export const DEFAULT_NAVIGATION_WIDTH = '320px';

/**
 * The layout's own horizontal spacing beside the inline Navigation: the content's padding on each side (twice FluentUI's `spacingHorizontalXXL`,
 * which `src/app/layout/`'s test keeps equal), the Navigation and the content having no gap between them
 */
export const LAYOUT_SPACING = '48px';

/**
 * The Narrow layout's breakpoint when it isn't derived, in pixels
 */
export const DEFAULT_NARROW_BREAKPOINT = 768;

/**
 * Gets the Narrow layout's breakpoint derived from the styling (D1315–D1317 in SPEC-S26-narrow-breakpoint.md): the Navigation's width, the
 * content's minimum width and the layout's spacing, summed by a `calc()` a media query takes; derived only when `contentMinWidth` is a media length
 * and `navigationWidth` is left out or one too
 * @param styling The styling, if any
 * @returns The breakpoint (e.g. `calc(320px + 25rem + 48px)`), or undefined where it isn't derived (the default applies)
 */
export function getNarrowBreakpoint(styling?: StylingConfiguration): string | undefined {
  const contentMinWidth = styling?.contentMinWidth;
  if (!isMediaLength(contentMinWidth)) return undefined;
  const navigationWidth = styling?.navigationWidth ?? DEFAULT_NAVIGATION_WIDTH;
  if (!isMediaLength(navigationWidth)) return undefined;
  return `calc(${navigationWidth} + ${contentMinWidth} + ${LAYOUT_SPACING})`;
}

// #endregion
