/**
 * Showcases in the showroom: the remark plugin placing a showcase block (its header bar, its showcase views and its code pane) in place of its entry
 * point, and a shown virtual file in place of its fence; the showcase frame's iframe, sized by the showcase frame's `resize` messages, or by its
 * manual height from its resize grip, and told the theme, with its console panel over it, or running hidden for a `console` view; and the
 * `markdown` and `source` views
 */

import { useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type Dispatch, type ReactNode } from 'react';
import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  createFitMessage,
  createManualHeightMessage,
  createOutsidePointerMessage,
  createThemeMessage,
  getThemedFrameUrl,
  isFrameMessage,
  type OverhangBox,
  type PressPhase,
} from '../../frame/index.js';
import { HighlightedCode, SegmentedCode, type CodeSegment, type LineMarkers } from '../code/index.js';
import { getFetchedTabUrl, ShownTabView, useLinkedFileContent } from '../showcase-sidebar/index.js';
import { ConsolePanel, getConsoleMinHeight, useConsole, type ConsoleAction, type ConsoleState } from '../console/index.js';
import type { DocumentationEmbed, DocumentationFile, ShowcaseExcerpt, ShowcaseView } from '../../host/index.js';
import { getLanguage } from '../../linked-files/index.js';
import { isSourceView } from '../../markdown/index.js';
import type { LoadedShowcase, ShownShowcase, ShownTab, ShownVirtualFile } from '../host/index.js';
import { ThemeContext } from '../theme/index.js';
import { getResizeGripLabel, ResizeGrip } from './resize/index.js';

// #region Placement

/**
 * Name of the element the remark plugin puts in place of a showcase shown as a block (its fence, or the paragraph holding its link), mapped to the
 * code pane's block by the Markdown component
 */
export const SHOWCASE_BLOCK_ELEMENT = 'showroom-showcase-block';

/**
 * Name of the element the remark plugin puts in place of a shown virtual file's fence (a virtual file with no showcase adapter whose views aren't
 * `source` alone), mapped to its views by the Markdown component
 */
export const SHOWCASE_VIRTUAL_FILE_ELEMENT = 'showroom-virtual-file';

/**
 * Name of the property of those elements holding their showcase's id, or their virtual file's path (as React receives it)
 */
export const SHOWCASE_ID_PROPERTY = 'data-showcase-id';

/**
 * Name of the element the remark plugin puts in place of the paragraph holding an embed's link, mapped to the embedded page by the Markdown component
 */
export const EMBEDDED_PAGE_ELEMENT = 'showroom-embedded-page';

/**
 * Name of the property of that element holding the embedded page's path (as React receives it)
 */
export const EMBEDDED_PAGE_PATH_PROPERTY = 'data-embedded-path';

/**
 * Represents the few fields of a Markdown syntax tree's nodes that placing showcase frames reads and writes
 */
interface _Node {
  type: string;
  children?: _Node[];
  position?: { start: { offset?: number } };
  data?: Record<string, unknown>;
}

/**
 * Represents the options of the remark plugin placing showcase frames
 */
export interface ShowcaseFramesOptions {
  /**
   * The showcases of the documentation file being rendered
   */
  showcases: ShownShowcase[];
  /**
   * The shown virtual files of the documentation file being rendered; none if not given
   */
  virtualFiles?: ShownVirtualFile[];
  /**
   * The embeds of the documentation file being rendered, placed as embedded pages; none if not given (an embedded page's own embeds stay links)
   */
  embeds?: readonly DocumentationEmbed[];
}

/**
 * Checks if showcase views show nothing (`none`)
 * @param views The views
 * @returns True if the views are `none`
 */
function _showsNothing(views: readonly ShowcaseView[]): boolean {
  return views.length === 1 && views[0] === 'none';
}

/**
 * Remark plugin placing showcase blocks. A showcase shown as a block replaces its entry point, found by its offset: a code block showcase's fence,
 * or the paragraph holding its link (one in any other parent stays a link); with the view `none`, its entry point is removed. A linked showcase
 * shown inline stays a link, opening the showcase sidebar. A shown virtual file replaces its fence, or removes it with the view `none`. A showcase
 * whose offset matches no fence or link is skipped, leaving its entry point as it is. Each block is an element named SHOWCASE_BLOCK_ELEMENT, with its
 * showcase's id; each shown virtual file one named SHOWCASE_VIRTUAL_FILE_ELEMENT, with its path. An embed replaces the paragraph holding its link,
 * found by the link's offset, with an element named EMBEDDED_PAGE_ELEMENT, with the embedded page's path (D1298 in PLAN-P44-embedded-pages.md).
 * @param options The showcases, shown virtual files and embeds of the documentation file
 * @returns The transform of the syntax tree
 */
