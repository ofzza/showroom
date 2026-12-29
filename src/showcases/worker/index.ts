/**
 * Build workers: the worker thread side of buildShowcases() with more than one build worker. A build worker takes whole groups of showcases from
 * the main thread, one at a time, builds each showcase of a group with a showcase adapter of its own (a built-in one created for the group and closed
 * at its end, so its parsed source files are released; a custom one loaded once per build worker), and posts each build result back, copied so it
 * can be cloned; the main thread does everything that follows a build. Node code, internal, never re-exported; its entry point is `main.ts`.
 */

import type { ShowcaseAdapter, ShowcaseBuildRequest, ShowcaseProject } from '../../adapters/showcase/index.js';
import { createShowcaseAdapter, loadCustomShowcaseAdapters } from '../../adapters/showcase/registry/index.js';
import type { VirtualFile } from '../../host/index.js';

// #region Messages

/**
 * Represents what a build worker is started with (its `workerData`): what every build request of the run shares
 */
export interface BuildWorkerData {
  /**
   * Absolute path of the host repository's root
   */
  root: string;
  /**
   * Mode to build in
   */
  mode: 'development' | 'production';
  /**
   * The project, as every build request carries it
   */
  project: ShowcaseProject;
  /**
   * Name of the host repository's stack, as every build request carries it
   */
  stack: string;
  /**
   * Every virtual file of the host repository, as every build request carries it
   */
  hostVirtualFiles: VirtualFile[];
  /**
   * The custom showcase adapter modules `showroom.json` lists, by name, each loaded the first time a group of its showcases comes
   */
  customShowcaseAdapters: Record<string, string>;
  /**
   * The run's abort flag, shared with the main thread (one `Int32Array` element over a `SharedArrayBuffer`, 1 once aborted): read before each
   * showcase's build, never through a message, which the build worker might only receive after a build that ends right after the abort has gone on
   * to its group's next showcase
   */
  abortFlag: Int32Array;
}

/**
 * Represents a showcase of a group sent to a build worker: its index in the whole run, and its build request, without what the worker's data holds
 */
export interface BuildWorkerJob {
  /**
   * Index of the showcase in the whole run
   */
  index: number;
  /**
   * Its build request, without the fields every request of the run shares
   */
  request: Omit<ShowcaseBuildRequest, 'root' | 'mode' | 'project' | 'stack' | 'hostVirtualFiles'>;
}

/**
 * Represents a message the main thread sends a build worker: a group to build (the showcases of one showcase adapter), or the end of the run (the
 * build worker closes its showcase adapters); the run's abort is its data's `abortFlag`, never a message
 */
export type BuildWorkerRequest = { type: 'group'; adapter: string; jobs: BuildWorkerJob[] } | { type: 'close' };

/**
 * Represents what a build worker posts back for one showcase: its showcase adapter's build result (copied, see copyBuildResult()), the message of the
 * error it threw, or why its result couldn't be passed back
 */
export type BuildWorkerOutcome = { result: unknown } | { error: string } | { problem: string };

/**
 * Represents a message a build worker posts to the main thread: a showcase's outcome; the end of a group (every showcase built, or the rest left out
 * once the run was aborted), with the errors of closing its showcase adapter; or, once closed, the errors of closing its custom showcase adapters
 */
export type BuildWorkerMessage =
  | ({ type: 'outcome'; index: number } & BuildWorkerOutcome)
  | { type: 'group-done'; closeErrors: BuildWorkerCloseError[] }
  | { type: 'closed'; closeErrors: BuildWorkerCloseError[] };

/**
 * Represents a showcase adapter that failed to close in a build worker
 */
export interface BuildWorkerCloseError {
  /**
   * Name of the showcase adapter
   */
  name: string;
  /**
   * The error's message
   */
  message: string;
}

/**
 * Represents the port a build worker talks to the main thread through: `worker_threads`' `parentPort`, or a fake one in the tests
 */
export interface BuildWorkerPort {
  /**
   * Posts a message to the main thread; throws when it can't be cloned
   */
  postMessage(message: BuildWorkerMessage): void;
  /**
   * Listens to the main thread's messages
   */
  on(event: 'message', listener: (message: BuildWorkerRequest) => void): unknown;
}

// #endregion

// #region Build results

/**
 * Copies a showcase adapter's build result as the main thread's checkBuildResult() reads it, so it can be posted: an object's `page`, `files` (each
 * file's `path`, and its content, bytes copied into a `Uint8Array` of their exact size, as a `Buffer` would otherwise clone its whole pool),
 * `recording`, `reads`, `outsideReads`, `checks` and `issues`; anything else as it is, for checkBuildResult() to refuse
 * @param result The build result, as the showcase adapter returned it
 * @returns The copy
 */
export function copyBuildResult(result: unknown): unknown {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return result;
  const record = result as Record<string, unknown>;
  const copy: Record<string, unknown> = {};
  for (const key of ['page', 'recording', 'reads', 'checks', 'issues', 'outsideReads']) {
    if (record[key] !== undefined) copy[key] = record[key];
  }
  if (record.files !== undefined) {
    copy.files = Array.isArray(record.files)
      ? record.files.map((file: unknown) => {
          if (typeof file !== 'object' || file === null) return file;
          const { path, content } = file as Record<string, unknown>;
          return { path, content: content instanceof Uint8Array ? new Uint8Array(content) : content };
        })
      : record.files;
  }
  return copy;
}

// #endregion

// #region Groups

/**
 * Represents the options of buildGroup()
 */
