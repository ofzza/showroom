/**
 * Entry point of the showroom, loaded by `index.html`: mounts the application with the shown host information, the current issues and the run in
 * progress from the virtual module; in `serve`, it follows the dev server's custom events, updating the URLs of the showcase frames and their tabs,
 * the showcases' checks and issues, the issues and the run in progress, without a reload, and asks for the run state and the issues once its HMR
 * client connects, as a run may have ended between the virtual module's load and the connection. It has side effects, so nothing imports it, and it
 * has no test.
 */

/// <reference types="vite/client" />

import host, { issues, running } from 'virtual:showroom-host';
import type { CheckIssue } from '../cli/check/index.js';
import type { ShownShowcase } from './host/index.js';
import { mount } from './index.js';

const _root = document.getElementById('root');
if (_root) {
  const update = mount(_root, host, issues, running ? { since: Date.now() } : undefined);
  // Only the dev server has hot module replacement; `build` leaves this out
  if (import.meta.hot) {
    import.meta.hot.on('showroom:showcases', (showcases: ShownShowcase[]) => update({ showcases }));
    import.meta.hot.on('showroom:issues', (issues: CheckIssue[]) => update({ issues }));
    import.meta.hot.on('showroom:run', ({ running }: { running: boolean }) => update({ running: running ? { since: Date.now() } : false }));
    // Sent once connected: serve answers with the run state and the issues
    import.meta.hot.send('showroom:ready');
  }
}
