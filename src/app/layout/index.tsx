/**
 * The showroom's layout: a header with the project's name and version and the theme toggle, the navigation, and the page. On a wide viewport the
 * navigation is an inline drawer that stays in view; in the Narrow layout, an overlay drawer opened by the header's menu button.
 */

import { createContext, useContext, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Badge,
  Button,
  DrawerBody,
  DrawerHeader,
  DrawerHeaderTitle,
  InlineDrawer,
  Link,
  OverlayDrawer,
  Switch,
  makeStyles,
  mergeClasses,
  tokens,
  type GriffelStyle,
} from '@fluentui/react-components';
import { ChevronDown16Regular, ChevronRight16Regular, Dismiss24Regular, Document16Regular, Navigation24Regular, Open16Regular } from '@fluentui/react-icons';
import type { ProjectInformation } from '../../host/index.js';
import type { ShownStyling } from '../host/index.js';
import { getCurrentItemHref, isNavigationGroupExpanded, type ShownNavigationItem } from '../navigation/index.js';
import { formatRoute } from '../routing/index.js';
import type { ThemeName } from '../theme/index.js';

// #region Styles

/**
 * Media query matching a viewport of the Narrow layout, below the showroom's default breakpoint of 768 px, used where the breakpoint isn't derived
 * (see getNarrowViewport()); every style that differs in the Narrow layout uses the media query in force, so the layout switches through CSS alone,
 * and server-side rendering and the first paint agree
 */
export const NARROW_VIEWPORT = '@media (max-width: 767.98px)';

/**
 * Gets the media query matching a viewport of the Narrow layout (D1323 in PLAN-P45-narrow-breakpoint.md): below the derived breakpoint, in the form
 * `NARROW_VIEWPORT` has, else `NARROW_VIEWPORT` itself
 * @param breakpoint The derived breakpoint (`ShownStyling.narrowBreakpoint`), if any
 * @returns The media query
 */
export function getNarrowViewport(breakpoint?: string): string {
  return breakpoint === undefined ? NARROW_VIEWPORT : `@media (max-width: calc(${breakpoint} - 0.02px))`;
}

/**
 * The media query of the Narrow layout in force, which the hooks of createNarrowStyles() read; `NARROW_VIEWPORT` unless the showroom provides the
 * derived one
 */
export const NarrowViewportContext = createContext(NARROW_VIEWPORT);

/**
 * Prepares the style sets of createNarrowStyles(), one function each, called with a media query
 */
const _narrowStyleSets: ((query: string) => void)[] = [];

/**
 * The media queries a hook of createNarrowStyles() found unprepared already, so each is warned about once
 */
const _warnedQueries = new Set<string>();

/**
 * Creates a set of styles that differ in the Narrow layout (D1319 in PLAN-P45-narrow-breakpoint.md), made with `makeStyles()` once per media query
 * by prepareNarrowStyles(), outside any component, as Griffel refuses `makeStyles()` while rendering; `NARROW_VIEWPORT`'s is made at once. Call it
 * at module level, and merge its classes over the base styles' with `mergeClasses()`
 * @param build Gets the styles from the media query in force, each style keying its rules by it
 * @returns A hook giving the classes of the media query in force (`NarrowViewportContext`); of `NARROW_VIEWPORT`, with one `console.warn`, where
 * that query wasn't prepared
 */
export function createNarrowStyles<TSlots extends string>(build: (query: string) => Record<TSlots, GriffelStyle>): () => Record<TSlots, string> {
  const hooks = new Map<string, () => Record<TSlots, string>>();
  const prepare = (query: string): void => {
    if (!hooks.has(query)) hooks.set(query, makeStyles(build(query)));
  };
  prepare(NARROW_VIEWPORT);
  _narrowStyleSets.push(prepare);
  return function useNarrowStyles(): Record<TSlots, string> {
    const query = useContext(NarrowViewportContext);
    const classes = hooks.get(query);
    if (classes) return classes();
    if (!_warnedQueries.has(query)) {
      _warnedQueries.add(query);
      console.warn(`The Narrow layout's media query "${query}" wasn't prepared; the default breakpoint applies`);
    }
    return hooks.get(NARROW_VIEWPORT)!();
  };
}

/**
 * Prepares every set of styles that differ in the Narrow layout for a media query (see createNarrowStyles()); call it outside any component, before
 * rendering with that query, as `mount()` does
 * @param query The media query (see getNarrowViewport())
 */
export function prepareNarrowStyles(query: string): void {
  for (const prepare of _narrowStyleSets) prepare(query);
}

/**
 * The content's maximum width, in pixels
 */
