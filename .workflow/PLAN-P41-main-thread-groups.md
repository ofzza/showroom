# _`P41`_ The main thread's builds by group

approved 2026-12-25 (option chosen: "Approve and commit (Rec.)"), with _`S22`_'s re-approval, without a zero-context review

Fulfils the heap spike after _`P40`_ (2026-12-25, `./.temp/spike-heap-floor/FINDINGS.md`), option 1 (the user: "1: Release per group on main (Rec.)").

Background:

- With 1 build worker, every showcase is built on the main thread in document order, with one object per built-in showcase adapter for the whole run, so the `ts`, `react` and `angular` showcase adapters' parsed source files (_`D284`_ (PLAN-P7.1-ts.md), _`D1151`_ (PLAN-P38-build-performance.md)) pile up until `close()` at the run's end. Build workers create a built-in showcase adapter per group and close it at its end, so a group's files go (_`D1169`_ (PLAN-P38-build-performance.md)).
- Evidence, the spike of 2026-12-25 (a copy of blox at `23d5c72`, 436 showcases, `c73390b`, cold, 1 build worker): `serve`'s live heap climbed to 2128 MB (117 MB once serving), `build`'s to 1985 MB (its peak heap 3021 MB); under 1.5 GB and 1 GB, `serve` ran out of heap in the run's last third. At its limit, 1.2 GB of the 1.6 GB heap was TypeScript's parsed source files: 6638 `SourceFile`s of 2038 distinct files.

Decisions:

- _`D1223`_ (`live`; changes _`D1141`_ (SPEC-S22-build-performance.md): "with `1`, every showcase is built on the main thread, one after another, as before", _`D1151`_ and _`D1169`_ (PLAN-P38-build-performance.md): the main thread's run-long sharing; P41 Q1, option chosen: "As build workers would (Rec.)"): **With 1 build worker, the main thread builds the showcases a build worker would take group by group** (`getBuildGroups()`, largest first, as the build workers' queue), each built-in showcase adapter created for its group and closed at its end, so a group's parsed source files go with it; a custom showcase adapter keeps its one object for the run, as in each build worker. The showcases whose showcase adapter declares `hostCopy` or `recorded` are built on the main thread as today (_`D1165`_ (SPEC-S22-build-performance.md)), after the groups, in document order. What follows a build is still finished in the showcases' order, so a run's outcome is unchanged. Rejected: grouping only the `ts`, `react` and `angular` showcase adapters (a schedule split three ways); always building in a build worker (changes _`D1141`_ further, and every test building on the main thread with something injected).
- _`D1224`_ (`live`; refines _`D1223`_; P41 Q2, option chosen: "One scheduler for both (Rec.)"): **`workers: 1` goes through the build workers' path**: the build cache's lookups first, the outcomes delivered and finished in the showcases' order (`deliver()`, `finishing`), and the groups run in-process on the main thread by a group runner mirroring `runBuildWorker()` (a built-in showcase adapter per group, closed at its end, its close error once), posting nothing and copying nothing (`copyBuildResult()` is only for a structured clone). The serial loop goes. An aborted run stops before each build, as now (_`D1009`_ (PLAN-P31-serve-runs.md), _`D1172`_ (PLAN-P38-build-performance.md)). Rejected: keeping the serial loop, walking the showcases in group order (the in-order finishing done twice).
- _`D1225`_ (`live`; refines _`D1223`_; P41 Q3, option chosen: "Live peak + 1.5 GB run (Rec.)"): **Proof on the spike's copy of blox**: a cold `serve` with 1 build worker under the default heap limit, its live heap's highest (expected about the largest group's files, against 2128 MB); one under 1.5 GB, which must get through; and one `build`, its output compared file by file with `c73390b`'s (`./.temp/spike-heap-floor/baseline-c73390b/`).

Steps:

1. `buildShowcases()` (`src/showcases/`): the serial loop replaced by the build workers' path with `workers: 1` (_`D1224`_); a main-thread group runner sharing `runBuildWorker()`'s per-group lifetime of a built-in showcase adapter (`src/showcases/worker/`'s logic, factored so both use it), custom showcase adapters' one object for the run; the host copy's and recorded showcases after the groups (_`D1223`_); aborts before each build.
2. Tests (`src/showcases/`, `src/showcases/worker/`): with 1 build worker, a built-in showcase adapter's object per group, closed at the group's end, before the next group's first build (a scratch custom showcase adapter can't show it, so through the group runner with a fake adapter factory); the groups' order; a custom showcase adapter's one object for the run; the host copy's and recorded showcases after the groups; the outcome in the showcases' order, equal to the build workers' (`integration`: `showcase-frames`, `showcase-ts`, `showcase-angular`, the serial run and `workers: 2` compared, as today); an abort before the next build; a close error once. Existing tests asserting the serial order updated, each listed at the checkpoint.
3. Docs: `AGENTS.md` (the build workers gotcha: `workers: 1` builds by group on the main thread; Testing's build workers paragraph), `CONTRIBUTE.md`'s architecture (the serial build), `README.md` › Build workers (what `1` means), `CHANGELOG.md` (Unreleased › Changed: less memory with 1 build worker on large hosts).
4. Measured on the spike's blox copy (_`D1225`_).

Open points:

- None yet.
