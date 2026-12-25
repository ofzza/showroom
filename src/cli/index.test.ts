/**
 * Tests of the `showroom` command line
 */

import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { cp, mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBuildCacheFolder, getBuildCacheRoot } from '../build-cache/index.js';
import { getCacheFolder, getProcessIdentity, OWNER_FILE } from '../processes/index.js';
import { createCliInput, createScratchFolder, useOwnCacheFolder, type ScratchFolder } from '../testing/index.js';
import { CACHE_USAGE, main, USAGE, type CliInput } from './index.js';

/**
 * Gets the path of a fixture host repository
 * @param name Name of the fixture
 * @returns Path of the fixture's root
 */
function _fixture(name: string): string {
  return fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url));
}

/**
 * Runs the command line, capturing its output, with an input that is no terminal unless one is given, so it never waits on a prompt
 * @param args Command line arguments
 * @param input Input to ask through (see createCliInput())
 * @returns Exit code, and everything written to stdout and stderr
 */
async function _run(args: string[], input: CliInput = createCliInput().input): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await main(args, { stdout: (text) => (stdout += text), stderr: (text) => (stderr += text) }, input);
  return { code, stdout, stderr };
}

/**
 * Environment variables os.tmpdir() reads, the OS temp folder's (TMPDIR on Linux and macOS, TMP and TEMP on Windows)
 */
const _TEMPORARY_FOLDER_VARIABLES = ['TMPDIR', 'TMP', 'TEMP'];