export const CONTENT_MAX_WIDTH = 960;

/**
 * Width of the inline navigation drawer, in pixels (FluentUI's `small` drawer)
 */
export const NAVIGATION_WIDTH = 320;

/**
 * The layout's maximum width, in pixels: the navigation and the content beside it, centered in the viewport, with the header's contents above them
 */
export const LAYOUT_MAX_WIDTH = NAVIGATION_WIDTH + CONTENT_MAX_WIDTH;

/**
 * The CSS custom property holding the configured Navigation's width (`styling.navigationWidth`), set on the layout's root and the overlay drawer
 */
export const NAVIGATION_WIDTH_PROPERTY = '--showroom-navigation-width';

/**
 * The CSS custom property holding the configured content's maximum width (`styling.contentMaxWidth`), set on the layout's root
 */
export const CONTENT_MAX_WIDTH_PROPERTY = '--showroom-content-max-width';

/**
 * The CSS custom property holding the layout's maximum width, set on the layout's root with either width configured: the Navigation's width plus the
 * content's maximum width, or `none` where the content has none
 */
export const LAYOUT_MAX_WIDTH_PROPERTY = '--showroom-layout-max-width';

/**
 * The Navigation's width, as the drawers' styles read it: the configured one, else the default
 */
const _NAVIGATION_WIDTH = `var(${NAVIGATION_WIDTH_PROPERTY}, ${NAVIGATION_WIDTH}px)`;

/**
 * The content's maximum width, as the content's style reads it: the configured one, else the default
 */
const _CONTENT_MAX_WIDTH = `var(${CONTENT_MAX_WIDTH_PROPERTY}, ${CONTENT_MAX_WIDTH}px)`;

/**
 * The layout's maximum width, as the header's and the body's styles read it: the configured one, else the default
 */
const _LAYOUT_MAX_WIDTH = `var(${LAYOUT_MAX_WIDTH_PROPERTY}, ${LAYOUT_MAX_WIDTH}px)`;

/**
 * The configured widths warned about already, as `<key>:<value>`, so each is warned about once
 */
const _warnedWidths = new Set<string>();

/**
 * Checks if the browser takes a value for a CSS property; always true where `CSS.supports()` is missing (on the server, in the tests)
 * @param property The property
 * @param value The value
 * @returns True if the browser takes it, or can't tell
 */
function _supports(property: string, value: string): boolean {
  return typeof CSS === 'undefined' || typeof CSS.supports !== 'function' || CSS.supports(property, value);
}

/**
 * Gets the layout root's CSS custom properties from the configured widths (D1269 in PLAN-P43-styling.md): each width the browser takes
 * (`CSS.supports()`, against `width` for the Navigation's and `max-width` for the content's), and, with either, the layout's maximum width; a width it
 * rejects is left out, its default applying, with one `console.warn` naming its key
 * @param styling The shown styling, if any
 * @returns The custom properties, none without a configured width
 */
export function getLayoutStyle(styling?: ShownStyling): CSSProperties {
  const accepted = (key: 'navigationWidth' | 'contentMaxWidth', property: string): string | undefined => {
    const value = styling?.[key];
    if (value === undefined) return undefined;
    if (_supports(property, value)) return value;
    if (!_warnedWidths.has(`${key}:${value}`)) {
      _warnedWidths.add(`${key}:${value}`);
      console.warn(`showroom.json's "styling": "${key}" "${value}" is not a ${property} this browser takes; the default applies`);
    }
    return undefined;
  };
  const navigationWidth = accepted('navigationWidth', 'width');
  const contentMaxWidth = accepted('contentMaxWidth', 'max-width');
  if (navigationWidth === undefined && contentMaxWidth === undefined) return {};
  const none = contentMaxWidth?.trim().toLowerCase() === 'none';
  return {
    ...(navigationWidth !== undefined ? { [NAVIGATION_WIDTH_PROPERTY]: navigationWidth } : {}),
    ...(contentMaxWidth !== undefined ? { [CONTENT_MAX_WIDTH_PROPERTY]: contentMaxWidth } : {}),
    [LAYOUT_MAX_WIDTH_PROPERTY]: none ? 'none' : `calc(${_NAVIGATION_WIDTH} + ${_CONTENT_MAX_WIDTH})`,
  } as CSSProperties;
}

/**
 * Width of a navigation group's chevron, in pixels
 */
export const NAVIGATION_CHEVRON_WIDTH = 20;

/**
 * Gap between a navigation group's chevron and its caption's text, in pixels
 */
export const NAVIGATION_CHEVRON_GAP = 6;

/**
 * Styles of the layout
 */
