/**
 * Targets: the browsers a showcase's JavaScript and CSS are built for, by key (`js`, `css`), each from the most specific source giving it: the
 * nearest `browserslist` config from the showcase's documentation file's folder upward, or `showroom.json`'s `targets`, which wins a tie with a
 * config in the root (or above it); validating `showroom.json`'s queries; mapping `browserslist`'s browsers to Vite's targets. `browserslist` is
 * `showroom`'s own, loaded only when there are targets to resolve or validate, and called so that nothing but the config files and `showroom.json`
 * steers it. Node code, internal, never re-exported.
 */

import { createRequire } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type BrowserslistType from 'browserslist';
import type { ShowcaseTargetList, ShowcaseTargets } from '../adapters/showcase/index.js';

// #region Keys

/**
 * The keys of the targets: JavaScript and CSS
 */
export const TARGET_KEYS = ['js', 'css'] as const;

/**
 * Represents a key of the targets
 */
export type TargetKey = (typeof TARGET_KEYS)[number];

/**
 * What each key is for, in messages
 */
const _KEY_NAMES: Record<TargetKey, string> = { js: 'JavaScript', css: 'CSS' };

/**
 * Name of the configuration file, as targets' sources name it (the configuration module imports this one, so it is repeated here)
 */
const _CONFIGURATION_SOURCE = 'showroom.json';

// #endregion

// #region browserslist

/**
 * `browserslist`, once loaded (see _getBrowserslist())
 */
let _browserslist: typeof BrowserslistType | undefined;

/**
 * Loads `browserslist` on first use, synchronously (it is a CommonJS module), so `check` and library users without targets never load it
 * @returns `browserslist`
 */
function _getBrowserslist(): typeof BrowserslistType {
  _browserslist ??= createRequire(import.meta.url)('browserslist') as typeof BrowserslistType;
  return _browserslist;
}

/**
 * Calls `browserslist` with `console.warn` held, so its warnings (old `caniuse-lite` data, a `package.json` it can't parse) never reach the terminal,
 * without setting the process's environment; restored however the call ends
 * @param call The call
 * @returns What the call returns
 */
function _quietly<TResult>(call: (browserslist: typeof BrowserslistType) => TResult): TResult {
  const browserslist = _getBrowserslist();
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    return call(browserslist);
  } finally {
    console.warn = warn;
  }
}

/**
 * Query types refused wherever they are written: `extends` would load a package (running its code), and `browserslist config` reads the
 * `BROWSERSLIST` and `BROWSERSLIST_CONFIG` environment variables
 */
const _REFUSED_QUERY_TYPES: Record<string, string> = {
  extends: '"extends" queries are not supported, as they would load a package',
  browserslist_config: '"browserslist config" queries are not supported, as they read the environment',
};

/**
 * Checks queries' syntax, without resolving them: a query `browserslist` doesn't know, and the refused ones (see _REFUSED_QUERY_TYPES)
 * @param queries The queries
 * @returns The problem found, or undefined
 */
function _checkSyntax(queries: readonly string[]): string | undefined {
  let parsed: { query: string; type: string }[];
  try {
    parsed = _quietly((browserslist) => browserslist.parse(queries) as unknown as { query: string; type: string }[]);
  } catch (err) {
    return (err as Error).message;
  }
  for (const { query, type } of parsed) {
    if (Object.hasOwn(_REFUSED_QUERY_TYPES, type)) return `\`${query}\`: ${_REFUSED_QUERY_TYPES[type]}`;
    if (type === 'unknown') return `Unknown browser query \`${query}\``;
  }
  return undefined;
}

/**
 * Resolves queries to browsers, after checking their syntax, with nothing but the queries steering `browserslist`: the `production` environment, no
 * usage statistics of the host's (`stats: {}`), and the given folder (which no query that is allowed reads)
 * @param queries The queries
 * @param path Absolute path of the folder they are resolved from
 * @returns The browsers, or the problem found
 */
