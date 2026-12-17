/**
 * The resize grip: the bar under a showcase frame in its `demo` view that the reader drags (or moves with the arrow keys) to give it a manual height,
 * or double-clicks (or presses Enter on) to fit it to its content (S21 and P36 in .workflow/); a window splitter (`role="separator"`), working with
 * a mouse, a pen and a finger, and its pure helpers
 */

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';

// #region Helpers

/**
 * How far the pointer moves, in pixels, before a press on the resize grip starts a drag, so a double-click never gives a manual height first (D1094)
 */
export const RESIZE_GRIP_DRAG_THRESHOLD = 3;

/**
 * How far an arrow key moves the resize grip, in pixels
 */
export const RESIZE_GRIP_STEP = 10;

/**
 * How far Shift with an arrow key, Page Up and Page Down move the resize grip, in pixels
 */
export const RESIZE_GRIP_PAGE_STEP = 100;

/**
 * Height of the resize grip's hit area, in pixels: at least WCAG 2.5.8's target size (D1097)
 */
export const RESIZE_GRIP_HIT_HEIGHT = 24;

/**
 * Gets the height a drag gives: the height it started from moved by how far the pointer moved, whole, never below the floor
 * @param start The height when the drag started, in pixels
 * @param delta How far the pointer moved down since (up is negative), in pixels
 * @param floor The least height, in pixels
 * @returns The height, in pixels
 */
export function getDraggedHeight(start: number, delta: number, floor: number): number {
  return Math.max(floor, Math.round(start + delta));
}

/**
 * Gets what a key pressed on the focused resize grip does: ArrowDown and Page Down make it taller, ArrowUp and Page Up shorter (by RESIZE_GRIP_STEP,
 * or RESIZE_GRIP_PAGE_STEP with Shift and for the page keys), Home takes it to its floor, and Enter fits it to its content (D1098, D1120)
 * @param key The key, as `KeyboardEvent.key` names it
 * @param shiftKey True if Shift is held
 * @param height The height it has, in pixels
 * @param floor The least height, in pixels
 * @returns The new height, never below the floor; `'fit'` for Enter; or undefined for a key it doesn't handle
 */
export function getKeyedHeight(key: string, shiftKey: boolean, height: number, floor: number): number | 'fit' | undefined {
  const step = shiftKey ? RESIZE_GRIP_PAGE_STEP : RESIZE_GRIP_STEP;
  const moves: Record<string, number> = { ArrowDown: step, ArrowUp: -step, PageDown: RESIZE_GRIP_PAGE_STEP, PageUp: -RESIZE_GRIP_PAGE_STEP };
  if (key === 'Enter') return 'fit';
  if (key === 'Home') return floor;
  return key in moves ? Math.max(floor, Math.round(height + moves[key])) : undefined;
}

/**
 * Gets the resize grip's value text, for screen readers
 * @param height The showcase frame's height, in pixels
 * @param manual True if it has a manual height
 * @returns `<n> px, manual`, or `<n> px, fits content`
 */
export function getResizeGripValueText(height: number, manual: boolean): string {
  return `${Math.round(height)} px, ${manual ? 'manual' : 'fits content'}`;
}

/**
 * Gets the resize grip's accessible name, naming its showcase frame
 * @param title The showcase frame's title (`getShowcaseFrameTitle()`)
 * @returns `Resize <title>`
 */
export function getResizeGripLabel(title: string): string {
  return `Resize ${title}`;
}

// #endregion

// #region Resize grip

/**
 * Styles of the resize grip: a hit area as wide as the showcase frame, holding a thin bar, darker on hover, focus and drag
 */
const _useStyles = makeStyles({
  grip: {
    position: 'relative',
    height: `${RESIZE_GRIP_HIT_HEIGHT}px`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'row-resize',
    // A vertical drag never scrolls the page, nor selects its text (D1097, D1120)
    touchAction: 'none',
    userSelect: 'none',
    outlineStyle: 'none',
    ':hover': { '& > span': { backgroundColor: tokens.colorNeutralStrokeAccessible } },
    ':focus-visible': {
      outline: `${tokens.strokeWidthThick} solid ${tokens.colorStrokeFocus2}`,
      outlineOffset: `-${tokens.strokeWidthThick}`,
      '& > span': { backgroundColor: tokens.colorNeutralStrokeAccessible },
    },
  },
  bar: {
    display: 'block',
    width: '40px',
    height: '4px',
    borderRadius: tokens.borderRadiusCircular,
    backgroundColor: tokens.colorNeutralStroke1,
    pointerEvents: 'none',
  },
  dragging: { backgroundColor: tokens.colorNeutralStrokeAccessiblePressed },
});

/**
 * Represents the properties of a resize grip
 */
