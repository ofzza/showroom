/**
 * The showroom: a React/FluentUI SPA presenting the shown host information. It is browser code, compiled to `dist/app/` and bundled by Vite, and
 * not re-exported from the package's entry point.
 */

import { StrictMode, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { FluentProvider } from '@fluentui/react-components';
import type { CheckIssue } from '../cli/check/index.js';
import type { ShownHostInformation, ShownShowcaseUpdate } from './host/index.js';
import { applyShowcaseUpdates, getRootReadme } from './host/index.js';
import { TrustedContext } from './code-pane/index.js';
import { IssuesBar, type RunInProgress } from './issues/index.js';
import { Layout, NarrowViewportContext, getNarrowViewport, prepareNarrowStyles } from './layout/index.js';
import { getNavigationItems } from './navigation/index.js';
import { DocumentationPage, HomePage, NotFoundPage } from './pages/index.js';
import { formatRoute, parseRoute, resolveRoute, scrollToAnchor, useHash } from './routing/index.js';
import { ThemeContext, applyFavicon, getInitialTheme, getTheme, storeTheme, useBodyStyle, type ThemeName } from './theme/index.js';

export type { ShownHostInformation } from './host/index.js';

// #region App

/**
 * No issues, the default of the App's, kept as one array
 */
const _NO_ISSUES: CheckIssue[] = [];

/**
 * Represents the properties of the showroom
 */
export interface AppProps {
  /**
   * The shown host information
   */
  data: ShownHostInformation;
  /**
   * The current issues, shown in the issues bar (`serve`'s); none if not given
   */
  issues?: CheckIssue[];
  /**
   * The run in progress, shown in the issues bar (`serve`'s), with when the page learned of it; none if not given
   */
  running?: RunInProgress;
  /**
   * URL hash of the page to show, in place of the URL's own (e.g. when rendering on the server)
   */
  route?: string;
  /**
   * Name of the theme to start with, in place of the stored or preferred one
   */
  theme?: ThemeName;
}

/**
 * Renders the showroom
 * @param props Properties of the component
 * @returns The rendered application
 */
export function App({ data, issues = _NO_ISSUES, running, route, theme: initialTheme }: AppProps): ReactNode {
  const locationHash = useHash();
  const hash = route ?? locationHash;
  const [theme, setTheme] = useState<ThemeName>(() => initialTheme ?? getInitialTheme(data.styling?.defaultTheme));
  const resolved = useMemo(() => resolveRoute(parseRoute(hash), data.documentation), [hash, data.documentation]);
  const navigation = useMemo(() => getNavigationItems(data.documentation, data.navigation), [data.documentation, data.navigation]);
  const redirect = resolved.page === 'not-found' ? undefined : resolved.redirect;
  const anchor = resolved.page === 'not-found' ? undefined : resolved.anchor;
  useBodyStyle(theme);

  // Replace a route that isn't a page's own (e.g. `#/README.md`) with the page's, without adding to the history
  useEffect(() => {
    if (redirect) {
      window.location.replace(redirect);
    }
  }, [redirect]);

  // Scroll to the route's heading, or to the top of a newly shown page
  useEffect(() => {
    if (!redirect) {
      scrollToAnchor(anchor);
    }
  }, [hash, redirect, anchor]);

  /**
   * Switches the theme, and keeps the choice
   * @param name Name of the theme
   */
  const onThemeChange = (name: ThemeName) => {
    setTheme(name);
    storeTheme(name);
  };

  let page: ReactNode;
  let current: string | undefined;
  switch (resolved.page) {
    case 'home':
      page = (
        <HomePage
          project={data.project}
          readme={getRootReadme(data.documentation)}
          documentation={data.documentation}
          showcases={data.showcases}
          virtualFiles={data.virtualFiles}
          linkedFiles={data.linkedFiles}
        />
      );
      current = formatRoute();
      break;
    case 'documentation':
      page = (
        <DocumentationPage
          file={resolved.file}
          documentation={data.documentation}
          showcases={data.showcases}
          virtualFiles={data.virtualFiles}
          linkedFiles={data.linkedFiles}
        />
      );
      current = formatRoute(resolved.file.path);
      break;
    case 'not-found':
      page = <NotFoundPage />;
      break;
  }

  return (
    <FluentProvider theme={getTheme(theme, data.styling?.accentColor)}>
      <ThemeContext.Provider value={theme}>
        <TrustedContext.Provider value={data.trusted}>
          <NarrowViewportContext.Provider value={getNarrowViewport(data.styling?.narrowBreakpoint)}>
            <Layout
              project={data.project}
              navigation={navigation}
              current={current}
              anchor={anchor}
              theme={theme}
              styling={data.styling}
              onThemeChange={onThemeChange}
            >
              <IssuesBar issues={issues} running={running} />
              {page}
            </Layout>
          </NarrowViewportContext.Provider>
        </TrustedContext.Provider>
      </ThemeContext.Provider>
    </FluentProvider>
  );
}

// #endregion

// #region Mount

/**
 * Represents an update of the mounted showroom, as `serve` sends it
 */
export interface ShowroomUpdate {
  /**
   * The shown showcases with their updates (the URLs of their showcase frames and tabs, their checks and issues), every one of them
   */
  showcases?: ShownShowcaseUpdate[];
  /**
   * The current issues
   */
  issues?: CheckIssue[];
  /**
   * The run in progress, with when the page learned of it, or false once none is (RUN_EVENT, `src/cli/serve/`)
   */
  running?: RunInProgress | false;
}

/**
 * Represents what the mounted showroom shows, kept outside React so that updates can reach it
 */
export interface MountedState {
  /**
   * The shown host information
   */
  data: ShownHostInformation;
  /**
   * The current issues
   */
  issues: CheckIssue[];
  /**
   * The run in progress, if any
   */
  running?: RunInProgress;
}

/**
 * Represents the store of the mounted showroom's state
 */
export interface ShowroomStore {
  /**
   * Gets the current state
   */
  get: () => MountedState;
  /**
   * Replaces the state, and tells the listeners
   */
  set: (state: MountedState) => void;
  /**
   * Adds a listener of changes, returning a function removing it
   */
  subscribe: (listener: () => void) => () => void;
}

/**
 * Creates the store of the mounted showroom's state
 * @param initial The state to start with
 * @returns The store
 */
export function createShowroomStore(initial: MountedState): ShowroomStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (next) => {
      state = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * Renders the mounted showroom, with the store's latest state, so updates re-render it
 * @param props Properties of the component: the store
 * @returns The showroom
 */
export function MountedShowroom({ store }: { store: ShowroomStore }): ReactNode {
  const { data, issues, running } = useSyncExternalStore(store.subscribe, store.get, store.get);
  return <App data={data} issues={issues} running={running} />;
}

/**
 * Gets the state after an update: the new URLs of showcase frames and of their tabs, and their checks and issues, applied to the shown showcases,
 * the new issues, and the run in progress (one already shown keeps when it started, so a repeated `running` never restarts its delay)
 * @param state The state before
 * @param update The update
 * @returns The state after; the same object if nothing changed
 */
export function applyUpdate<TState extends MountedState>(state: TState, update: ShowroomUpdate): TState {
  const showcases = update.showcases ? applyShowcaseUpdates(state.data.showcases, update.showcases) : state.data.showcases;
  const issues = update.issues ?? state.issues;
  const running = update.running === undefined ? state.running : update.running === false ? undefined : (state.running ?? update.running);
  if (showcases === state.data.showcases && issues === state.issues && running === state.running) return state;
  return { ...state, data: showcases === state.data.showcases ? state.data : { ...state.data, showcases }, issues, running };
}

/**
 * Mounts the showroom into an element of the page, and sets the page's favicon from the shown styling (see applyFavicon())
 * @param element Element to render the application into
 * @param data The shown host information
 * @param issues The current issues, shown in the issues bar; none if not given
 * @param running The run in progress, shown in the issues bar; none if not given
 * @returns A function updating the mounted showroom: the URLs of the showcase frames (only those that changed reload) and of their tabs (fetched
 * again), the showcases' checks and issues, the issues, and the run in progress
 */
export function mount(element: Element, data: ShownHostInformation, issues: CheckIssue[] = [], running?: RunInProgress): (update: ShowroomUpdate) => void {
  // The configured favicon, else the logo's; a change of either reloads the page (D1268, D1271 in PLAN-P43-styling.md)
  applyFavicon(document, data.styling?.favicon);
  // The Narrow layout's styles for the derived breakpoint, made before rendering, as Griffel refuses makeStyles() while rendering (D1319 in
  // PLAN-P45-narrow-breakpoint.md); a change of the breakpoint reloads the page, as any styling change does
  prepareNarrowStyles(getNarrowViewport(data.styling?.narrowBreakpoint));
  const store = createShowroomStore({ data, issues, ...(running ? { running } : {}) });
  createRoot(element).render(
    <StrictMode>
      <MountedShowroom store={store} />
    </StrictMode>,
  );
  return (update) => store.set(applyUpdate(store.get(), update));
}

// #endregion