const _useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', minHeight: '100vh' },
  // The border spans the viewport; the contents sit in the centered container, as wide as the body
  header: { borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  headerContent: {
    boxSizing: 'border-box',
    width: '100%',
    maxWidth: _LAYOUT_MAX_WIDTH,
    margin: '0 auto',
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalM,
    padding: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalL}`,
  },
  menu: { display: 'none' },
  // A link to the home page, in the header's text colour, on one line, cut off with an ellipsis when the header is too narrow for it (the full name
  // is the element's tooltip)
  name: {
    color: tokens.colorNeutralForeground1,
    ':hover': { color: tokens.colorNeutralForeground1 },
    ':hover:active': { color: tokens.colorNeutralForeground1 },
    fontSize: tokens.fontSizeBase500,
    fontWeight: tokens.fontWeightSemibold,
    display: 'block',
    minWidth: '0',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  // The logo, before the project's name, as high as its line
  logo: { height: tokens.lineHeightBase500, width: 'auto', verticalAlign: 'top', marginRight: tokens.spacingHorizontalS },
  version: { flexShrink: 0 },
  toggle: { marginLeft: 'auto' },
  toggleLabel: { whiteSpace: 'nowrap' },
  // The navigation and the content, centered together
  body: { display: 'flex', flexGrow: 1, minHeight: '0', width: '100%', maxWidth: _LAYOUT_MAX_WIDTH, margin: '0 auto' },
  // Stretched to the page's height, but at most the viewport's (FluentUI's own cap is `100vh`), and kept in view while the page scrolls; never
  // shrunk below the Navigation's width (D1259 in SPEC-S24-styling.md) when the content is wide, as the content gives up the room instead
  drawer: { position: 'sticky', top: '0', maxHeight: '100dvh', width: _NAVIGATION_WIDTH, flexShrink: 0 },
  // The overlay drawer, as wide as the Navigation; FluentUI keeps it within the viewport (its `max-width: 100vw`)
  overlayDrawer: { width: _NAVIGATION_WIDTH },
  navigation: { listStyleType: 'none', margin: '0', padding: '0', display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS },
  // A group's items, indented under its caption, with 8 px more space after them than between items, setting the group apart from what follows
  group: { paddingLeft: tokens.spacingHorizontalL, paddingTop: tokens.spacingVerticalS, paddingBottom: tokens.spacingVerticalS },
  // A group's caption: a button collapsing and expanding it, its chevron before its text, with no border or padding offsetting them
  caption: {
    justifyContent: 'flex-start',
    minWidth: '0',
    padding: '0',
    borderLeftWidth: '0',
    borderRightWidth: '0',
    fontWeight: tokens.fontWeightSemibold,
    textAlign: 'left',
  },
  captionIcon: { width: `${NAVIGATION_CHEVRON_WIDTH}px`, marginRight: `${NAVIGATION_CHEVRON_GAP}px` },
  // A group with its own page: its chevron, a button of its own, then its caption, a link to its page, on one line
  captionRow: { display: 'flex', alignItems: 'center' },
  chevron: {
    flexShrink: 0,
    minWidth: '0',
    width: `${NAVIGATION_CHEVRON_WIDTH}px`,
    height: `${NAVIGATION_CHEVRON_WIDTH}px`,
    padding: '0',
    marginRight: `${NAVIGATION_CHEVRON_GAP}px`,
    borderLeftWidth: '0',
    borderRightWidth: '0',
  },
  // In a caption's colour, as the other groups' captions, and a link's colour while its page is the current item
  captionLink: { fontWeight: tokens.fontWeightSemibold, minWidth: '0', color: tokens.colorNeutralForeground1 },
  currentCaption: { color: tokens.colorBrandForegroundLink },
  // The icon before a page's link and a group's caption link (a page), or a URL's link (opening in a new tab), in its text's colour
  pageIcon: { marginRight: tokens.spacingHorizontalXS, verticalAlign: 'text-bottom' },
  // A page's or URL's link, its text indented past where a caption's chevron sits, so it lines up with the captions' text
  item: { paddingLeft: `${NAVIGATION_CHEVRON_WIDTH + NAVIGATION_CHEVRON_GAP}px` },
  current: { fontWeight: tokens.fontWeightSemibold },
  main: {
    flexGrow: 1,
    minWidth: '0',
    padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalXXL}`,
    maxWidth: _CONTENT_MAX_WIDTH,
  },
});

/**
 * Styles of the layout that differ in the Narrow layout, merged over the base ones
 */
