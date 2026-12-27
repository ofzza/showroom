/**
 * Tests of the targets: finding a showcase's browserslist config, the specificity of its sources, validating queries and mapping browsers to Vite's
 * targets
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScratchFolder, type ScratchFolder } from '../testing/index.js';
import { checkTargetQueries, createTargetsResolver, getViteTargets } from './index.js';

describe('targets', () => {
  // Tests the mapping on hand-written browser lists, the query checks on hand-written queries, and the resolver on browserslist configs written
  // into scratch folders: a host repository's root inside a folder standing for what is above it.

  describe('getViteTargets()', () => {
    // Tests the table of browsers Vite can target (D1240, D1252 in PLAN-P42-targets.md) on browserslist's own notation.

    it('Takes each browser at its lowest version, a range by its lower end', () => {
      expect(getViteTargets(['chrome 120', 'chrome 109', 'firefox 115', 'ios_saf 17.2-17.3', 'ios_saf 18.5-18.7', 'safari 16.4'], 'js')).toEqual([
        'chrome109',
        'firefox115',
        'ios17.2',
        'safari16.4',
      ]);
      expect(getViteTargets(['edge 120', 'opera 100'], 'css')).toEqual(['edge120', 'opera100']);
    });

    it("Maps Chrome for Android, Android's WebView from 37, and Firefox for Android to their desktop browsers", () => {
      expect(getViteTargets(['and_chr 140', 'chrome 150'], 'js')).toEqual(['chrome140']);
      expect(getViteTargets(['android 157', 'android 37'], 'js')).toEqual(['chrome37']);
      expect(getViteTargets(['and_ff 130', 'firefox 140'], 'css')).toEqual(['firefox130']);
    });

    it('Leaves out the old Android browser, versions that are no numbers, and browsers Vite cannot target', () => {
      // Below 37, Android's browser is the old stock browser, not Chrome
      expect(getViteTargets(['android 4.4.3-4.4.4', 'android 4.4'], 'js')).toEqual([]);
      expect(getViteTargets(['safari TP', 'op_mini all', 'samsung 20', 'kaios 3.0-3.1', 'and_uc 15.5', 'and_qq 14.9', 'op_mob 80'], 'css')).toEqual([]);
    });

    it('Maps Internet Explorer for CSS only', () => {
      // Vite never lowers JavaScript below ES2015
      expect(getViteTargets(['ie 11', 'chrome 100'], 'css')).toEqual(['chrome100', 'ie11']);
      expect(getViteTargets(['ie 11', 'chrome 100'], 'js')).toEqual(['chrome100']);
      expect(getViteTargets(['ie 11'], 'js')).toEqual([]);
    });
  });

  describe('checkTargetQueries()', () => {
    // Tests showroom.json's queries' checks: syntax and resolution, never loading anything.

    it('Accepts queries that resolve, and ones resolving to no browser', () => {
      expect(checkTargetQueries(['defaults'])).toBeUndefined();
      expect(checkTargetQueries(['chrome >= 100', 'not dead'])).toBeUndefined();
      expect(checkTargetQueries(['chrome > 999'])).toBeUndefined();
    });

    it('Refuses unknown queries, unknown versions, and extends and browserslist config queries', () => {
      expect(checkTargetQueries(['nonsense'])).toMatch(/Unknown browser query `nonsense`/);
      expect(checkTargetQueries(['chrome 9999'])).toMatch(/Unknown version 9999 of chrome/);
      // An extends query would load a package: refused by its syntax, so the package is never looked for
      expect(checkTargetQueries(['extends showroom-no-such-config'])).toMatch(/"extends" queries are not supported/);
      expect(checkTargetQueries(['defaults', 'browserslist config'])).toMatch(/"browserslist config" queries are not supported/);
    });
  });

  describe('createTargetsResolver()', () => {
    // Tests a run's resolution of showcases' targets on scratch host repositories, at `<scratch>/above/root/`.

    let scratch: ScratchFolder | undefined;
    let root: string;

    beforeEach(async () => {
      scratch = await createScratchFolder('targets-');
      root = join(scratch.path, 'above', 'root');
      await mkdir(root, { recursive: true });
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      await scratch?.remove();
      scratch = undefined;
    });

    /**
     * Writes a file into the scratch host repository, making its folders
     * @param path Path of the file, relative to the root (`../` above it)
     * @param content Its content
     */
    async function _write(path: string, content: string): Promise<void> {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }

    it('Gives no targets without a source', () => {
      const resolver = createTargetsResolver({ root });
      expect(resolver.resolve('README.md')).toEqual({ targets: {} });
      expect(resolver.warnings).toEqual([]);
    });

    it("Resolves showroom.json's targets per key, each with its browsers, queries and source", () => {
      const resolver = createTargetsResolver({ root, targets: { css: ['chrome 120', 'firefox 121'] } });
      expect(resolver.resolve('docs/README.md')).toEqual({
        targets: { css: { browsers: ['chrome 120', 'firefox 121'], queries: ['chrome 120', 'firefox 121'], source: 'showroom.json' } },
      });
      const single = createTargetsResolver({ root, targets: { js: 'chrome 120' } }).resolve('README.md');
      expect(single.targets?.js?.queries).toEqual(['chrome 120']);
    });

    it("Finds a nested config, the root's and one above the root, as browserslist does, watching only those inside", async () => {
      await _write('../.browserslistrc', 'firefox 100\n');
      await _write('package.json', JSON.stringify({ name: 'host', browserslist: ['chrome 110'] }));
      await _write('docs/guide/browserslist', '# Old browsers\nsafari 15\n');
      const resolver = createTargetsResolver({ root });
      const list = (browsers: string[], source: string) => ({ browsers, queries: browsers, source });
      expect(resolver.resolve('docs/guide/nested/README.md')).toEqual({
        targets: { js: list(['safari 15'], 'docs/guide/browserslist'), css: list(['safari 15'], 'docs/guide/browserslist') },
        watch: 'docs/guide/browserslist',
      });
      expect(resolver.resolve('README.md')).toEqual({
        targets: { js: list(['chrome 110'], 'package.json'), css: list(['chrome 110'], 'package.json') },
        watch: 'package.json',
      });
      // The root's package.json gives no browserslist field here: the config above the root counts, and is never watched
      await _write('package.json', JSON.stringify({ name: 'host' }));
      expect(createTargetsResolver({ root }).resolve('README.md')).toEqual({
        targets: { js: list(['firefox 100'], '../.browserslistrc'), css: list(['firefox 100'], '../.browserslistrc') },
      });
    });

    it('Lets showroom.json win over a config in the root or above it, per key, and lose to a nested one', async () => {
      await _write('.browserslistrc', 'chrome 110\n');
      await _write('docs/.browserslistrc', 'firefox 110\n');
      const resolver = createTargetsResolver({ root, targets: { css: 'safari 16' } });
      const root_ = resolver.resolve('README.md').targets!;
      expect(root_.js?.source).toBe('.browserslistrc');
      expect(root_.css?.source).toBe('showroom.json');
      const nested = resolver.resolve('docs/README.md').targets!;
      expect(nested.js?.source).toBe('docs/.browserslistrc');
      expect(nested.css?.source).toBe('docs/.browserslistrc');
    });

    it("Takes a config's production section, else its unsectioned queries, else nothing", async () => {
      await _write('a/.browserslistrc', 'chrome 100\n[production]\nchrome 120\n[development]\nlast 1 chrome version\n');
      await _write('b/.browserslistrc', 'chrome 101\n[development]\nlast 1 chrome version\n');
      await _write('c/.browserslistrc', '[development]\nlast 1 chrome version\n');
      await _write('d/package.json', JSON.stringify({ browserslist: { production: ['firefox 120'], development: ['last 1 firefox version'] } }));
      const resolver = createTargetsResolver({ root, targets: { js: 'safari 16' } });
      expect(resolver.resolve('a/README.md').targets?.js?.queries).toEqual(['chrome 120']);
      expect(resolver.resolve('b/README.md').targets?.js?.queries).toEqual(['chrome 101']);
      // With neither, the config is no source: showroom.json's js applies, and nothing gives css
      expect(resolver.resolve('c/README.md')).toEqual({
        targets: { js: { browsers: ['safari 16.0'], queries: ['safari 16'], source: 'showroom.json' } },
        watch: 'c/.browserslistrc',
      });
      expect(resolver.resolve('d/README.md').targets?.css?.queries).toEqual(['firefox 120']);
    });

    it("Ignores browserslist's environment variables for its config, its environment and its usage statistics", async () => {
      await _write('.browserslistrc', 'chrome 110\n[development]\nfirefox 110\n');
      await _write('../other', 'safari 15\n');
      vi.stubEnv('BROWSERSLIST', 'ie 6');
      vi.stubEnv('BROWSERSLIST_CONFIG', join(root, '../other'));
      vi.stubEnv('BROWSERSLIST_ENV', 'development');
      vi.stubEnv('NODE_ENV', 'development');
      // Read, a usage statistics file that doesn't exist would fail every query
      vi.stubEnv('BROWSERSLIST_STATS', join(root, 'no-such-stats.json'));
      const resolver = createTargetsResolver({ root, targets: { css: 'defaults' } });
      const { targets } = resolver.resolve('README.md');
      expect(targets?.js?.browsers).toEqual(['chrome 110']);
      expect(targets?.css?.browsers).not.toContain('ie 6');
      expect(targets?.css?.browsers).not.toContain('safari 15');
    });

    it("Fails a showcase on a host config's refused or invalid query, naming it, and on a folder with two configs", async () => {
      await _write('a/.browserslistrc', 'extends showroom-no-such-config\n');
      await _write('b/.browserslistrc', 'browserslist config\n');
      await _write('c/.browserslistrc', 'chrome 9999\n');
      await _write('d/.browserslistrc', 'chrome 100\n');
      await _write('d/browserslist', 'chrome 100\n');
      const resolver = createTargetsResolver({ root });
      expect(resolver.resolve('a/README.md')).toEqual({
        error: expect.stringMatching(/^a\/\.browserslistrc: the JavaScript targets can't be resolved: .*"extends" queries are not supported/),
        watch: 'a/.browserslistrc',
      });
      expect(resolver.resolve('b/README.md').error).toMatch(/^b\/\.browserslistrc: .*"browserslist config" queries are not supported/);
      expect(resolver.resolve('c/README.md').error).toMatch(/^c\/\.browserslistrc: .*Unknown version 9999 of chrome/);
      expect(resolver.resolve('d/README.md').error).toMatch(/^The browserslist config for d can't be read: .*contains both \.browserslistrc and browserslist/);
    });

    it('Falls back to the default for a key resolving to no browser, or to none Vite can target, warning once per source and key', async () => {
      await _write('a/.browserslistrc', 'op_mini all\n');
      await _write('b/.browserslistrc', 'chrome 100\n');
      const resolver = createTargetsResolver({ root, targets: { js: 'chrome > 999', css: 'chrome > 999' } });
      expect(resolver.resolve('README.md')).toEqual({ targets: {} });
      expect(resolver.resolve('other/README.md')).toEqual({ targets: {} });
      expect(resolver.resolve('a/README.md')).toEqual({ targets: {}, watch: 'a/.browserslistrc' });
      expect(resolver.resolve('a/nested/README.md')).toEqual({ targets: {}, watch: 'a/.browserslistrc' });
      expect(resolver.resolve('b/README.md').targets?.js?.browsers).toEqual(['chrome 100']);
      expect(resolver.warnings).toEqual([
        { message: 'The JavaScript targets resolve to no browser, so the default applies: chrome > 999', path: 'showroom.json' },
        { message: 'The CSS targets resolve to no browser, so the default applies: chrome > 999', path: 'showroom.json' },
        { message: 'The JavaScript targets resolve to no browser Vite can target, so the default applies: op_mini all', path: 'a/.browserslistrc' },
        { message: 'The CSS targets resolve to no browser Vite can target, so the default applies: op_mini all', path: 'a/.browserslistrc' },
      ]);
    });

    it('Reads an edited config afresh in the next run', async () => {
      await _write('.browserslistrc', 'chrome 100\n');
      expect(createTargetsResolver({ root }).resolve('README.md').targets?.js?.browsers).toEqual(['chrome 100']);
      await _write('.browserslistrc', 'chrome 110\n');
      expect(createTargetsResolver({ root }).resolve('README.md').targets?.js?.browsers).toEqual(['chrome 110']);
    });

    it("Keeps browserslist's warnings out of the terminal, and restores the console after a throw", async () => {
      // An unparsable package.json is skipped with a console warning by browserslist
      await _write('a/package.json', '{ not json');
      await _write('b/.browserslistrc', 'chrome 100\n');
      await _write('b/browserslist', 'chrome 100\n');
      const warn = vi.spyOn(console, 'warn');
      const spied = console.warn;
      const resolver = createTargetsResolver({ root });
      expect(resolver.resolve('a/README.md')).toEqual({ targets: {} });
      expect(resolver.resolve('b/README.md').error).toBeDefined();
      expect(warn).not.toHaveBeenCalled();
      expect(console.warn).toBe(spied);
    });
  });
});
