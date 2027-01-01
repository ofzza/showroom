# _`P47`_ Waiting out bursts of changes in `serve`

approved 2027-01-01 (option chosen: "Approve, then implement (Rec.)"); implemented 2027-01-01 (option chosen: "Approve and commit (Rec.)"); the wait never drops below `delay` (`Math.max`), for a `delay` above `MAX_WATCH_DELAY`; waits under a second are written in milliseconds (`200 ms`)

Keeps `serve` from restarting its run over and over while something writes to the host repository for a while, such as an `npm install` whose `prepare` rebuilds the host's packages. Reported by the user 2027-01-01: `serve` on blox during an `npm install` spiked CPU and disk writes until the system had to be restarted. Not a specification change: `serve` still rebuilds after every change, only later. One segment.

### Evidence

- Checked 2027-01-01: the host watcher waits `DEFAULT_WATCH_DELAY` (100 ms) after the last change before a run (`createHostWatcher()`, `notify()`), and a change during a run aborts it, which stops at known points only, each build worker's build in progress running to its end (_`D1003`_, _`D1010`_ (PLAN-P31-serve-runs.md)). `serve` passes every change under the root to `notify()`, without its path (`server.watcher.on('all', …)`).
- Checked 2027-01-01: blox's root `prepare` is `npm run build`, so `npm install` rebuilds its six packages one after another (`tsc`, `ng-packagr`), rewriting `packages/*/dist/`, which `serve` watches as its showcases read it (AGENTS.md › "`serve` watches ignored files that showcases read"). A lockfile is in every build cache key (`LOCKFILES`), so a changed `package-lock.json` makes every showcase of the next runs miss the cache: on blox, a full run is about 4.5 min at about 5 cores and 6 to 7 GB (the measurement of 2027-01-01).

### Decisions

- _`D1330`_ (`live`; Q1, option chosen: "Backoff only"): **The wait grows while changes keep aborting runs**: each change that aborts a run doubles the wait before the next one, from `delay` (100 ms) up to `MAX_WATCH_DELAY`; a run that ends without being aborted sets it back to `delay`. A lone edit is rebuilt as quickly as today.
- _`D1331`_ (superseded by _`D1335`_): **A change of the host's dependencies waits the longest at once**: a change to a lockfile (`LOCKFILES`) or a `package.json`, anywhere under the root, sets the wait to `MAX_WATCH_DELAY` until a run ends without being aborted, as an install writes for a while after it. `notify()` gets the changed path (POSIX-style, relative to the root). `node_modules` is never seen (Vite's watcher ignores it).
- _`D1332`_ (`live`, refined by _`D1336`_): **`MAX_WATCH_DELAY`** is to be chosen (Q2).
- _`D1333`_ (`live`, changed by _`D1335`_; Q4, option chosen: "Say the wait (Rec.)"): **The terminal says how long it waits** once the wait is longer than `delay`: `Changed again: restarting once changes stop for <n> s…`, and `Dependencies changed: updating once changes stop for <n> s…` for _`D1331`_.
- _`D1334`_ (`live`; Q3, option chosen: "No setting (Rec.)"): **No setting**: no command line flag or `showroom.json` key for the waits.
- _`D1335`_ (`live`; supersedes _`D1331`_, changes _`D1333`_; Q1, option chosen: "Backoff only"): **Only aborted runs make the wait grow**: no path is special, `notify()` keeps no path, and the terminal has no line for dependencies. The first changes of an install may still start a run or two before the wait grows. Rejected: a lockfile or `package.json` change waiting the longest at once; a fixed longer wait after every change (every lone edit waiting too).
- _`D1336`_ (`live`; refines _`D1332`_; Q2, option chosen: "5 s"): **`MAX_WATCH_DELAY` is 5 s**, chosen without measuring the pauses between writes of blox's install-time build (no spike): a longer pause (e.g. `ng-packagr` compiling before it writes) still starts a run, which the next write aborts, at the longest wait.

### Steps

1. `src/cli/serve/`: the growing wait in `createHostWatcher()` (`MAX_WATCH_DELAY`, _`D1330`_, _`D1336`_), the terminal's line (_`D1333`_, _`D1335`_); unit tests with fake timers: a lone change after `delay`, the wait doubling with each aborting change up to the cap, set back after a run that ends, changes during a wait not growing it, and the lines.
2. Documentation: `README.md` (`showroom serve`: runs wait for changes to stop, longer during an install), `AGENTS.md` (the gotcha on a `serve` run's abort points; Testing's `serve` paragraph), `CHANGELOG.md`'s `## Unreleased`.

### Open points