export function remarkShowcaseFrames({ showcases, virtualFiles = [], embeds = [] }: ShowcaseFramesOptions): (tree: unknown) => void {
  return (tree) => {
    if (!showcases.length && !virtualFiles.length && !embeds.length) return;
    const byOffset = new Map(showcases.map((showcase) => [showcase.offset, showcase]));
    const filesByOffset = new Map(virtualFiles.map((file) => [file.offset, file]));
    const embedsByOffset = new Map(embeds.map((embed) => [embed.offset, embed]));
    // By parent, its children to replace with a block, a shown virtual file or an embedded page (or nothing)
    type _Placed = { block?: ShownShowcase; file?: ShownVirtualFile; embed?: DocumentationEmbed };
    const placed = new Map<_Node, Map<_Node, _Placed>>();
    const at = (parent: _Node, child: _Node) => {
      const children = placed.get(parent) ?? new Map<_Node, _Placed>();
      placed.set(parent, children);
      const entry = children.get(child) ?? {};
      children.set(child, entry);
      return entry;
    };
    const visit = (node: _Node, ancestors: _Node[]): void => {
      const offset = node.position?.start.offset;
      const showcase = (node.type === 'code' || node.type === 'link') && offset !== undefined ? byOffset.get(offset) : undefined;
      const file = node.type === 'code' && offset !== undefined ? filesByOffset.get(offset) : undefined;
      if (file && ancestors.length) at(ancestors[ancestors.length - 1], node).file = file;
      const embed = node.type === 'link' && offset !== undefined ? embedsByOffset.get(offset) : undefined;
      if (embed && ancestors[ancestors.length - 1]?.type === 'paragraph' && ancestors.length >= 2) {
        at(ancestors[ancestors.length - 2], ancestors[ancestors.length - 1]).embed = embed;
      }
      if (showcase?.display === 'block') {
        const parent = ancestors[ancestors.length - 1];
        if (node.type === 'code' && parent) {
          at(parent, node).block = showcase;
        } else if (parent?.type === 'paragraph' && ancestors.length >= 2) {
          at(ancestors[ancestors.length - 2], parent).block = showcase;
        }
      }
      node.children?.forEach((child) => visit(child, [...ancestors, node]));
    };
    visit(tree as _Node, []);
    for (const [parent, children] of placed) {
      parent.children = parent.children!.flatMap((child) => {
        const entry = children.get(child);
        if (!entry) return [child];
        if (entry.embed) return [_createEmbeddedPageNode(entry.embed)];
        return entry.block
          ? _showsNothing(entry.block.views)
            ? []
            : [_createBlockNode(entry.block)]
          : entry.file
            ? _showsNothing(entry.file.views)
              ? []
              : [_createVirtualFileNode(entry.file)]
            : [child];
      });
    }
  };
}

/**
 * Creates the syntax tree node of a showcase shown as a block, which becomes a SHOWCASE_BLOCK_ELEMENT element
 * @param showcase The showcase
 * @returns The node
 */
function _createBlockNode(showcase: ShownShowcase): _Node {
  return { type: 'showroomShowcaseBlock', data: { hName: SHOWCASE_BLOCK_ELEMENT, hProperties: { dataShowcaseId: showcase.id } } };
}

/**
 * Creates the syntax tree node of a shown virtual file, which becomes a SHOWCASE_VIRTUAL_FILE_ELEMENT element
 * @param file The shown virtual file
 * @returns The node
 */
function _createVirtualFileNode(file: ShownVirtualFile): _Node {
  return { type: 'showroomVirtualFile', data: { hName: SHOWCASE_VIRTUAL_FILE_ELEMENT, hProperties: { dataShowcaseId: file.path } } };
}

/**
 * Creates the syntax tree node of an embedded page, which becomes an EMBEDDED_PAGE_ELEMENT element
 * @param embed The embed
 * @returns The node
 */
function _createEmbeddedPageNode(embed: DocumentationEmbed): _Node {
  return { type: 'showroomEmbeddedPage', data: { hName: EMBEDDED_PAGE_ELEMENT, hProperties: { dataEmbeddedPath: embed.path } } };
}

// #endregion

// #region Overlays over the page

/**
 * Represents what a showcase frame opted into overlays over the page last reported of its overhang (S19 and P25 in .workflow/)
 */
export interface ShownOverhang {
  /**
   * Height of the whole page, overlays included, in pixels
   */
  height: number;
  /**
   * How far its page is pushed down for overlays reaching above its top, in pixels
   */
  offset: number;
  /**
   * Bottom of its in-flow content, the push included, in pixels
   */
  flow: number;
  /**
   * Boxes of its overlays reaching out of its content
   */
  boxes: OverhangBox[];
  /**
   * True if any overlay shows in it
   */
  open: boolean;
}

/**
 * Width of the content's rectangle in a showcase frame's clip, in pixels: larger than any showcase frame, as its box clips it sideways anyway, so
 * the clip never depends on the showcase frame's width (D922)
 */
export const OVERHANG_CLIP_WIDTH = 100000;