describe('cli', () => {
  // Tests main() through its arguments, exit code and captured output, running `check` on the fixture host repositories in `test/fixtures/`, and `serve`
  // and `build` only where their first check fails.

  describe('check', () => {
    // Where each part of a check's outcome goes: host information to stdout, issues to stderr, pass or fail to the exit code.

    it('Writes the host information to stdout and exits with 0 when the check passes', async () => {
      const { code, stdout, stderr } = await _run(['check', '--root', _fixture('minimal')]);
      expect(code).toBe(0);
      expect(stderr).toBe('');
      expect(JSON.parse(stdout).project.name).toBe('minimal-host');
      expect(stdout).toMatch(/^\{\n {2}"project"/);
    });

    it('Writes warnings to stderr without failing', async () => {
      const { code, stdout, stderr } = await _run(['check', '--root', _fixture('duplicates')]);
      expect(code).toBe(0);
      expect(JSON.parse(stdout).project.name).toBe('duplicates-host');
      expect(stderr).toBe(
        'warning: LICENCE: Several license files in the root (LICENCE, LICENSE.txt); using LICENCE\n' +
          'warning: README.md: Several readme files in the root (README.md, README, README.txt); using README.md\n',
      );
    });

    it('Writes errors to stderr, nothing to stdout, and exits with 1 when the check fails', async () => {
      const { code, stdout, stderr } = await _run(['check', '--root', _fixture('unknown-stack')]);
      expect(code).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).toBe(
        'error: showroom.json: "project" has no "name", which a host repository without a stack adapter must give ("stack" "cobol" names no stack adapter; they are: dotnet, typescript)\n',
      );
    });

    it('Overrides the output folder with --out-dir, relative to the current directory', async () => {
      const outDir = relative(process.cwd(), join(_fixture('output-folder'), 'unmarked'));
      const { code, stdout } = await _run(['check', '--root', _fixture('output-folder'), '--out-dir', outDir]);
      expect(code).toBe(0);
      expect(JSON.parse(stdout).documentation.map((file: { path: string }) => file.path)).toEqual(['README.md', 'showroom/README.md']);
    });

    it('Writes nothing to stdout with --quiet, keeping the issues and the exit code', async () => {
      const { code, stdout, stderr } = await _run(['check', '--quiet', '--root', _fixture('duplicates')]);
      expect(code).toBe(0);
      expect(stdout).toBe('');
      expect(stderr).toMatch(/^warning: LICENCE: /);
      const failed = await _run(['check', '--quiet', '--root', _fixture('unknown-stack')]);
      expect(failed.code).toBe(1);
      expect(failed.stderr).toBe(
        'error: showroom.json: "project" has no "name", which a host repository without a stack adapter must give ("stack" "cobol" names no stack adapter; they are: dotnet, typescript)\n',
      );
    });

    it("Fails on an --out-dir that is the host repository's root", async () => {
      const root = _fixture('minimal');
      const { code, stderr } = await _run(['check', '--root', root, '--out-dir', root]);
      expect(code).toBe(1);
      expect(stderr).toBe(`error: Output folder "${root}" is the host repository's root\n`);
    });
  });

  describe('Arguments', () => {
    // Help, and every way the arguments can be wrong.

    it('Shows the help with --help', async () => {
      expect(await _run(['--help'])).toEqual({ code: 0, stdout: USAGE, stderr: '' });
    });

    it('Fails without a command', async () => {
      const { code, stderr } = await _run([]);
      expect(code).toBe(1);
      expect(stderr).toBe(`No command given\n\n${USAGE}`);
    });

    it('Fails on an invalid --pass-env name, on every command, before it starts', async () => {
      for (const command of ['check', 'serve', 'build']) {
        const { code, stdout, stderr } = await _run([command, '--pass-env', 'A=B', '--root', _fixture('minimal')]);
        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toBe(`Invalid --pass-env name: "A=B"\n\n${USAGE}`);
      }
      expect((await _run(['check', '--quiet', '--pass-env', 'A', '--pass-env', 'B', '--root', _fixture('minimal')])).code).toBe(0);
    });

    it('Fails on a --workers that is no positive integer, on every command, before it starts', async () => {
      for (const command of ['check', 'serve', 'build']) {
        for (const workers of ['0', '-1', '1.5', 'two', '', '1e3', '99999999999999999999']) {
          const showcases = command === 'check' ? ['--showcases'] : [];
          const { code, stdout, stderr } = await _run([command, ...showcases, `--workers=${workers}`, '--root', _fixture('minimal')]);
          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toBe(`Invalid --workers: ${JSON.stringify(workers)}; give a positive integer\n\n${USAGE}`);
        }
      }
    });

    it('Fails on --workers with check without --showcases, and takes it with --showcases', async () => {
      const { code, stdout, stderr } = await _run(['check', '--workers', '2', '--root', _fixture('minimal')]);
      expect(code).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).toBe(`--workers only applies to serve, build, and check with --showcases\n\n${USAGE}`);
      expect((await _run(['check', '--quiet', '--showcases', '--workers', '2', '--root', _fixture('minimal')])).code).toBe(0);
    });

    it('Fails on --no-cache with check without --showcases, and takes it with --showcases', async () => {
      const { code, stdout, stderr } = await _run(['check', '--no-cache', '--root', _fixture('minimal')]);
      expect(code).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).toBe(`--no-cache only applies to serve, build, and check with --showcases\n\n${USAGE}`);
      expect((await _run(['check', '--quiet', '--showcases', '--no-cache', '--root', _fixture('minimal')])).code).toBe(0);
    });

    it('Fails on --all outside cache clear, on every command', async () => {
      for (const command of ['check', 'serve', 'build']) {
        const { code, stdout, stderr } = await _run([command, '--all', '--root', _fixture('minimal')]);
        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toBe(`--all only applies to cache clear\n\n${USAGE}`);
      }
    });

    it('Fails on an unknown command', async () => {
      const { code, stderr } = await _run(['deploy']);
      expect(code).toBe(1);
      expect(stderr).toBe(`Unknown command: deploy\n\n${USAGE}`);
    });

    it('Fails on an unknown option', async () => {
      const { code, stderr } = await _run(['check', '--out']);
      expect(code).toBe(1);
      expect(stderr).toMatch(/^Unknown option '--out'/);
    });

    it('Lists the serve and build commands, and every option, in the help', () => {
      expect(USAGE).toMatch(/^ {2}serve {4}/m);
      expect(USAGE).toMatch(/^ {2}build {4}/m);
      expect(USAGE).toMatch(/^ {2}--out-dir <dir> /m);
      expect(USAGE).toMatch(/^ {2}--port <port> /m);
      expect(USAGE).toMatch(/^ {2}--showcases {6}/m);
      expect(USAGE).toMatch(/^ {2}--quiet {10}/m);
      expect(USAGE).toMatch(/^ {2}--pass-env <name>$/m);
      expect(USAGE).toMatch(/^ {2}--workers <n> {4}/m);
      expect(USAGE).toMatch(/^ {2}--trust {10}/m);
      expect(USAGE).toMatch(/^ {2}--no-trust {7}/m);
      expect(USAGE).toMatch(/^ {2}--no-cache {7}/m);
      expect(USAGE).toMatch(/^ {2}cache clear$/m);
    });

    it('Fails on --quiet with serve and build, before either starts', async () => {
      for (const command of ['serve', 'build']) {
        const { code, stdout, stderr } = await _run([command, '--quiet', '--root', _fixture('minimal')]);
        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toBe(`--quiet only applies to check\n\n${USAGE}`);
      }
    });

    it('Fails on --showcases with serve and build, before either starts', async () => {
      for (const command of ['serve', 'build']) {
        const { code, stdout, stderr } = await _run([command, '--showcases', '--root', _fixture('minimal')]);
        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toBe(`--showcases only applies to check (build always builds the showcases)\n\n${USAGE}`);
      }
    });

    it('Builds no showcase with --showcases when the static check fails', async () => {
      // The showcases are only built once the static check passes, so this never reaches a showcase adapter's build()
      const { code, stdout, stderr } = await _run(['check', '--showcases', '--root', _fixture('unknown-stack')]);
      expect(code).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).toBe(
        'error: showroom.json: "project" has no "name", which a host repository without a stack adapter must give ("stack" "cobol" names no stack adapter; they are: dotnet, typescript)\n',
      );
    });

    it('Fails on an invalid port, before serving', async () => {
      for (const port of ['0', '65536', 'abc', '80.5', '-1']) {
        const { code, stdout, stderr } = await _run(['serve', `--port=${port}`]);
        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toBe(`Invalid port: ${port}\n\n${USAGE}`);
      }
    });

    it('Fails on --port with check', async () => {
      const { code, stderr } = await _run(['check', '--port', '8080', '--root', _fixture('minimal')]);
      expect(code).toBe(1);
      expect(stderr).toBe(`--port only applies to serve\n\n${USAGE}`);
    });

    it('Fails on --port with build, before building', async () => {
      const { code, stderr } = await _run(['build', '--port', '8080', '--root', _fixture('minimal')]);
      expect(code).toBe(1);
      expect(stderr).toBe(`--port only applies to serve\n\n${USAGE}`);
    });
  });

  describe('Trust', () => {
    // --trust and --no-trust (D699, D751 and D759 in .workflow/), and the warning of a run without either, on fixtures with and without showcases.

    it('Fails on --trust with --no-trust, on every command, before it starts', async () => {
      for (const command of ['check', 'serve', 'build']) {
        const { code, stdout, stderr } = await _run([command, '--trust', '--no-trust', '--root', _fixture('minimal')]);
        expect(code).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toBe(`--trust and --no-trust can't be given together\n\n${USAGE}`);
      }
    });

    it('Warns how to allow the host repository to run without either flag, only when it has something to trust', async () => {
      const { code, stderr } = await _run(['check', '--quiet', '--root', _fixture('links')]);
      expect(code).toBe(0);
      expect(stderr).toMatch(/^warning: The host repository isn't trusted, so none of its code runs.*pass --trust.*--no-trust/);
      expect(stderr.match(/isn't trusted, so none/g)).toHaveLength(1);
      // The minimal fixture has no showcase: nothing to trust, nothing to say
      expect((await _run(['check', '--quiet', '--root', _fixture('minimal')])).stderr).toBe('');
    });

    it("Doesn't warn with either flag", async () => {
      for (const flag of ['--trust', '--no-trust']) {
        expect((await _run(['check', flag, '--quiet', '--root', _fixture('links')])).stderr).not.toMatch(/isn't trusted, so none/);
      }
    });

    it('Passes the flags on to serve and build', async () => {
      // The showcase-errors fixture's check fails after trust is decided, so neither starts anything
      for (const command of ['serve', 'build']) {
        const args = [command, '--root', _fixture('showcase-errors'), ...(command === 'serve' ? ['--port', '8080'] : [])];
        const untrusted = await _run(args);
        expect(untrusted.code).toBe(1);
        expect(untrusted.stderr).toMatch(/^warning: The host repository isn't trusted/);
        expect(untrusted.stderr).not.toMatch(/Custom showcase adapter "broken"/);
        expect((await _run([...args, '--no-trust'])).stderr).not.toMatch(/isn't trusted, so none/);
        // Trusted, its custom showcase adapters load, and their errors show
        expect((await _run([...args, '--trust'])).stderr).toMatch(/Custom showcase adapter "broken"/);
      }
    });
  });

  describe('Prompt', () => {
    // The prompt of a run without either flag (D693, D694, D724 in SPEC-S14-trust.md, D761-D763 and D766 in PLAN-P19-trust.md), through an injected
    // input (createCliInput()) answering as given and recording the questions. The showcase-errors fixture's custom showcase adapter "broken" only
    // reports its error when it is loaded, so its error shows whether the answer trusted the host repository.

    /**
     * Runs `check --quiet` on a fixture in a terminal answering as given
     * @param name Name of the fixture
     * @param answers The answers to give
     * @param args More arguments
     * @returns The run's outcome, and the questions asked
     */
    const ask = async (name: string, answers: (string | null)[], args: string[] = []) => {
      const { input, questions } = createCliInput(true, answers);
      return { ...(await _run(['check', '--quiet', '--root', _fixture(name), ...args], input)), questions };
    };

    it('Trusts the host repository on y or yes, in any case, around spaces', async () => {
      for (const answer of ['y', 'Y', 'yes', ' YES ']) {
        const { code, stderr, questions } = await ask('showcase-errors', [answer]);
        expect(code).toBe(1);
        expect(questions).toHaveLength(1);
        expect(stderr).toMatch(/Custom showcase adapter "broken": /);
      }
    });

    it("Doesn't trust it on any other answer, the default and the end of the input, saying nothing more", async () => {
      for (const answer of ['', 'n', 'no', 'yeah', 'y es']) {
        const { stderr, questions } = await ask('showcase-errors', [answer]);
        expect(questions).toHaveLength(1);
        expect(stderr).not.toMatch(/Custom showcase adapter "broken": /);
        expect(stderr).not.toMatch(/isn't trusted, so none/);
      }
    });

    it('Names what would run, and asks with no as the default', async () => {
      const root = _fixture('showcase-errors');
      const [question] = (await ask('showcase-errors', ['n'])).questions;
      const lines = question!.split('\n');
      expect(lines[0]).toBe("showroom would run the host repository's code on this machine, with your rights:");
      // The "broken" adapter's module is missing, so only the two that exist are named, by their real paths
      expect(lines[1]).toBe(`  custom showcase adapters: needy (${join(root, 'adapters', 'needy.js')}), throwing (${join(root, 'adapters', 'throwing.js')})`);
      expect(lines.at(-3)).toMatch(/^ {2}\d+ showcases, built and run$/);
      expect(lines.at(-2)).toBe('Only trust a repository whose code you would run yourself.');
      expect(lines.at(-1)).toBe(`Trust ${root} and run its code? [y/N] `);
    });

    it('Names the tools a build would load', async () => {
      const [question] = (await ask('showcase-ts', ['n'])).questions;
      expect(question).toMatch(/^ {2}tools, including: typescript \(\/.*\)$/m);
      expect(question).not.toMatch(/custom showcase adapters/);
    });

    it('Escapes the control characters of what it names', async () => {
      // A bidirectional control in the root's path would reorder the line it is shown on
      const scratch = await createScratchFolder('trust-\u202e-');
      try {
        await cp(_fixture('links'), scratch.path, { recursive: true });
        const { input, questions } = createCliInput(true, ['n']);
        await _run(['check', '--quiet', '--root', scratch.path], input);
        expect(questions[0]).not.toContain('\u202e');
        expect(questions[0]).toContain('trust-\\u202e-');
      } finally {
        await scratch.remove();
      }
    });

    it('Ends the command on Ctrl-C, on every command, before it starts', async () => {
      for (const command of ['check', 'serve', 'build']) {
        const { input, questions } = createCliInput(true, [null]);
        const { code, stdout, stderr } = await _run(
          [command, '--root', _fixture('showcase-errors'), ...(command === 'serve' ? ['--port', '8080'] : [])],
          input,
        );
        expect(questions).toHaveLength(1);
        expect(code).toBe(130);
        expect(stdout).toBe('');
        expect(stderr).toBe('\n');
      }
    });

    it('Never asks with nothing to trust, with either flag, or with no terminal', async () => {
      expect((await ask('minimal', ['y'])).questions).toEqual([]);
      for (const flag of ['--trust', '--no-trust']) {
        expect((await ask('showcase-errors', ['y'], [flag])).questions).toEqual([]);
      }
      const { input, questions } = createCliInput(false, ['y']);
      const { stderr } = await _run(['check', '--quiet', '--root', _fixture('showcase-errors')], input);
      expect(questions).toEqual([]);
      expect(stderr).toMatch(/^warning: The host repository isn't trusted.*in a terminal, showroom would have asked/);
    });
  });

  describe('serve', () => {
    // Only how main() hands over to serve: its unit tests never start the dev server (see AGENTS.md › Testing), so this runs serve where its first check
    // fails, before it starts anything.

    it('Exits with 1, writing the issues to stderr, when the first check fails', async () => {
      const { code, stdout, stderr } = await _run(['serve', '--root', _fixture('unknown-stack'), '--port', '8080']);
      expect(code).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).toBe(
        'error: showroom.json: "project" has no "name", which a host repository without a stack adapter must give ("stack" "cobol" names no stack adapter; they are: dotnet, typescript)\n',
      );
    });

    it('Passes --out-dir on to serve', async () => {
      const root = _fixture('minimal');
      const { code, stderr } = await _run(['serve', '--root', root, '--out-dir', root, '--port', '8080']);
      expect(code).toBe(1);
      expect(stderr).toBe(`error: Output folder "${root}" is the host repository's root\n`);
    });
  });

  describe('build', () => {
    // Only how main() hands over to build: its unit tests never run Vite (see AGENTS.md › Testing), so this runs build where its check fails, before it
    // writes anything.

    it('Exits with 1, writing the issues to stderr, when the check fails', async () => {
      const { code, stdout, stderr } = await _run(['build', '--root', _fixture('unknown-stack')]);
      expect(code).toBe(1);
      expect(stdout).toBe('');
      expect(stderr).toBe(
        'error: showroom.json: "project" has no "name", which a host repository without a stack adapter must give ("stack" "cobol" names no stack adapter; they are: dotnet, typescript)\n',
      );
    });

    it('Passes --out-dir on to build', async () => {
      const root = _fixture('minimal');
      const { code, stderr } = await _run(['build', '--root', root, '--out-dir', root]);
      expect(code).toBe(1);
      expect(stderr).toBe(`error: Output folder "${root}" is the host repository's root\n`);
    });
  });
  describe('cache clear', () => {
    // Tests `showroom cache clear` in a cache folder of its own (useOwnCacheFolder()), on build cache and run folders filled by hand: what it
    // empties and removes, its lines, its usage and its usage errors. Its `--all` also removes earlier versions' temporary folders from the OS temp
    // folder (D1184, .workflow/PLAN-P39-temporary-folders-and-serve-memory.md), and the unit tier's is the real one, so every test of the group runs
    // with an OS temp folder of its own: os.tmpdir() reads TMPDIR (TMP and TEMP on Windows), set around each test by the hooks below. See AGENTS.md
    // › Testing.

    let temporary: ScratchFolder;
    const previous: Record<string, string | undefined> = {};

    beforeEach(async () => {
      temporary = await createScratchFolder('tmp-');
      for (const name of _TEMPORARY_FOLDER_VARIABLES) {
        previous[name] = process.env[name];
        process.env[name] = temporary.path;
      }
    });

    afterEach(async () => {
      for (const name of _TEMPORARY_FOLDER_VARIABLES) {
        if (previous[name] === undefined) delete process.env[name];
        else process.env[name] = previous[name];
      }
      await temporary.remove();
    });

    it('Runs every test with an OS temp folder of its own', () => {
      // Guards the hooks above: a test of the group added later inherits them
      expect(tmpdir()).toBe(temporary.path);
    });

    /**
     * Fills the build cache folders of two host repositories with an entry each
     * @returns The two folders
     */
    async function fill(): Promise<[string, string]> {
      const folders: [string, string] = [getBuildCacheFolder(_fixture('minimal')), getBuildCacheFolder(_fixture('duplicates'))];
      for (const folder of folders) {
        await mkdir(join(folder, 'production'), { recursive: true });
        await writeFile(join(folder, 'production', 'a.entry'), 'entry');
      }
      return folders;
    }

    it("Empties the build cache of the host repository --root names, and only that one's", async () => {
      const cache = await useOwnCacheFolder();
      try {
        const [minimal, duplicates] = await fill();
        const { code, stdout, stderr } = await _run(['cache', 'clear', '--root', _fixture('minimal')]);
        expect(code).toBe(0);
        expect(stderr).toBe('');
        expect(stdout).toBe(`Emptied the build cache: ${minimal}\n`);
        expect(await readdir(getBuildCacheRoot())).toEqual([relative(getBuildCacheRoot(), duplicates)]);
      } finally {
        await cache.restore();
      }
    });

    it("Empties the current directory's build cache by default, needing no showroom.json", async () => {
      const cache = await useOwnCacheFolder();
      try {
        const { code, stdout } = await _run(['cache', 'clear']);
        expect(code).toBe(0);
        expect(stdout).toBe(`Emptied the build cache: ${getBuildCacheFolder('.')}\n`);
      } finally {
        await cache.restore();
      }
    });

    it("Empties every host repository's build cache with --all", async () => {
      const cache = await useOwnCacheFolder();
      try {
        await fill();
        const { code, stdout } = await _run(['cache', 'clear', '--all']);
        expect(code).toBe(0);
        expect(stdout).toBe(`Emptied the build cache: ${getBuildCacheRoot()}\n`);
        expect(await readdir(getCacheFolder())).toEqual([]);
      } finally {
        await cache.restore();
      }
    });

    it("Removes stale run folders, and with --all those without an owner and earlier versions' temporary folders, a line for each kind", async () => {
      // D1183, D1184, D1196 (.workflow/PLAN-P39-temporary-folders-and-serve-memory.md), in the group's own OS temp folder
      const cache = await useOwnCacheFolder();
      try {
        const runs = getCacheFolder();
        const identity = getProcessIdentity();
        const owned = async (name: string, pid: number) => {
          await mkdir(join(runs, name), { recursive: true });
          await writeFile(join(runs, name, OWNER_FILE), JSON.stringify({ ...identity, pid }));
        };
        await owned('run-gone01', 2147483646);
        await owned('run-alive1', process.pid);
        await mkdir(join(runs, 'run-noown1'), { recursive: true });
        for (const name of ['showroom-abc123', 'showroom-showcases-def456', 'tsshowcase-ghi789', 'showroom-notes']) {
          await mkdir(join(temporary.path, name));
        }
        await symlink(join(temporary.path, 'showroom-notes'), join(temporary.path, 'showroom-lnk123'));

        const first = await _run(['cache', 'clear']);
        expect(first.code).toBe(0);
        expect(first.stdout).toBe(`Emptied the build cache: ${getBuildCacheFolder('.')}\nRemoved 1 stale run folder from ${runs}\n`);
        expect((await readdir(runs)).sort()).toEqual(['run-alive1', 'run-noown1']);
        expect((await readdir(temporary.path)).length).toBe(5);

        const all = await _run(['cache', 'clear', '--all']);
        expect(all.code).toBe(0);
        expect(all.stdout).toBe(
          `Emptied the build cache: ${getBuildCacheRoot()}\nRemoved 1 stale run folder from ${runs}\n` +
            `Removed 3 temporary folders of earlier versions from ${temporary.path}\n`,
        );
        // This process's own run folder stays, as does what isn't named as earlier versions named theirs, and a link
        expect(await readdir(runs)).toEqual(['run-alive1']);
        expect((await readdir(temporary.path)).sort()).toEqual(['showroom-lnk123', 'showroom-notes']);
      } finally {
        await cache.restore();
      }
    });

    it('Writes its own usage with --help', async () => {
      for (const args of [
        ['cache', '--help'],
        ['cache', 'clear', '--help'],
      ]) {
        const { code, stdout, stderr } = await _run(args);
        expect(code).toBe(0);
        expect(stderr).toBe('');
        expect(stdout).toBe(CACHE_USAGE);
      }
      expect(CACHE_USAGE).toMatch(/^ {2}--root <dir> /m);
      expect(CACHE_USAGE).toMatch(/^ {2}--all {12}/m);
    });

    it('Fails on its usage errors, emptying nothing', async () => {
      const cache = await useOwnCacheFolder();
      try {
        await fill();
        for (const [args, message] of [
          [['cache'], 'No cache command given'],
          [['cache', 'drop'], 'Unknown command: cache drop'],
          [['cache', 'clear', 'now'], 'Unknown command: cache clear now'],
          [['cache', 'clear', '--all', '--root', '.'], "--root and --all can't be given together"],
          [['cache', 'clear', '--trust'], "--trust doesn't apply to cache clear"],
          [['cache', 'clear', '--no-cache'], "--no-cache doesn't apply to cache clear"],
        ] as const) {
          const { code, stdout, stderr } = await _run([...args]);
          expect(code).toBe(1);
          expect(stdout).toBe('');
          expect(stderr).toBe(`${message}\n\n${CACHE_USAGE}`);
        }
        expect(await readdir(getBuildCacheRoot())).toHaveLength(2);
      } finally {
        await cache.restore();
      }
    });
  });
});
