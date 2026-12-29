/**
 * Tests of the build worker: copying build results so they can be posted, building a group with one showcase adapter (shared with the main thread),
 * and runBuildWorker() run in-process with a fake port, on a scratch host repository's custom showcase adapters
 */

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createScratchFolder, createTestProject, type ScratchFolder } from '../../testing/index.js';
import { buildGroup, copyBuildResult, runBuildWorker, type BuildWorkerJob, type BuildWorkerMessage, type BuildWorkerRequest } from './index.js';

describe('showcases/worker', () => {
  // copyBuildResult() on hand-written results; runBuildWorker() given a fake port, whose postMessage() clones as a real one does (structuredClone()),
  // fed hand-written requests, building with custom showcase adapters written into a scratch folder (loaded in-process). Real build workers are
  // tested in src/showcases/index.integration.test.ts.

  describe('copyBuildResult()', () => {
    // What a build worker posts of a result (D1174 in .workflow/PLAN-P38-build-performance.md).

    it('Copies the fields checkBuildResult() reads, bytes into a Uint8Array of their exact size', () => {
      const pool = new Uint8Array([0, 1, 2, 3, 4, 5]);
      const bytes = pool.subarray(2, 4);
      const copy = copyBuildResult({
        page: 'index.html',
        files: [
          { path: 'index.html', content: '<p>Page</p>', extra: true },
          { path: 'a.bin', content: bytes },
        ],
        reads: ['a.txt'],
        outsideReads: ['/b.json'],
        checks: ['type check'],
        issues: [{ severity: 'warning', message: 'Careful' }],
        other: () => 1,
      }) as { files: { content: Uint8Array }[] };
      expect(copy).toEqual({
        page: 'index.html',
        files: [
          { path: 'index.html', content: '<p>Page</p>' },
          { path: 'a.bin', content: new Uint8Array([2, 3]) },
        ],
        reads: ['a.txt'],
        outsideReads: ['/b.json'],
        checks: ['type check'],
        issues: [{ severity: 'warning', message: 'Careful' }],
      });
      expect(copy.files[1].content.buffer.byteLength).toBe(2);
      expect(copyBuildResult({ recording: { lines: [] } })).toEqual({ recording: { lines: [] } });
    });

    it('Leaves anything else as it is, for checkBuildResult() to refuse', () => {
      for (const result of [undefined, null, 'page', 3, ['index.html']]) expect(copyBuildResult(result)).toEqual(result);
      expect(copyBuildResult({ files: 'index.html' })).toEqual({ files: 'index.html' });
      expect(copyBuildResult({ files: [null, 'a'] })).toEqual({ files: [null, 'a'] });
    });
  });

  describe('buildGroup()', () => {
    // A group built with one showcase adapter, as a build worker and the main thread with one build worker do (D1223, D1224 in
    // .workflow/PLAN-P41-main-thread-groups.md), with a fake showcase adapter recording what happens to it, in order.

    /**
     * Makes a fake showcase adapter recording its builds and its closing
     * @param events Where it records them
     * @param fail Index of a showcase whose build throws
     * @returns The showcase adapter
     */
    const fake = (events: string[], fail?: number) => ({
      name: 'fake',
      validate: () => ({ errors: [], warnings: [] }),
      build: async ({ index }: { index: number }) => {
        events.push(`build ${index}`);
        if (index === fail) throw new Error(`fails ${index}`);
        return { index };
      },
      close: async () => void events.push('close'),
    });

    /**
     * Builds a group with a fake showcase adapter
     * @param options What differs from the defaults: closing it, the aborting, the showcase adapter or why there is none
     * @returns What happened, in order, and the close errors
     */
    const run = async ({ close = true, abortAfter, adapter }: { close?: boolean; abortAfter?: number; adapter?: (events: string[]) => unknown } = {}) => {
      const events: string[] = [];
      const closeErrors = await buildGroup({
        name: 'fake',
        adapter: (adapter?.(events) ?? fake(events, 1)) as never,
        close,
        jobs: [{ index: 0 }, { index: 1 }, { index: 2 }],
        isAborted: () => abortAfter !== undefined && events.filter((event) => event.startsWith('post')).length > abortAfter,
        build: (built, job) => built.build(job as never),
        post: (index, outcome) => void events.push(`post ${index} ${'error' in outcome ? outcome.error : JSON.stringify(outcome.result)}`),
      });
      return { events, closeErrors };
    };

    it('Builds the showcases in order, posting each outcome, and closes the showcase adapter after the last', async () => {
      expect(await run()).toEqual({
        events: ['build 0', 'post 0 {"index":0}', 'build 1', 'post 1 fails 1', 'build 2', 'post 2 {"index":2}', 'close'],
        closeErrors: [],
      });
    });

    it('Leaves a custom showcase adapter open, as it lives for the run', async () => {
      expect((await run({ close: false })).events).not.toContain('close');
    });

    it('Stops before the next showcase once aborted, closing the showcase adapter still', async () => {
      expect((await run({ abortAfter: 0 })).events).toEqual(['build 0', 'post 0 {"index":0}', 'close']);
    });

    it('Returns the error of closing the showcase adapter', async () => {
      const failing = (events: string[]) => ({
        ...fake(events),
        close: async () => {
          throw new Error('cannot close');
        },
      });
      expect((await run({ adapter: failing })).closeErrors).toEqual([{ name: 'fake', message: 'cannot close' }]);
    });

    it('Fails every showcase with why there is no showcase adapter', async () => {
      expect((await run({ adapter: () => 'Showcase adapter "fake" is not available' })).events).toEqual([
        'post 0 Showcase adapter "fake" is not available',
        'post 1 Showcase adapter "fake" is not available',
        'post 2 Showcase adapter "fake" is not available',
      ]);
    });
  });

  describe('runBuildWorker()', () => {
    // A scratch host repository with a custom showcase adapter `echo` building each showcase into a page of its entry point (one whose entry point is
    // `throw.txt` throwing, `odd.txt` returning a function, `wait.txt` waiting until the test releases it), counting how many times its factory ran
    // and failing to close; built-in showcase adapters by name.

    let scratch: ScratchFolder | undefined;

    afterEach(async () => {
      await scratch?.remove();
      scratch = undefined;
      delete (globalThis as Record<string, unknown>).__showroomWorkerTest;
    });

    /**
     * Represents what the `echo` showcase adapter shares with the test
     */
    interface Shared {
      factories: number;
      release?: () => void;
    }

    /**
     * Starts a build worker on a fake port, in-process
     * @returns The messages it posted, a function sending it a request, one aborting the run (its shared flag), and what `echo` shares
     */
    async function _start() {
      scratch = await createScratchFolder('worker-');
      await writeFile(join(scratch.path, 'package.json'), JSON.stringify({ name: 'worker-host', type: 'module' }));
      await writeFile(
        join(scratch.path, 'echo.js'),
        [
          'export default () => {',
          '  globalThis.__showroomWorkerTest.factories++;',
          '  return {',
          '    validate: () => ({ options: {}, errors: [] }),',
          '    build: async ({ showcase }) => {',
          "      if (showcase.entry === 'throw.txt') throw new Error('Broke');",
          "      if (showcase.entry === 'wait.txt') await new Promise((done) => (globalThis.__showroomWorkerTest.release = done));",
          "      return { page: 'index.html', files: [{ path: 'index.html', content: showcase.entry }], reads: [showcase.entry], ...(showcase.entry === 'odd.txt' ? { checks: [() => 1] } : {}) };",
          '    },',
          "    close: () => { throw new Error('Not closed'); },",
          '  };',
          '};',
        ].join('\n'),
      );
      const shared: Shared = { factories: 0 };
      (globalThis as Record<string, unknown>).__showroomWorkerTest = shared;
      const messages: BuildWorkerMessage[] = [];
      let listener: ((message: BuildWorkerRequest) => void) | undefined;
      const abortFlag = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
      runBuildWorker(
        { postMessage: (message) => void messages.push(structuredClone(message)), on: (_event, received) => (listener = received) },
        {
          root: scratch.path,
          mode: 'production',
          project: createTestProject(),
          stack: 'custom',
          hostVirtualFiles: [],
          customShowcaseAdapters: { echo: './echo.js' },
          abortFlag,
        },
      );
      return { messages, send: (message: BuildWorkerRequest) => listener!(message), abort: () => Atomics.store(abortFlag, 0, 1), shared };
    }

    /**
     * Gets a job for a showcase of the `echo` showcase adapter
     * @param index Index of the showcase in the run
     * @param entry Its entry point
     * @returns The job
     */
    function _job(index: number, entry: string, adapter = 'echo'): BuildWorkerJob {
      return {
        index,
        request: {
          showcase: {
            id: `README.md#${index + 1}`,
            adapter,
            kind: 'linked',
            entry,
            documentation: 'README.md',
            line: index + 1,
            offset: 0,
            options: {},
            include: [],
            views: ['demo'],
            tabs: [],
          } as never,
          options: {},
          virtualFiles: [],
          scratchFolder: join(scratch!.path, String(index + 1)),
          targets: {},
        },
      };
    }

    it("Builds a group's showcases in order, posting each outcome, then the group's end; loads a custom showcase adapter once", async () => {
      const { messages, send, shared } = await _start();
      send({ type: 'group', adapter: 'echo', jobs: [_job(0, 'a.txt'), _job(2, 'throw.txt'), _job(3, 'odd.txt')] });
      send({ type: 'group', adapter: 'echo', jobs: [_job(1, 'b.txt')] });
      await vi.waitFor(() => expect(messages.filter(({ type }) => type === 'group-done')).toHaveLength(2));
      expect(messages).toEqual([
        { type: 'outcome', index: 0, result: { page: 'index.html', files: [{ path: 'index.html', content: 'a.txt' }], reads: ['a.txt'] } },
        { type: 'outcome', index: 2, error: 'Broke' },
        { type: 'outcome', index: 3, problem: expect.stringMatching(/^it can't be passed back from its build worker: /) },
        { type: 'group-done', closeErrors: [] },
        { type: 'outcome', index: 1, result: { page: 'index.html', files: [{ path: 'index.html', content: 'b.txt' }], reads: ['b.txt'] } },
        { type: 'group-done', closeErrors: [] },
      ]);
      expect(shared.factories).toBe(1);

      // Closing closes the custom showcase adapter
      send({ type: 'close' });
      await vi.waitFor(() => expect(messages.at(-1)).toEqual({ type: 'closed', closeErrors: [{ name: 'echo', message: 'Not closed' }] }));
    });

    it("Stops before its group's next showcase once aborted, ending the group", async () => {
      // Regression: the abort was a message, which a build ending right after it could outrun, building the group's next showcase still
      const { messages, send, abort, shared } = await _start();
      send({ type: 'group', adapter: 'echo', jobs: [_job(0, 'wait.txt'), _job(1, 'b.txt')] });
      await vi.waitFor(() => expect(shared.release).toBeDefined());
      // Released in the same task as the abort, so no message could be handled between them
      abort();
      shared.release!();
      await vi.waitFor(() => expect(messages.at(-1)).toEqual({ type: 'group-done', closeErrors: [] }));
      expect(messages.map((message) => (message.type === 'outcome' ? message.index : message.type))).toEqual([0, 'group-done']);
    });

    it('Fails every showcase of a showcase adapter it has no such one of', async () => {
      const { messages, send } = await _start();
      send({ type: 'group', adapter: 'nothing', jobs: [_job(0, 'a.txt', 'nothing')] });
      await vi.waitFor(() => expect(messages.at(-1)?.type).toBe('group-done'));
      expect(messages[0]).toEqual({ type: 'outcome', index: 0, error: 'Showcase adapter "nothing" is not available' });
    });
  });
});
