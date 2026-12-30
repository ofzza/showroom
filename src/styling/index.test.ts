/**
 * Tests of the Narrow layout's breakpoint derived from the styling
 */

import { describe, it, expect } from 'vitest';
import { DEFAULT_NARROW_BREAKPOINT, DEFAULT_NAVIGATION_WIDTH, LAYOUT_SPACING, getMediaLengthUnit, getNarrowBreakpoint, isMediaLength } from './index.js';

describe('styling', () => {
  // Tests the Node-free helpers on hand-written values and stylings.

  it('Takes a positive number directly followed by px, em or rem as a media length', () => {
    for (const value of ['768px', '48em', '30rem', '12.5px', '.5em', '0.1rem']) expect(isMediaLength(value)).toBe(true);
  });

  it('Refuses every other value as a media length', () => {
    for (const value of ['', '0px', '0', '768', '-5px', '+5px', '5 px', ' 5px', '5px ', '5PX', '5vw', '50%', '1e3px', '5.px', 'calc(5px + 1em)', 'none'])
      expect(isMediaLength(value)).toBe(false);
    expect(isMediaLength(768)).toBe(false);
    expect(isMediaLength(undefined)).toBe(false);
  });

  it("Gets a media length's unit", () => {
    expect(getMediaLengthUnit('768px')).toBe('px');
    expect(getMediaLengthUnit('48em')).toBe('em');
    expect(getMediaLengthUnit('30rem')).toBe('rem');
    expect(getMediaLengthUnit('calc(5px)')).toBeUndefined();
  });

  it('Keeps the defaults', () => {
    expect(DEFAULT_NAVIGATION_WIDTH).toBe('320px');
    expect(LAYOUT_SPACING).toBe('48px');
    expect(DEFAULT_NARROW_BREAKPOINT).toBe(768);
  });

  it("Derives the breakpoint from the Navigation's width, the content's minimum width and the layout's spacing", () => {
    expect(getNarrowBreakpoint({ contentMinWidth: '400px' })).toBe('calc(320px + 400px + 48px)');
    expect(getNarrowBreakpoint({ navigationWidth: '20rem', contentMinWidth: '30em' })).toBe('calc(20rem + 30em + 48px)');
    expect(getNarrowBreakpoint({ navigationWidth: '18.5em', contentMinWidth: '.5rem', contentMaxWidth: 'none' })).toBe('calc(18.5em + .5rem + 48px)');
  });

  it("Derives none without a content's minimum width, or with a Navigation width a media query can't take", () => {
    expect(getNarrowBreakpoint()).toBeUndefined();
    expect(getNarrowBreakpoint({})).toBeUndefined();
    expect(getNarrowBreakpoint({ navigationWidth: '20rem' })).toBeUndefined();
    for (const navigationWidth of ['calc(10rem + 20px)', '25%', 'clamp(200px, 20vw, 400px)', '20vw'])
      expect(getNarrowBreakpoint({ navigationWidth, contentMinWidth: '400px' })).toBeUndefined();
    // Validation refuses it, but the derivation never trusts it
    expect(getNarrowBreakpoint({ contentMinWidth: 'calc(1px)' })).toBeUndefined();
  });
});
