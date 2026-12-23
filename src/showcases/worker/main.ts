/**
 * Build worker entry point: the module buildShowcases() starts each build worker with, always compiled (`dist/showcases/worker/main.js`), running
 * the build worker with its `workerData`. Never imported, so it has no test.
 */

import { parentPort, workerData } from 'node:worker_threads';
import { runBuildWorker, type BuildWorkerData, type BuildWorkerPort } from './index.js';

if (parentPort) runBuildWorker(parentPort as unknown as BuildWorkerPort, workerData as BuildWorkerData);