/**
 * Gets the clip of a showcase frame with overlays out: its content's rectangle and each overlay's box, as clockwise rectangles, whose union the
 * nonzero rule fills; `clip-path` clips both painting and hit-testing, so only the overlays cover the page around the showcase frame
 * @param top Top of the content, in the showcase frame's pixels (its push)
 * @param bottom Bottom of the content
 * @param boxes Boxes of the overlays reaching out of it
 * @returns The `clip-path` value
 */
export function getOverhangClipPath(top: number, bottom: number, boxes: readonly OverhangBox[]): string {
  const rectangle = (left: number, rectTop: number, right: number, rectBottom: number) => `M${left} ${rectTop}H${right}V${rectBottom}H${left}Z`;
  const shapes = [rectangle(0, top, OVERHANG_CLIP_WIDTH, bottom), ...boxes.map((box) => rectangle(box.left, box.top, box.right, box.bottom))];
  return `path('${shapes.join('')}')`;
}

/**
 * Represents how a showcase frame's iframe lets its overlays out over the page (getOverhangStyle())
 */
export interface OverhangStyle {
  /**
   * The iframe's height, in pixels: its whole page's
   */
  height: number;
  /**
   * The iframe's top margin, in pixels: minus its push
   */
  marginTop: number;
  /**
   * The iframe's bottom margin, in pixels: minus what is below its content
   */
  marginBottom: number;
  /**
   * The iframe's clip (getOverhangClipPath())
   */
  clipPath: string;
  /**
   * The height it takes on the page, in pixels
   */
  content: number;
  /**
   * True if anything reaches out of its content (a push, or an overlay's box), so its box and its block are raised; false when only its page is
   * taller than its content (its manual height), clipped without raising anything (D1119)
   */
  reaches: boolean;
}

/**
 * Gets how a showcase frame's iframe lets its overlays out over the page: as high as its whole page, pulled up by its push and back by what reaches
 * below its content, so it takes its content's height on the page, and clipped to its content and its overlays
 * @param overhang The showcase frame's overhang
 * @param minHeight Minimum height of its content, in pixels (a block's `demo` view's)
 * @param manualHeight Its manual height, in pixels, standing in for its content's height (the reported `flow` replaced by its push plus it, D1108)
 * @returns The iframe's height, margins and clip, the height it takes on the page, and whether anything reaches out; or undefined when its page is
 * no taller than its content
 */
export function getOverhangStyle(overhang: ShownOverhang, minHeight = 0, manualHeight?: number): OverhangStyle | undefined {
  const flow = manualHeight === undefined ? overhang.flow : overhang.offset + manualHeight;
  const content = Math.max(flow - overhang.offset, minHeight);
  const bottom = overhang.offset + content;
  const height = Math.max(overhang.height, bottom);
  if (overhang.offset <= 0 && height <= bottom) return undefined;
  return {
    height,
    marginTop: -overhang.offset,
    marginBottom: -(height - bottom),
    clipPath: getOverhangClipPath(overhang.offset, bottom, overhang.boxes),
    content,
    reaches: overhang.offset > 0 || overhang.boxes.length > 0,
  };
}

/**
 * Represents a showcase frame in the registry of overlays over the page: its iframe, whether presses outside are relayed to it (opted in and shown),
 * whether an overlay shows in it, whether its overlays are out (its block raised), and when its overlay last opened
 */
export interface OverhangEntry {
  /**
   * Its iframe
   */
  frame: HTMLIFrameElement;
  /**
   * True if presses outside are relayed to it
   */
  relay: boolean;
  /**
   * True if an overlay shows in it
   */
  open: boolean;
  /**
   * True if its overlays are out over the page
   */
  raised: boolean;
  /**
   * Order in which its overlay last opened (higher is later)
   */
  openedAt: number;
}

/**
 * Gets the showcase frames a press outside is relayed to: those relayed to, with an overlay open, other than the one pressed in
 * @param entries The registered showcase frames
 * @param except The showcase frame pressed in, if any
 * @returns The showcase frames to relay the press to
 */
export function getRelayTargets(entries: Iterable<OverhangEntry>, except?: HTMLIFrameElement): OverhangEntry[] {
  return [...entries].filter((entry) => entry.relay && entry.open && entry.frame !== except);
}

/**
 * Gets the raised showcase frame whose overlay opened last, which is raised above the others (D927)
 * @param entries The registered showcase frames
 * @returns Its entry, or undefined when none is raised
 */
export function getTopOverhang<TEntry extends OverhangEntry>(entries: Iterable<TEntry>): TEntry | undefined {
  let top: TEntry | undefined;
  for (const entry of entries) if (entry.raised && (!top || entry.openedAt > top.openedAt)) top = entry;
  return top;
}

/**
 * The registry of showcase frames, on the page and in the showcase sidebar: an external store of the raised one on top, which also relays the
 * showroom's own real presses to them, while any is registered
 */
const _registry = {
  entries: new Map<object, OverhangEntry>(),
  listeners: new Set<() => void>(),
  top: undefined as object | undefined,
  opened: 0,
};