function _resolveQueries(queries: readonly string[], path: string): { browsers: string[] } | { problem: string } {
  const problem = _checkSyntax(queries);
  if (problem !== undefined) return { problem };
  try {
    return { browsers: _quietly((browserslist) => browserslist(queries, { path, env: 'production', stats: {} })) };
  } catch (err) {
    return { problem: (err as Error).message };
  }
}

/**
 * Checks `browserslist` queries as `showroom.json`'s `targets` gives them: their syntax (no `extends` or `browserslist config` query, nothing
 * loaded), and that they resolve (a version `caniuse-lite` doesn't know fails); resolving to no browser is no problem here (see createTargetsResolver())
 * @param queries The queries
 * @returns The problem found, or undefined
 */
export function checkTargetQueries(queries: readonly string[]): string | undefined {
  const resolved = _resolveQueries(queries, resolve('.'));
  return 'problem' in resolved ? resolved.problem : undefined;
}

// #endregion

// #region Vite's targets

/**
 * Vite's browser for each `browserslist` browser it can target, by key: Android's WebView and Chrome for Android are Chrome, Firefox for Android
 * Firefox, Safari on iOS `ios`; Internet Explorer for CSS only, as Vite never lowers JavaScript below ES2015 (D1240, D1252)
 */
const _VITE_BROWSERS: Record<TargetKey, Record<string, string>> = {
  js: {
    chrome: 'chrome',
    and_chr: 'chrome',
    android: 'chrome',
    firefox: 'firefox',
    and_ff: 'firefox',
    ios_saf: 'ios',
    edge: 'edge',
    safari: 'safari',
    opera: 'opera',
  },
  css: {
    chrome: 'chrome',
    and_chr: 'chrome',
    android: 'chrome',
    firefox: 'firefox',
    and_ff: 'firefox',
    ios_saf: 'ios',
    edge: 'edge',
    safari: 'safari',
    opera: 'opera',
    ie: 'ie',
  },
};

/**
 * The first Android WebView version that is Chrome's: below it is the old stock browser, which Vite can't target
 */
const _ANDROID_CHROME_VERSION = 37;

/**
 * Compares two dotted version numbers
 * @param a A version (e.g. `17.2`)
 * @param b Another version
 * @returns Negative if `a` is lower, positive if higher, 0 if equal
 */
function _compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/**
 * Gets Vite's targets for `browserslist`'s browsers (D1240, D1252): each browser Vite can target (see _VITE_BROWSERS) at the lowest version listed,
 * a range giving its lower end (`ios_saf 17.2-17.3` → `ios17.2`); a version that isn't a number (`safari TP`, `op_mini all`), Android below 37 and
 * every other browser (`samsung`, `op_mini`, `kaios`, `and_uc`, `and_qq`, `op_mob`, …) left out
 * @param browsers The browsers, as `browserslist` gives them (e.g. `chrome 120`)
 * @param key The key they are for: `ie` only counts for CSS
 * @returns Vite's targets (e.g. `chrome120`), in the table's order; empty when none can be targeted
 */
export function getViteTargets(browsers: readonly string[], key: TargetKey): string[] {
  const lowest = new Map<string, string>();
  for (const browser of browsers) {
    const [name = '', range = ''] = browser.split(' ');
    const target = _VITE_BROWSERS[key][name];
    const version = range.split('-')[0];
    if (target === undefined || !/^\d+(\.\d+)*$/.test(version)) continue;
    if (name === 'android' && _compareVersions(version, String(_ANDROID_CHROME_VERSION)) < 0) continue;
    const current = lowest.get(target);
    if (current === undefined || _compareVersions(version, current) < 0) lowest.set(target, version);
  }
  const order = [...new Set(Object.values(_VITE_BROWSERS[key]))];
  return order.filter((target) => lowest.has(target)).map((target) => `${target}${lowest.get(target)}`);
}

// #endregion

// #region Resolution

/**
 * Represents a warning of resolving targets, given once per run for each source and key: a key falling back to its default
 */
