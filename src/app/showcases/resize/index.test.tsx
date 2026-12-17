/**
 * Tests of the resize grip: its helpers, and the grip rendered on the server
 */

import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FluentProvider, SSRProvider, webLightTheme } from '@fluentui/react-components';
import {
  RESIZE_GRIP_DRAG_THRESHOLD,
  RESIZE_GRIP_HIT_HEIGHT,
  RESIZE_GRIP_PAGE_STEP,
  RESIZE_GRIP_STEP,
  ResizeGrip,
  getDraggedHeight,
  getKeyedHeight,
  getResizeGripLabel,
  getResizeGripValueText,
} from './index.js';

describe('app/showcases/resize', () => {
  // Tests the resize grip's pure helpers on hand-written heights and keys, and the grip rendered on the server (its role and ARIA values). The drag,
  // the double-click, Escape, touch and the keys' focus are checked by the user in a browser (D1113 in .workflow/PLAN-P36-manual-height.md).

  it('Keeps its constants as specified', () => {
    // See D1094, D1097 and D1098 (SPEC-S21-manual-height.md)
    expect([RESIZE_GRIP_DRAG_THRESHOLD, RESIZE_GRIP_STEP, RESIZE_GRIP_PAGE_STEP, RESIZE_GRIP_HIT_HEIGHT]).toEqual([3, 10, 100, 24]);
  });

  it('Moves the height by how far the pointer moved, whole, never below the floor', () => {
    expect(getDraggedHeight(150, 40, 32)).toBe(190);
    expect(getDraggedHeight(150, -40.6, 32)).toBe(109);
    expect(getDraggedHeight(150, -200, 32)).toBe(32);
  });

  it('Makes it taller with ArrowDown and Page Down, shorter with ArrowUp and Page Up, by a step or a page with Shift', () => {
    expect(getKeyedHeight('ArrowDown', false, 150, 32)).toBe(160);
    expect(getKeyedHeight('ArrowUp', false, 150, 32)).toBe(140);
    expect(getKeyedHeight('ArrowDown', true, 150, 32)).toBe(250);
    expect(getKeyedHeight('ArrowUp', true, 150, 32)).toBe(50);
    expect(getKeyedHeight('PageDown', false, 150, 32)).toBe(250);
    expect(getKeyedHeight('PageUp', false, 150, 32)).toBe(50);
    // Never below the floor
    expect(getKeyedHeight('PageUp', false, 100, 32)).toBe(32);
    expect(getKeyedHeight('ArrowUp', false, 35, 32)).toBe(32);
  });

  it('Takes it to its floor with Home, fits it with Enter, and handles no other key', () => {
    expect(getKeyedHeight('Home', false, 150, 32)).toBe(32);
    expect(getKeyedHeight('Enter', false, 150, 32)).toBe('fit');
    for (const key of ['End', 'ArrowLeft', 'Escape', ' ', 'a']) expect(getKeyedHeight(key, false, 150, 32)).toBeUndefined();
  });

  it('Says its height and whether it is manual, and names its showcase frame', () => {
    expect(getResizeGripValueText(240.4, true)).toBe('240 px, manual');
    expect(getResizeGripValueText(150, false)).toBe('150 px, fits content');
    expect(getResizeGripLabel('Showcase 2 of README.md')).toBe('Resize Showcase 2 of README.md');
  });

  it('Renders a focusable horizontal separator with its values', () => {
    const html = renderToString(
      <SSRProvider>
        <FluentProvider theme={webLightTheme}>
          <ResizeGrip height={150} floor={32} max={90} manual={false} label="Resize it" controls="box" onChange={() => undefined} onFit={() => undefined} />
        </FluentProvider>
      </SSRProvider>,
    );
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-orientation="horizontal"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-valuenow="150"');
    expect(html).toContain('aria-valuemin="32"');
    // Never less than its own height
    expect(html).toContain('aria-valuemax="150"');
    expect(html).toContain('aria-valuetext="150 px, fits content"');
    expect(html).toContain('aria-label="Resize it"');
    expect(html).toContain('aria-controls="box"');
  });
});