/**
 * Relays a press at a point of the showroom's viewport to every showcase frame it is outside of, in each one's own coordinates
 * @param phase The press's phase
 * @param x Horizontal position of the press in the showroom's viewport
 * @param y Vertical position of the press in the showroom's viewport
 * @param except The showcase frame pressed in, if any
 */
function _relay(phase: PressPhase, x: number, y: number, except?: HTMLIFrameElement): void {
  for (const { frame } of getRelayTargets(_registry.entries.values(), except)) {
    const rect = frame.getBoundingClientRect();
    frame.contentWindow?.postMessage(createOutsidePointerMessage(phase, x - rect.left, y - rect.top), '*');
  }
}

/**
 * Relays the showroom's own real `pointerdown` as the `down` phase of a press outside every showcase frame
 * @param event The event
 */
function _onShowroomPointerDown(event: PointerEvent): void {
  if (event.isTrusted) _relay('down', event.clientX, event.clientY);
}

/**
 * Relays the showroom's own real `click` as the `click` phase of a press outside every showcase frame
 * @param event The event
 */
function _onShowroomClick(event: MouseEvent): void {
  if (event.isTrusted) _relay('click', event.clientX, event.clientY);
}

/**
 * Registers, updates or removes a showcase frame, notifying the components when the raised one on top changes, and listening to the showroom's
 * presses while any is registered
 * @param key The showcase frame's own key
 * @param entry Its entry, or undefined to remove it
 */
function _register(key: object, entry: OverhangEntry | undefined): void {
  const before = _registry.entries.size;
  const previous = _registry.entries.get(key);
  if (entry) {
    // Its overlay opening is the latest
    _registry.entries.set(key, { ...entry, openedAt: entry.open && !previous?.open ? ++_registry.opened : (previous?.openedAt ?? 0) });
  } else {
    _registry.entries.delete(key);
  }
  const after = _registry.entries.size;
  if (!before && after) {
    window.document.addEventListener('pointerdown', _onShowroomPointerDown, true);
    window.document.addEventListener('click', _onShowroomClick, true);
  } else if (before && !after) {
    window.document.removeEventListener('pointerdown', _onShowroomPointerDown, true);
    window.document.removeEventListener('click', _onShowroomClick, true);
  }
  const topEntry = getTopOverhang(_registry.entries.values());
  const top = [..._registry.entries].find(([, value]) => value === topEntry)?.[0];
  if (top !== _registry.top) {
    _registry.top = top;
    _registry.listeners.forEach((listener) => listener());
  }
}

/**
 * Subscribes to the raised showcase frame on top
 * @param listener Called when it changes
 * @returns Unsubscribes
 */
function _subscribe(listener: () => void): () => void {
  _registry.listeners.add(listener);
  return () => void _registry.listeners.delete(listener);
}

// #endregion

// #region Showcase frame

/**
 * Height of a showcase frame's iframe until the showcase frame reports its own, in pixels
 */
export const DEFAULT_FRAME_HEIGHT = 150;

/**
 * Gets the height of a showcase frame's iframe: its whole page's while its page is taller than its content (overlays out, or content past its
 * manual height, opted into overlays over the page), else its manual height, else the height it last reported, else DEFAULT_FRAME_HEIGHT (D1123)
 * @param frame What decides it: the overhang's style (getOverhangStyle(), with the manual height), the manual height, and the reported height
 * @returns The height, in pixels
 */
export function getFrameHeight({ out, manualHeight, height }: { out?: Pick<OverhangStyle, 'height'>; manualHeight?: number; height?: number }): number {
  return out?.height ?? manualHeight ?? height ?? DEFAULT_FRAME_HEIGHT;
}

/**
 * Caps a showcase frame's report at its ceiling, the height it was held at before a reload (D1126): its height, and its overhang's `flow`, never
 * above it, the ceiling following a lower report, as the frame script's held height does
 * @param report The reported height, and its `flow` where opted into overlays over the page
 * @param ceiling The ceiling, in pixels; none when left out
 * @returns The capped height and `flow`, and the ceiling from then on
 */
export function applyHeightCeiling<TReport extends { height: number; flow?: number }>(report: TReport, ceiling?: number): TReport & { ceiling?: number } {
  if (ceiling === undefined) return { ...report };
  const height = Math.min(report.height, ceiling);
  return { ...report, height, ...(report.flow === undefined ? {} : { flow: Math.min(report.flow, height) }), ceiling: height };
}

/**
 * Styles of a showcase frame: its box, holding the iframe and the console panel over it, and the iframe
 */