const _useNarrowStyles = createNarrowStyles((narrow) => ({
  headerContent: { [narrow]: { gap: tokens.spacingHorizontalS, padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}` } },
  menu: { [narrow]: { display: 'inline-flex' } },
  // In the Narrow layout, only the switch shows, leaving the header to the project's name; screen readers still get the label
  toggleLabel: {
    [narrow]: { position: 'absolute', width: '1px', height: '1px', padding: '0', margin: '-1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' },
  },
  drawer: { [narrow]: { display: 'none' } },
  main: { [narrow]: { padding: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalM}` } },
}));

// #endregion

// #region Navigation

/**
 * Represents the properties of the navigation, and of a list of its items
 */
interface _NavigationProps {
  /**
   * Navigation items
   */
  navigation: ShownNavigationItem[];
  /**
   * URL hash the current item leads to (getCurrentItemHref()), or undefined if no item is
   */
  current?: string;
  /**
   * Called when an item is chosen
   */
  onNavigate?: () => void;
}

/**
 * Renders the navigation: its items, with the current page's item marked, and its groups collapsible
 * @param props Properties of the component
 * @returns The rendered navigation
 */
function _Navigation(props: _NavigationProps): ReactNode {
  return (
    <nav aria-label="Documentation">
      <_NavigationList {...props} />
    </nav>
  );
}

/**
 * Renders a list of navigation items
 * @param props Properties of the component, with the class of the list
 * @returns The rendered list
 */