export interface BuildGroupOptions<TJob extends { index: number }> {
  /**
   * Name of the group's showcase adapter
   */
  name: string;
  /**
   * The showcase adapter, or why it isn't available (each showcase then fails with it)
   */
  adapter: ShowcaseAdapter | string;
  /**
   * True to close the showcase adapter at the group's end: a built-in one, created for the group, so its parsed source files go with it (D1169,
   * D1223); a custom one lives for the run
   */
  close: boolean;
  /**
   * The group's showcases, in order
   */
  jobs: readonly TJob[];
  /**
   * Checks if the run is aborted, before each showcase's build
   */
  isAborted: () => boolean;
  /**
   * Builds one showcase with the showcase adapter
   */
  build: (adapter: ShowcaseAdapter, job: TJob) => Promise<unknown>;
  /**
   * Hands a showcase's outcome on
   */
  post: (index: number, outcome: { result: unknown } | { error: string }) => void;
}

/**
 * Builds a group's showcases with one showcase adapter, one after another, stopping before the next once the run is aborted, and closes a built-in
 * showcase adapter at the end, whatever happened: a build worker's way, and the main thread's with one build worker (D1224)
 * @param options The group, its showcase adapter, and how to build and hand on
 * @returns The error of closing the showcase adapter, if any
 */
export async function buildGroup<TJob extends { index: number }>({
  name,
  adapter,
  close,
  jobs,
  isAborted,
  build,
  post,
}: BuildGroupOptions<TJob>): Promise<BuildWorkerCloseError[]> {
  const closeErrors: BuildWorkerCloseError[] = [];
  try {
    for (const job of jobs) {
      if (isAborted()) break;
      if (typeof adapter === 'string') {
        post(job.index, { error: adapter });
        continue;
      }
      try {
        post(job.index, { result: await build(adapter, job) });
      } catch (err) {
        post(job.index, { error: (err as Error)?.message ?? String(err) });
      }
    }
  } finally {
    if (close && typeof adapter !== 'string') {
      try {
        await adapter.close?.();
      } catch (err) {
        closeErrors.push({ name, message: (err as Error)?.message ?? String(err) });
      }
    }
  }
  return closeErrors;
}

// #endregion

// #region Build worker

/**
 * Runs a build worker: builds each group the main thread sends, one showcase at a time, posting each outcome, then the group's end; stops before the
 * next showcase once the run is aborted; closes its custom showcase adapters when told to, posting their errors
 * @param port The port to the main thread
 * @param data What every build request of the run shares
 */
export function runBuildWorker(port: BuildWorkerPort, data: BuildWorkerData): void {
  const custom = new Map<string, Promise<ShowcaseAdapter | string>>();
  // Groups come one at a time, and the main thread waits for each one's end, so builds never overlap
  let work = Promise.resolve();

  /**
   * Gets a custom showcase adapter, loading it the first time
   * @param name Its name
   * @returns The showcase adapter, or why it didn't load
   */
  const getCustom = (name: string): Promise<ShowcaseAdapter | string> => {
    let adapter = custom.get(name);
    if (!adapter) {
      adapter = loadCustomShowcaseAdapters(data.root, { [name]: data.customShowcaseAdapters[name] }).then(
        (loaded) => loaded.adapters.get(name) ?? loaded.errors.join('; '),
      );
      custom.set(name, adapter);
    }
    return adapter;
  };

  /**
   * Posts a showcase's outcome; one that can't be cloned is posted as the problem it is
   * @param index Index of the showcase in the run
   * @param outcome Its outcome
   */
  const post = (index: number, outcome: BuildWorkerOutcome): void => {
    try {
      port.postMessage({ type: 'outcome', index, ...outcome });
    } catch (err) {
      port.postMessage({ type: 'outcome', index, problem: `it can't be passed back from its build worker: ${(err as Error).message}` });
    }
  };

  /**
   * Builds a group's showcases with one showcase adapter, closing a built-in one at the end
   * @param name Name of the showcase adapter
   * @param jobs The showcases
   */
  const build = async (name: string, jobs: BuildWorkerJob[]): Promise<void> => {
    const isCustom = name in data.customShowcaseAdapters;
    const closeErrors = await buildGroup({
      name,
      adapter: isCustom ? await getCustom(name) : (createShowcaseAdapter(name) ?? `Showcase adapter "${name}" is not available`),
      close: !isCustom,
      jobs,
      isAborted: () => Atomics.load(data.abortFlag, 0) === 1,
      build: async (adapter, { request }) => {
        const { root, mode, project, stack, hostVirtualFiles } = data;
        return copyBuildResult(await adapter.build({ ...request, root, mode, project, stack, hostVirtualFiles: [...hostVirtualFiles] }));
      },
      post,
    });
    port.postMessage({ type: 'group-done', closeErrors });
  };

  /**
   * Closes the custom showcase adapters loaded
   */
  const close = async (): Promise<void> => {
    const closeErrors: BuildWorkerCloseError[] = [];
    for (const [name, loading] of custom) {
      const adapter = await loading;
      if (typeof adapter === 'string') continue;
      try {
        await adapter.close?.();
      } catch (err) {
        closeErrors.push({ name, message: (err as Error)?.message ?? String(err) });
      }
    }
    port.postMessage({ type: 'closed', closeErrors });
  };

  port.on('message', (message) => {
    if (message.type === 'group') work = work.then(() => build(message.adapter, message.jobs));
    else work = work.then(close);
  });
}

// #endregion