const _useStyles = makeStyles({
  // The box holds the border, so the console panel's counter and the open console panel sit inside it, whatever the iframe's height
  box: {
    position: 'relative',
    boxSizing: 'border-box',
    margin: `${tokens.spacingVerticalM} 0`,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    overflow: 'hidden',
    // Its own formatting context, so the iframe's negative margins (overlays out) never collapse through it (D920)
    display: 'flow-root',
  },
  boxBlock: { margin: '0', border: 'none', borderRadius: '0' },
  // Overlays out over the page: let out above and below, still clipped sideways, the box raised over what follows it
  boxOut: { overflowX: 'clip', overflowY: 'visible' },
  frame: { display: 'block', width: '100%', border: 'none', backgroundColor: 'transparent' },
  // Running hidden (a console view's): laid out at its real width and height, invisible, in a box with no height that clips it (D570)
  hiddenBox: { height: '0', overflow: 'hidden' },
  hiddenFrame: { opacity: 0, pointerEvents: 'none' },
  // While its resize grip is dragged, so a drag over it never loses the pointer (D1094)
  dragged: { pointerEvents: 'none' },
});

/**
 * Gets a showcase frame's title
 * @param showcase The showcase
 * @returns `Showcase <n> of <documentation file>`
 */
export function getShowcaseFrameTitle(showcase: ShownShowcase): string {
  return `Showcase ${showcase.id.slice(showcase.id.lastIndexOf('#') + 1)} of ${showcase.documentation}`;
}

/**
 * Represents the properties of a showcase frame
 */
export interface ShowcaseFrameProps {
  /**
   * The showcase, whose views load its showcase frame
   */
  showcase: LoadedShowcase;
  /**
   * True for a showcase frame in a block: no margin, no border of its own (the block's)
   */
  block?: boolean;
  /**
   * Minimum height of the iframe, in pixels, however short the showcase frame reports itself (e.g. a block's `demo` view); none by default
   */
  minHeight?: number;
  /**
   * The console panel's state to start with (the tests' server-side rendering sets it, as no message comes there); empty by default, and ignored
   * with `console`
   */
  initialConsole?: ConsoleState;
  /**
   * The console's state and its update function, kept by a block whose `console` view shows them too; the showcase frame keeps its own by default
   */
  console?: [ConsoleState, Dispatch<ConsoleAction>];
  /**
   * False to leave out the console panel over the showcase frame (a block with a `console` view); true by default
   */
  consolePanel?: boolean;
  /**
   * True to run the showcase frame hidden (a `console` view with no `demo` view): laid out at its real width and height, invisible, clipped to no
   * height, out of reach of the pointer, the keyboard and screen readers
   */
  hidden?: boolean;
  /**
   * Called with each height the showcase frame reports (its block keeps the latest, for its "Not built" placeholder): its content's height, without
   * its overlays out, for a showcase opted into overlays over the page
   */
  onResize?: (height: number) => void;
  /**
   * False to keep its overlays in, and relay it no presses, while its views aren't shown (collapsed in the showcase sidebar); true by default
   */
  overhang?: boolean;
  /**
   * The overhang to start with, for a showcase opted into overlays over the page (the tests' server-side rendering sets it, as no message comes there)
   */
  initialOverhang?: ShownOverhang;
  /**
   * Called with the level its block is raised to while its overlays are out: 0 when none is, 1, or 2 for the one whose overlay opened last (D927)
   */
  onOverhang?: (level: number) => void;
  /**
   * How many times it has been asked to reload (its block's reload button): each increase loads it again, in the theme of the moment (D948); 0 by
   * default
   */
  reload?: number;
  /**
   * Its manual height, in pixels, kept by its block (S21 in .workflow/); auto-sized when left out
   */
  manualHeight?: number;
  /**
   * The height its iframe is set back to when it is fitted to its content (D1089): its last auto-sized height
   */
  fitHeight?: number;
  /**
   * How many times it has been fitted to its content: each increase sets its iframe back to `fitHeight` and has the frame script measure again,
   * its growth rule started afresh (D1117); 0 by default
   */
  fit?: number;
  /**
   * Called with each height its resize grip gives (undefined when Escape ends a drag back to auto-sized), and its iframe's height at that moment;
   * given, it has a resize grip under its box (D1109)
   */
  onManualHeight?: (height: number | undefined, from: number) => void;
  /**
   * Called when its resize grip asks to fit it to its content (a double-click, Enter)
   */
  onFit?: () => void;
}

/**
 * Renders a showcase frame: its iframe, the width of the text, as high as the showcase frame reports, in the theme of the ThemeContext, with its
 * console panel over it (unless left out), in a box at least as high as the console panel needs; or hidden. Its URL is set with the theme of the
 * moment: at mount, and again when the showcase's URL changes (a rebuilt showcase frame in `serve`), keeping its height until the showcase frame
 * reports its new one; later themes are only posted to it, so a theme change never reloads it. Its console is cleared on every load (`start`), fed
 * its `console` messages, and told when it is `ready`. Its real presses are relayed to the other showcase frames as presses outside them. Opted into
 * overlays over the page (the showcase's `overlay`, shown), its URL says so, with the setting in force, and its overlays reaching out of its
 * content are drawn over the page around it (its iframe as high as its whole page, pulled back by negative margins, clipped to its content and its
 * overlays, its box raised), and presses outside it are relayed to it. Asked to reload (`reload` increased), it loads its URL again, in the theme of the moment, the same iframe
 * keeping its height until the showcase frame reports its new one (D948). Given `onManualHeight`, a resize grip under its box gives it a manual
 * height, which it keeps whatever it reports (its content scrolling; opted into overlays over the page, told to the frame script and standing in
 * for its content's height, what is past it clipped); fitted to its content (`fit` increased), it is set back to `fitHeight` and the frame script
 * measures again.
 * @param props Properties of the component
 * @returns The showcase frame
 */