function _NavigationList({ navigation, current, onNavigate, className }: _NavigationProps & { className?: string }): ReactNode {
  const styles = _useStyles();
  return (
    <ul className={mergeClasses(styles.navigation, className)}>
      {navigation.map((item, index) => (
        <li key={`${index}:${item.label}`}>
          {item.kind === 'group' ? (
            <NavigationGroup group={item} current={current} onNavigate={onNavigate} />
          ) : item.kind === 'url' ? (
            <Link href={item.href} target="_blank" rel="noopener noreferrer" title={item.href} className={styles.item} onClick={onNavigate}>
              <Open16Regular className={styles.pageIcon} aria-hidden data-navigation-icon="url" />
              {item.label}
            </Link>
          ) : (
            <Link
              href={item.href}
              title={item.path}
              className={mergeClasses(styles.item, item.href === current && styles.current)}
              aria-current={item.href === current ? 'page' : undefined}
              onClick={onNavigate}
            >
              <Document16Regular className={styles.pageIcon} aria-hidden data-navigation-icon="page" />
              {item.label}
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Represents the properties of a navigation group
 */
export interface NavigationGroupProps {
  /**
   * The group
   */
  group: Extract<ShownNavigationItem, { kind: 'group' }>;
  /**
   * URL hash the current item leads to (getCurrentItemHref()), or undefined if no item is
   */
  current?: string;
  /**
   * Called when an item is chosen
   */
  onNavigate?: () => void;
}

/**
 * Renders a navigation group: its caption, a button collapsing and expanding it, and its items, indented; or, with its own page, its chevron as
 * that button (none without items) and its caption as a link to its page, which also expands it. It starts expanded (or collapsed, with
 * `collapsed`, as if collapsed with no current item), and expands again whenever the current item changes to one of its items or its page;
 * collapsing it keeps it collapsed until then
 * @param props Properties of the component
 * @returns The rendered group
 */
export function NavigationGroup({ group, current, onNavigate }: NavigationGroupProps): ReactNode {
  const styles = _useStyles();
  // The current item when the group was collapsed, or null while it is expanded (no effect needed: it is derived on rendering)
  const [collapsedOn, setCollapsedOn] = useState<{ page?: string } | null>(() => (group.kind === 'group' && group.collapsed ? {} : null));
  const expanded = isNavigationGroupExpanded(group, collapsedOn, current);
  const toggle = () => setCollapsedOn(expanded ? { page: current } : null);
  const items = expanded && group.items.length > 0 && (
    <_NavigationList navigation={group.items} current={current} onNavigate={onNavigate} className={styles.group} />
  );
  if (group.page) {
    // Its caption opens its page and expands it, never collapsing it; its chevron, if it has items, expands and collapses it (D1129, D1135)
    const isCurrent = group.page.href === current;
    return (
      <>
        <div className={styles.captionRow}>
          {group.items.length > 0 && (
            <Button
              appearance="transparent"
              className={styles.chevron}
              icon={expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
              aria-expanded={expanded}
              aria-label={`${expanded ? 'Collapse' : 'Expand'} ${group.label}`}
              onClick={toggle}
            />
          )}
          <Link
            href={group.page.href}
            title={group.page.path}
            className={mergeClasses(styles.captionLink, !group.items.length && styles.item, isCurrent && styles.currentCaption)}
            aria-current={isCurrent ? 'page' : undefined}
            onClick={() => {
              setCollapsedOn(null);
              onNavigate?.();
            }}
          >
            <Document16Regular className={styles.pageIcon} aria-hidden data-navigation-icon="page" />
            {group.label}
          </Link>
        </div>
        {items}
      </>
    );
  }
  return (
    <>
      <Button
        appearance="transparent"
        className={styles.caption}
        icon={{ className: styles.captionIcon, children: expanded ? <ChevronDown16Regular /> : <ChevronRight16Regular /> }}
        aria-expanded={expanded}
        onClick={toggle}
      >
        {group.label}
      </Button>
      {items}
    </>
  );
}

// #endregion

// #region Layout

/**
 * Represents the properties of the layout
 */
export interface LayoutProps {
  /**
   * Project information, for the header
   */
  project: ProjectInformation;
  /**
   * Navigation items
   */
  navigation: ShownNavigationItem[];
  /**
   * URL hash of the page shown, to mark its navigation item as the current one, or undefined if no item is
   */
  current?: string;
  /**
   * The route's anchor, if it has one, to tell which of the page's navigation items is the current one
   */
  anchor?: string;
  /**
   * Name of the theme in use
   */
  theme: ThemeName;
  /**
   * The shown styling, if `showroom.json` configures one: the widths and the logo
   */
  styling?: ShownStyling;
  /**
   * Called when the theme toggle is switched
   */
  onThemeChange: (theme: ThemeName) => void;
  /**
   * The page shown
   */
  children: ReactNode;
}

/**
 * Renders the layout around a page
 * @param props Properties of the component
 * @returns The rendered layout
 */
export function Layout({ project, navigation, current, anchor, theme, styling, onThemeChange, children }: LayoutProps): ReactNode {
  const styles = _useStyles();
  const narrow = _useNarrowStyles();
  const style = getLayoutStyle(styling);
  const logo = styling?.logo?.[theme];
  const currentItem = getCurrentItemHref(navigation, current, anchor);
  // The overlay navigation is open on the page it was opened on: showing another page, however it was reached, closes it
  const [openOn, setOpenOn] = useState<{ page?: string } | undefined>(undefined);
  const menuOpen = openOn !== undefined && openOn.page === current;
  const setMenuOpen = (open: boolean) => setOpenOn(open ? { page: current } : undefined);
  return (
    <div className={styles.root} style={style}>
      <header className={styles.header}>
        <div className={mergeClasses(styles.headerContent, narrow.headerContent)}>
          <Button
            className={mergeClasses(styles.menu, narrow.menu)}
            appearance="subtle"
            icon={<Navigation24Regular />}
            aria-label="Open the navigation"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          />
          <Link href={formatRoute()} className={styles.name} title={project.name}>
            {logo !== undefined && <img className={styles.logo} src={logo} alt="" data-showroom-logo={theme} />}
            {project.name}
          </Link>
          {project.version ? (
            <Badge className={styles.version} appearance="tint" color="informative">
              {project.version}
            </Badge>
          ) : null}
          <Switch
            className={styles.toggle}
            label={{ children: 'Dark theme', className: mergeClasses(styles.toggleLabel, narrow.toggleLabel) }}
            checked={theme === 'dark'}
            onChange={(_event, data) => onThemeChange(data.checked ? 'dark' : 'light')}
          />
        </div>
      </header>
      <div className={styles.body}>
        <InlineDrawer open separator size="small" className={mergeClasses(styles.drawer, narrow.drawer)}>
          <DrawerBody>
            <_Navigation navigation={navigation} current={currentItem} />
          </DrawerBody>
        </InlineDrawer>
        {/* FluentUI renders it in a portal, outside the layout's root, so it gets the custom properties too */}
        <OverlayDrawer className={styles.overlayDrawer} style={style} open={menuOpen} onOpenChange={(_event, data) => setMenuOpen(data.open)}>
          <DrawerHeader>
            <DrawerHeaderTitle
              action={<Button appearance="subtle" icon={<Dismiss24Regular />} aria-label="Close the navigation" onClick={() => setMenuOpen(false)} />}
            >
              Documentation
            </DrawerHeaderTitle>
          </DrawerHeader>
          <DrawerBody>
            <_Navigation navigation={navigation} current={currentItem} onNavigate={() => setMenuOpen(false)} />
          </DrawerBody>
        </OverlayDrawer>
        <main className={mergeClasses(styles.main, narrow.main)}>{children}</main>
      </div>
    </div>
  );
}

// #endregion