export interface ResizeGripProps {
  /**
   * The showcase frame's height, in pixels (its iframe's)
   */
  height: number;
  /**
   * The least height a drag or a key gives, in pixels (D1083)
   */
  floor: number;
  /**
   * The greatest height it announces (`aria-valuemax`), in pixels: the larger of its height and its content's last reported height (D1121)
   */
  max: number;
  /**
   * True if the showcase frame has a manual height
   */
  manual: boolean;
  /**
   * Its accessible name (`getResizeGripLabel()`)
   */
  label: string;
  /**
   * Id of the showcase frame's box it resizes
   */
  controls?: string;
  /**
   * Called with each height a drag or a key gives; with undefined when Escape ends a drag that started auto-sized, back to it
   */
  onChange: (height: number | undefined) => void;
  /**
   * Called to fit the showcase frame to its content (a double-click, Enter)
   */
  onFit: () => void;
  /**
   * Called when a drag starts (true) and ends (false)
   */
  onDragging?: (dragging: boolean) => void;
}

/**
 * Represents a press on the resize grip: its pointer, where it started, the height then (and whether it was manual), and whether it moved far
 * enough to be a drag
 */
interface _Press {
  pointer: number;
  y: number;
  height: number;
  manual: boolean;
  moved: boolean;
}

/**
 * Renders the resize grip under a showcase frame: dragged with the pointer captured (nothing until it moved RESIZE_GRIP_DRAG_THRESHOLD), Escape
 * putting back the height and the mode from before the drag; double-clicked to fit to content (not after a drag); keyed while focused
 * @param props Properties of the component
 * @returns The resize grip
 */
export function ResizeGrip({ height, floor, max, manual, label, controls, onChange, onFit, onDragging }: ResizeGripProps): ReactNode {
  const styles = _useStyles();
  const press = useRef<_Press | undefined>(undefined);
  // Whether the pointer moved past the threshold since the last press, so a double-click ending a drag never fits
  const dragged = useRef(false);
  const [dragging, setDragging] = useState(false);
  const latest = useRef({ floor, onChange, onDragging });
  useEffect(() => {
    latest.current = { floor, onChange, onDragging };
  }, [floor, onChange, onDragging]);

  const end = useCallback((element?: Element) => {
    const current = press.current;
    press.current = undefined;
    if (current && element?.hasPointerCapture?.(current.pointer)) element.releasePointerCapture(current.pointer);
    if (current?.moved) {
      setDragging(false);
      latest.current.onDragging?.(false);
    }
  }, []);

  // While dragging: Escape puts back what was before, caught before anything else (the showcase sidebar's drawer closes on it too); nothing on the
  // page is selected
  useEffect(() => {
    if (!dragging) return;
    const root = window.document.documentElement;
    const userSelect = root.style.userSelect;
    root.style.userSelect = 'none';
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !press.current) return;
      event.preventDefault();
      event.stopPropagation();
      const { height: before, manual: wasManual } = press.current;
      latest.current.onChange(wasManual ? before : undefined);
      end();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      root.style.userSelect = userSelect;
    };
  }, [dragging, end]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // Never preventDefault(): the relay of presses and the double-click still see it (D1120)
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    press.current = { pointer: event.pointerId, y: event.clientY, height, manual, moved: false };
    dragged.current = false;
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = press.current;
    if (!current || event.pointerId !== current.pointer) return;
    const delta = event.clientY - current.y;
    if (!current.moved) {
      if (Math.abs(delta) < RESIZE_GRIP_DRAG_THRESHOLD) return;
      current.moved = true;
      dragged.current = true;
      setDragging(true);
      latest.current.onDragging?.(true);
    }
    latest.current.onChange(getDraggedHeight(current.height, delta, latest.current.floor));
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (press.current && event.pointerId === press.current.pointer) end(event.currentTarget);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (press.current?.moved) return;
    const next = getKeyedHeight(event.key, event.shiftKey, height, floor);
    if (next === undefined) return;
    event.preventDefault();
    if (next === 'fit') onFit();
    else onChange(next);
  };

  return (
    <div
      className={styles.grip}
      role="separator"
      aria-orientation="horizontal"
      tabIndex={0}
      aria-valuenow={Math.round(height)}
      aria-valuemin={Math.round(floor)}
      aria-valuemax={Math.round(Math.max(max, height))}
      aria-valuetext={getResizeGripValueText(height, manual)}
      aria-label={label}
      aria-controls={controls}
      data-resize-grip=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onDoubleClick={() => {
        if (!dragged.current) onFit();
      }}
      onKeyDown={onKeyDown}
    >
      <span className={mergeClasses(styles.bar, dragging && styles.dragging)} />
    </div>
  );
}

// #endregion