export function ShowcaseFrame({
  showcase,
  block = false,
  minHeight,
  initialConsole,
  console,
  consolePanel = true,
  hidden = false,
  onResize,
  overhang: shown = true,
  initialOverhang,
  onOverhang,
  reload = 0,
  manualHeight,
  fitHeight,
  fit = 0,
  onManualHeight,
  onFit,
}: ShowcaseFrameProps): ReactNode {
  const styles = _useStyles();
  const boxId = useId();
  const theme = useContext(ThemeContext);
  const frame = useRef<HTMLIFrameElement>(null);
  // A hidden showcase frame is never opted in (D912): nothing shows it
  const overlay = hidden ? undefined : showcase.overlay;
  const overlays = overlay !== undefined;
  const [loaded, setLoaded] = useState(() => ({ url: showcase.url, overlay, reload, src: getThemedFrameUrl(showcase.url, theme, overlay) }));
  if (loaded.url !== showcase.url || loaded.overlay !== overlay || loaded.reload !== reload) {
    // Adjusting state while rendering, as React recommends for state derived from a changed prop
    setLoaded({ url: showcase.url, overlay, reload, src: getThemedFrameUrl(showcase.url, theme, overlay) });
  }
  const src = loaded.src;
  // Asked to reload with its URL unchanged (the theme too), React sets nothing, so the same URL is set again by hand, as setting `src` navigates
  // even to the same URL; a changed one React sets itself, so it loads once (D948)
  const committed = useRef(loaded);
  // Held (its growth stopped), it stays held through a reload: its height a ceiling for the reloaded page's reports, until it is fitted to its
  // content or gets a new URL (D1126)
  const held = useRef(false);
  const ceiling = useRef<number | undefined>(undefined);
  const latestHeight = useRef<number | undefined>(undefined);
  useEffect(() => {
    const previous = committed.current;
    committed.current = loaded;
    if (loaded.url !== previous.url) {
      held.current = false;
      ceiling.current = undefined;
    } else if (loaded.reload !== previous.reload && held.current) {
      ceiling.current = latestHeight.current;
    }
    if (loaded.reload !== previous.reload && loaded.src === previous.src && frame.current) frame.current.src = loaded.src;
  }, [loaded]);
  const [height, setHeight] = useState<number>();
  useEffect(() => {
    latestHeight.current = height;
  }, [height]);
  const [reported, setReported] = useState<ShownOverhang | undefined>(initialOverhang);
  const [dragging, setDragging] = useState(false);
  // Fitted to its content: back to the height to fit from, its overhang forgotten until the frame script reports again (D1117); a fit at mount (a
  // remount after a "Not built" placeholder) is none
  const [fitted, setFitted] = useState(fit);
  if (fitted !== fit) {
    setFitted(fit);
    setHeight(fitHeight);
    setReported(undefined);
  }
  const own = useConsole(initialConsole);
  const [consoleState, dispatchConsole] = console ?? own;
  const latestOnResize = useRef(onResize);
  useEffect(() => {
    latestOnResize.current = onResize;
  }, [onResize]);

  // Tell the showcase frame the theme on every change, and whenever it is (re)loaded or ready
  const latestTheme = useRef(theme);
  const sendTheme = useCallback(() => frame.current?.contentWindow?.postMessage(createThemeMessage(latestTheme.current), '*'), []);
  useEffect(() => {
    latestTheme.current = theme;
    sendTheme();
  }, [theme, sendTheme]);

  // Tell a showcase frame opted into overlays over the page its manual height on every change, and whenever it is ready (D1108)
  const latestManual = useRef({ overlays, manualHeight });
  const sendManual = useCallback(() => {
    const { overlays: opted, manualHeight: manual } = latestManual.current;
    if (opted) frame.current?.contentWindow?.postMessage(createManualHeightMessage(manual), '*');
  }, []);
  useEffect(() => {
    latestManual.current = { overlays, manualHeight };
    sendManual();
  }, [overlays, manualHeight, sendManual]);

  // Fitted to its content: once its iframe is back to the height to fit from, laid out (reading its height forces it), the frame script is told to
  // measure again
  const postedFit = useRef(fit);
  useEffect(() => {
    if (postedFit.current === fitted || !frame.current) return;
    postedFit.current = fitted;
    held.current = false;
    ceiling.current = undefined;
    void frame.current.offsetHeight;
    if (overlays) frame.current.contentWindow?.postMessage(createManualHeightMessage(), '*');
    frame.current.contentWindow?.postMessage(createFitMessage(), '*');
  }, [fitted, overlays]);

  // Listen to the showcase frame's own messages only
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || !isFrameMessage(event.data)) return;
      const message = event.data;
      if (message.type === 'start') {
        dispatchConsole({ type: 'start' });
        setReported(undefined);
      } else if (message.type === 'pointer') {
        // A press inside it is outside every other showcase frame
        const rect = frame.current.getBoundingClientRect();
        _relay(message.phase, rect.left + message.x, rect.top + message.y, frame.current);
      } else if (message.type === 'console') {
        const { lines, dropped, droppedWarnings, droppedErrors } = message;
        dispatchConsole({ type: 'lines', lines, dropped, droppedWarnings, droppedErrors, now: Date.now() });
      } else if (message.type === 'ready') {
        dispatchConsole({ type: 'ready' });
        sendTheme();
        sendManual();
      } else if (message.type === 'resize') {
        const capped = applyHeightCeiling({ height: message.height, flow: message.flow }, ceiling.current);
        held.current = message.held === true || capped.ceiling !== undefined;
        ceiling.current = capped.ceiling;
        const { height: reportedHeight, flow } = capped;
        const { offset, boxes, open } = message;
        setHeight(reportedHeight);
        const next = offset !== undefined && flow !== undefined ? { height: reportedHeight, offset, flow, boxes: boxes ?? [], open: open ?? false } : undefined;
        setReported(next);
        latestOnResize.current?.(next ? next.flow - next.offset : reportedHeight);
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [sendTheme, sendManual, dispatchConsole]);

  // Overlays out over the page, while shown, from the manual height where it has one; the block raised one level higher for the one whose overlay
  // opened last, and not at all when only its content past its manual height is clipped (D1119)
  const out = overlays && shown && reported ? getOverhangStyle(reported, minHeight, manualHeight) : undefined;
  const relayed = overlays && shown;
  const open = relayed && (reported?.open ?? false);
  const raised = out?.reaches ?? false;
  const [key] = useState<object>(() => ({}));
  useEffect(() => {
    if (!frame.current) return;
    _register(key, { frame: frame.current, relay: relayed, open, raised, openedAt: 0 });
  }, [key, relayed, open, raised]);
  useEffect(() => () => _register(key, undefined), [key]);
  const top = useSyncExternalStore(
    _subscribe,
    () => _registry.top,
    () => undefined,
  );
  const level = raised ? (top === key ? 2 : 1) : 0;
  const latestOnOverhang = useRef(onOverhang);
  useEffect(() => {
    latestOnOverhang.current = onOverhang;
  }, [onOverhang]);
  useEffect(() => latestOnOverhang.current?.(level), [level]);

  const consoleMinHeight = consolePanel && !hidden ? getConsoleMinHeight(consoleState) : 0;
  const frameHeight = getFrameHeight({ out, manualHeight, height });
  const iframe = (
    <iframe
      ref={frame}
      className={mergeClasses(styles.frame, hidden && styles.hiddenFrame, dragging && styles.dragged)}
      src={src}
      title={getShowcaseFrameTitle(showcase)}
      // A hidden showcase frame is loaded at once, as nothing scrolls it into view
      loading={hidden ? undefined : 'lazy'}
      style={{
        height: `${frameHeight}px`,
        ...(minHeight === undefined ? {} : { minHeight: `${minHeight}px` }),
        ...(out ? { marginTop: `${out.marginTop}px`, marginBottom: `${out.marginBottom}px`, clipPath: out.clipPath } : {}),
        colorScheme: theme,
      }}
      onLoad={sendTheme}
      {...(hidden ? { 'aria-hidden': true, tabIndex: -1 } : {})}
    />
  );
  if (hidden) return <div className={styles.hiddenBox}>{iframe}</div>;
  const box = (
    <div
      id={boxId}
      className={mergeClasses(styles.box, block && styles.boxBlock, raised && styles.boxOut)}
      style={{ ...(consoleMinHeight ? { minHeight: `${consoleMinHeight}px` } : {}), ...(level ? { zIndex: level } : {}) }}
      data-overhang={raised ? level : undefined}
    >
      {iframe}
      {consolePanel && <ConsolePanel state={consoleState} dispatch={dispatchConsole} />}
    </div>
  );
  if (!onManualHeight) return box;
  // Shown on the page, the height it takes there: its content's (its manual height, or what it reports)
  const shownHeight = out?.content ?? Math.max(frameHeight, minHeight ?? 0);
  const content = reported ? reported.height - reported.offset : (height ?? shownHeight);
  return (
    <>
      {box}
      <ResizeGrip
        height={shownHeight}
        floor={Math.max(minHeight ?? 0, consoleMinHeight)}
        max={Math.max(shownHeight, content)}
        manual={manualHeight !== undefined}
        label={getResizeGripLabel(getShowcaseFrameTitle(showcase))}
        controls={boxId}
        onChange={(next) => onManualHeight(next, shownHeight)}
        onFit={() => onFit?.()}
        onDragging={setDragging}
      />
    </>
  );
}