export interface TargetsWarning {
  /**
   * Description of the warning
   */
  message: string;
  /**
   * POSIX-style path of the source, relative to the host repository's root (`showroom.json`, or a config, `../…` above the root)
   */
  path: string;
}

/**
 * Represents the outcome of resolving a showcase's targets: its targets, or why they can't be resolved (its build error); and its `browserslist`
 * config's path to watch, when it has one inside the host repository
 */
export type ShowcaseTargetsResolution =
  { targets: ShowcaseTargets; error?: undefined; watch?: string } | { targets?: undefined; error: string; watch?: string };

/**
 * Represents a run's resolver of showcases' targets (see createTargetsResolver())
 */
export interface TargetsResolver {
  /**
   * Resolves a showcase's targets, each folder's once per run
   * @param documentation POSIX-style path of the showcase's documentation file, relative to the host repository's root
   * @returns Its targets, or why they can't be resolved
   */
  resolve(documentation: string): ShowcaseTargetsResolution;
  /**
   * The run's warnings so far, once per source and key, in the order they were found
   */
  readonly warnings: readonly TargetsWarning[];
}

/**
 * Represents the options of a run's resolver of showcases' targets
 */
export interface TargetsResolverOptions {
  /**
   * Absolute path of the host repository's root
   */
  root: string;
  /**
   * `showroom.json`'s `targets`, validated
   */
  targets?: Partial<Record<TargetKey, string | string[]>>;
}

/**
 * Represents a `browserslist` config found for a folder
 */
interface _Config {
  /**
   * Absolute path of the config file
   */
  file: string;
  /**
   * POSIX-style path of the config file, relative to the host repository's root
   */
  source: string;
  /**
   * True if its folder is below the root, so it is more specific than `showroom.json`
   */
  nested: boolean;
  /**
   * True if it is inside the host repository (in the root or below), so it is watched
   */
  inside: boolean;
  /**
   * Its `production` section's queries, else its unsectioned ones (D1250); undefined when it has neither, and so gives no key
   */
  queries?: string[];
}

/**
 * Turns a config's section into a list of queries
 * @param section The section's value
 * @returns The queries, or undefined for none
 */
function _toQueries(section: unknown): string[] | undefined {
  const queries = typeof section === 'string' ? [section] : Array.isArray(section) ? section.filter((item) => typeof item === 'string') : [];
  return queries.length ? queries : undefined;
}

/**
 * Creates a run's resolver of showcases' targets (D1227–D1235 in SPEC-S23-targets.md; D1241–D1253 in PLAN-P42-targets.md), clearing
 * `browserslist`'s caches first, so an edited, new or removed config is read afresh. For each key, the most specific source giving it wins: a
 * config below the root, nearer the documentation file, over `showroom.json`, and `showroom.json` over one in the root or above it. A config is found
 * as `browserslist` finds it (never through `BROWSERSLIST` or `BROWSERSLIST_CONFIG`), its `production` section taken, else its unsectioned queries. A
 * config that can't be read, or a query refused or that doesn't resolve, is the showcase's error, naming its source; a key resolving to no browser,
 * or to none Vite can target, falls back to its default (left out), with a warning once per run for its source and key.
 * @param options The root and `showroom.json`'s targets
 * @returns The resolver
 */