// #endregion

// #region Markdown and source views

/**
 * Represents a fence's parts: its opening line, its inside with its language, and its closing line
 */
interface _FenceParts {
  open: string;
  inside?: CodeSegment;
  close?: string;
}

/**
 * Parses a fence, as written at the start of a line (not inside a blockquote or a list item)
 * @param markdown The Markdown source
 * @returns Its parts, or undefined if it isn't such a fence
 */
function _parseFence(markdown: string): _FenceParts | undefined {
  const lines = markdown.split(/\r\n|\r|\n/);
  const open = /^(`{3,}|~{3,})\s*([^\s`~]*)/.exec(lines[0]);
  if (!open || lines.length < 2) return undefined;
  const marker = open[1];
  const last = lines.length - 1;
  const closed = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`).test(lines[last]);
  const inside = lines.slice(1, closed ? last : undefined);
  return {
    open: lines[0],
    ...(inside.length ? { inside: { text: inside.join('\n'), language: open[2].toLowerCase() } } : {}),
    ...(closed ? { close: lines[last] } : {}),
  };
}

/**
 * Splits a showcase's Markdown source (a fence, or a link) into the segments its `markdown` view highlights: a fence's opening and closing lines as
 * Markdown, and its inside as the fence's language; anything else (a link, a fence inside a blockquote or a list item) as Markdown, whole
 * @param markdown The Markdown source, as written
 * @returns The segments, in order
 */
export function splitShowcaseMarkdown(markdown: string): CodeSegment[] {
  const fence = _parseFence(markdown);
  if (!fence) return [{ text: markdown, language: 'md' }];
  return [
    { text: fence.open, language: 'md' },
    ...(fence.inside ? [fence.inside] : []),
    ...(fence.close === undefined ? [] : [{ text: fence.close, language: 'md' }]),
  ];
}

/**
 * Renders a `markdown` view: a showcase's Markdown source as one code block, a fence's lines highlighted as Markdown and its inside as its language
 * @param props Properties of the component: the Markdown source, whether it is in a block (see CodeBlockProps' `view`; a virtual file with no
 * showcase adapter shows its views outside a block), and its lines' markers
 * @returns The code block
 */
export function MarkdownView({ markdown, block = true, markers }: { markdown: string; block?: boolean; markers?: LineMarkers }): ReactNode {
  return <SegmentedCode segments={splitShowcaseMarkdown(markdown)} view={block} markers={markers} />;
}

/**
 * Represents the properties of a `source` view
 */
export interface SourceViewProps {
  /**
   * The tab of the file it shows
   */
  tab: ShownTab;
  /**
   * The shown documentation files
   */
  documentation: DocumentationFile[];
  /**
   * The markers of the file's lines
   */
  markers?: LineMarkers;
  /**
   * The excerpt it shows, if its lines were resolved (see CodeBlockProps' `excerpt`); the whole file otherwise
   */
  excerpt?: ShowcaseExcerpt;
}

/**
 * Renders a showcase's `source` view: the tab of the file it shows (its entry point's, or the file its marker names), highlighted as a code block
 * (a linked file fetched once shown), the excerpt alone where it has one, its lines dedented by the prefix they all share (D1017, D1032), or why it can't be shown
 * @param props Properties of the component
 * @returns The code block, or the message
 */
export function SourceView({ tab, documentation, markers, excerpt }: SourceViewProps): ReactNode {
  const content = useLinkedFileContent(getFetchedTabUrl(tab));
  const lines = excerpt?.lines.length ? excerpt.lines : undefined;
  return <ShownTabView tab={tab} documentation={documentation} content={content} view markers={markers} excerpt={lines} dedent />;
}

/**
 * Styles of a shown virtual file's views
 */
const _useFileStyles = makeStyles({
  views: { margin: `${tokens.spacingVerticalM} 0`, display: 'flex', flexDirection: 'column', rowGap: tokens.spacingVerticalS },
});

/**
 * Renders a shown virtual file (a virtual file with no showcase adapter): its views alone, with no header bar or code pane; `source` as its
 * content, highlighted in its extension's language, as an ordinary code block, or its excerpt alone, dedented by the prefix its lines share
 * @param props Properties of the component: the shown virtual file
 * @returns Its views
 */
export function VirtualFileViews({ file }: { file: ShownVirtualFile }): ReactNode {
  const styles = _useFileStyles();
  return (
    <div className={styles.views}>
      {/* Keyed by position, as source views may repeat */}
      {file.views.map((view, index) =>
        view === 'markdown' ? (
          <MarkdownView key={index} markdown={file.markdown} block={false} />
        ) : isSourceView(view) ? (
          <HighlightedCode
            key={index}
            content={file.content}
            language={getLanguage(file.path)}
            excerpt={view.excerpt?.lines.length ? view.excerpt.lines : undefined}
            dedent
          />
        ) : null,
      )}
    </div>
  );
}

// #endregion