export function createTargetsResolver({ root, targets = {} }: TargetsResolverOptions): TargetsResolver {
  const absoluteRoot = resolve(root);
  const warnings: TargetsWarning[] = [];
  const warned = new Set<string>();
  const byFolder = new Map<string, ShowcaseTargetsResolution>();
  const bySource = new Map<string, { list: ShowcaseTargetList } | { error: string } | { fallback: true }>();
  _quietly((browserslist) => browserslist.clearCaches());

  /**
   * Gets a path relative to the root, POSIX-style
   * @param path Absolute path
   * @returns The relative path
   */
  const toSource = (path: string): string => relative(absoluteRoot, path).split(sep).join('/');

  /**
   * Finds a folder's `browserslist` config, as `browserslist` does
   * @param folder Absolute path of the folder
   * @returns The config, none, or why it can't be read
   */
  const findConfig = (folder: string): _Config | undefined | { error: string } => {
    try {
      const file = _quietly((browserslist) => browserslist.findConfigFile(folder));
      if (file === undefined) return undefined;
      const config = _quietly((browserslist) => browserslist.findConfig(folder)) as Record<string, unknown> | undefined;
      const from = relative(absoluteRoot, dirname(file));
      const inside = from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from);
      return {
        file,
        source: toSource(file),
        nested: inside && from !== '',
        inside,
        queries: _toQueries(config?.production) ?? _toQueries(config?.defaults),
      };
    } catch (err) {
      return { error: `The browserslist config for ${toSource(folder) || '.'} can't be read: ${(err as Error).message}` };
    }
  };

  /**
   * Resolves one key from one source, once per run
   * @param key The key
   * @param queries The source's queries
   * @param source The source, as named in messages and on the target list
   * @param folder Absolute path of the folder its queries resolve from
   * @returns The key's list, the error, or its fallback to the default
   */
  const resolveKey = (key: TargetKey, queries: string[], source: string, folder: string) => {
    const id = `${key}\0${source}`;
    const known = bySource.get(id);
    if (known) return known;
    const resolved = _resolveQueries(queries, folder);
    let outcome: { list: ShowcaseTargetList } | { error: string } | { fallback: true };
    if ('problem' in resolved) {
      outcome = { error: `${source}: the ${_KEY_NAMES[key]} targets can't be resolved: ${resolved.problem}` };
    } else if (!resolved.browsers.length || !getViteTargets(resolved.browsers, key).length) {
      const why = resolved.browsers.length ? 'to no browser Vite can target' : 'to no browser';
      if (!warned.has(id)) {
        warned.add(id);
        warnings.push({ message: `The ${_KEY_NAMES[key]} targets resolve ${why}, so the default applies: ${queries.join(', ')}`, path: source });
      }
      outcome = { fallback: true };
    } else {
      outcome = { list: { browsers: resolved.browsers, queries: [...queries], source } };
    }
    bySource.set(id, outcome);
    return outcome;
  };

  return {
    get warnings() {
      return warnings;
    },
    resolve(documentation: string): ShowcaseTargetsResolution {
      const folder = resolve(absoluteRoot, dirname(documentation));
      const known = byFolder.get(folder);
      if (known) return known;
      const config = findConfig(folder);
      let resolution: ShowcaseTargetsResolution;
      if (config && 'error' in config) {
        resolution = { error: config.error };
      } else {
        const watch = config?.inside ? config.source : undefined;
        const resolved: ShowcaseTargets = {};
        let error: string | undefined;
        for (const key of TARGET_KEYS) {
          const configured = targets[key];
          // The more specific source giving the key wins: a nested config over showroom.json, showroom.json over a config in the root or above
          const fromConfig = config?.queries ? { queries: config.queries, source: config.source, folder: dirname(config.file) } : undefined;
          const fromConfiguration =
            configured === undefined
              ? undefined
              : { queries: typeof configured === 'string' ? [configured] : configured, source: _CONFIGURATION_SOURCE, folder: absoluteRoot };
          const winner = config?.nested ? (fromConfig ?? fromConfiguration) : (fromConfiguration ?? fromConfig);
          if (!winner) continue;
          const outcome = resolveKey(key, winner.queries, winner.source, winner.folder);
          if ('error' in outcome) {
            error ??= outcome.error;
          } else if ('list' in outcome) {
            resolved[key] = outcome.list;
          }
        }
        resolution = error === undefined ? { targets: resolved, ...(watch ? { watch } : {}) } : { error, ...(watch ? { watch } : {}) };
      }
      byFolder.set(folder, resolution);
      return resolution;
    },
  };
}

// #endregion
