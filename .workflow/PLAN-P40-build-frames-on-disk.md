# _`P40`_ `build`'s showcase frames on disk

implemented 2026-12-25 (option chosen: "Approve and commit (Rec.)"), step 5 measured with the heap spike (option chosen: "Fold into the spike (Rec.)"); approved 2026-12-25 (option chosen: "Approve and commit (Rec.)"), without a zero-context review

Fulfils _`O160`_ (PLAN-P39-temporary-folders-and-serve-memory.md). Found in _`D1212`_'s evidence (PLAN-P39-temporary-folders-and-serve-memory.md).

Background:

- `build` keeps every showcase frame in memory from its build until Vite emits it (`createShowcaseFramesPlugin()`'s `generateBundle`, `this.emitFile()`), as _`D1186`_ (PLAN-P39-temporary-folders-and-serve-memory.md) left it. On blox (436 showcases, 1 build worker, the default heap limit of 4192 MB), one cold `build` peaked at 3157 MB in its main thread, where a cold `serve`, whose frames go to disk, peaked at 2446 MB: about 700 MB of `build`'s peak is its frames.
- Vite empties the output folder (`emptyOutDir`) when its build starts, so nothing can be written there before it.

Decisions:

- _`D1217`_ (`live`; changes _`D1186`_ (PLAN-P39-temporary-folders-and-serve-memory.md); resolves _`O160`_ (PLAN-P39-temporary-folders-and-serve-memory.md); O160 Q1, option chosen: "Disk, copy after Vite (Rec.)"): **`build` keeps the showcase frames on disk too, and copies them into the output folder, never through Vite's bundle**: it gives `buildShowcases()` a frames folder in its run folder (`frames/`, as `serve` does), and the frames reach the output folder as files, never as JavaScript strings or buffers. Expected on blox: `build`'s peak heap close to `serve`'s. Rejected: reading them back and passing them to `this.emitFile()` (Rolldown holds every emitted asset until it writes them, so they would all come back into the heap at once, an unverified gain); a larger heap documented in `README.md` (`NODE_OPTIONS=--max-old-space-size`); deferring it as a known open issue (3157 MB still fits).
  - Evidence, 2026-12-25 (step 5, with the heap spike, `./.temp/spike-heap-floor/FINDINGS.md`, deleted 2026-12-25 once recorded here: a copy of blox at `23d5c72`, `c73390b`, cold, 1 build worker, the default heap limit): `build` took 511 s, its peak heap 3021 MB (3157 MB before), its live heap up to 1985 MB: the frames no longer weigh on it, but the showcase adapters' parsed source files do (taken by _`P41`_ (PLAN.md)).
- _`D1218`_ (`live`; refines _`D1217`_; P40 Q1, option chosen: "Plugin's writeBundle (Rec.)"): **The showcase frames plugin copies them in its `writeBundle` hook**, which Vite runs once it has written the bundle (after `emptyOutDir`) and waits for; a failed copy fails Vite's build as a failed emit does today, reported by `build()`'s existing `catch`, and the marker is still written only after Vite's build. The plugin stays the one place that delivers showcase frames, in `serve` and in `build`. Rejected: copying them in `build()` after `viteBuild()` resolves (frames then delivered outside the plugin). A frame file whose path is one Vite wrote fails the build instead of overwriting it (today `this.emitFile()` would refuse a duplicate name too).
- _`D1219`_ (`live`; refines _`D1217`_; P40 Q2, option chosen: "Copy, a few at a time (Rec.)"): **Each file is copied with `copyFile`, a small fixed number at a time** (`FRAME_COPY_CONCURRENCY`), into `<output folder>/<frame folder>/<path>`, its folders made first; the run folder's copy goes when the run session is disposed of (_`D1204`_ (PLAN-P39-temporary-folders-and-serve-memory.md), unchanged). It works across file systems (the cache folder and the repository on different drives). Rejected: `rename` with a copy fallback on `EXDEV` (a second path, reached only across devices, hard to test).
- _`D1220`_ (`live`; refines _`D1217`_; P40 Q3, option chosen: "Disk only, else error (Rec.)"): **`build` handles only frame files on disk**: `build()` always passes a frames folder, and the plugin fails the build on a frame file in memory, as it does today the other way round. One path to test. Rejected: handling both (a memory path only tests would reach).
- _`D1221`_ (`live`; refines _`D1217`_; P40 Q4, option chosen: "Frames only (Rec.)"): **Only showcase frames change**: linked files and the shared Mermaid bundle are still read and emitted through `this.emitFile()` (the host's own files, read only when emitted, and about 5 MB). Rejected: copying linked files the same way (a gain only on hosts linking very large files).
- _`D1222`_ (`live`; refines _`D1217`_): **Only the frames a view loads are copied**, as only those are emitted today (`loadsShowcaseFrame()`); the others are written to the run folder by `buildShowcases()` and go with it.

Steps:

1. `build()` (`src/cli/build/`): a frames folder from its run session (`session.getOwnFolder('frames')`) passed to `buildShowcases()` (_`D1217`_, _`D1222`_).
2. `createShowcaseFramesPlugin()` (`src/vite/`): `generateBundle`'s emitting replaced by `writeBundle`'s copying, with `FRAME_COPY_CONCURRENCY` copies at a time, a frame file in memory or a path Vite wrote failing the build (_`D1218`_–_`D1220`_); its JSDoc, and `BuildShowcasesOptions`' `framesFolder` and `ShowcaseFrame`'s documentation (no longer `serve`'s alone).
3. Tests: the plugin's `writeBundle` with a fake context on frames written into a scratch folder (every file copied to its path, nested folders, a frame file in memory and a clashing path failing, a missing source file failing) in `src/vite/`; in `e2e`, `build()`'s existing output checks unchanged (`showcase-frames`, `showcase-ts`, `showcase-angular` with build workers equal to a serial build, file by file), and its run folder holding `frames/` until disposed of.
4. Docs: `AGENTS.md` (the gotcha on `serve` keeping frames on disk: `build` too, copying them in `writeBundle`; the `src/vite/` Layout line; Testing's `build()` paragraph if it names the emitting); `CONTRIBUTE.md`'s architecture where it says `build` emits frames from memory; `CHANGELOG.md` (Unreleased › Changed: `build` uses less memory on large hosts).
5. Measured on blox (`./.temp/bench-p39/`'s setup): one cold `build` with 1 build worker, its main thread's peak heap, expected close to `serve`'s 2446 MB; the output folder compared with one built before _`P40`_, file by file.

Open points:

- None.

Implementation notes (2026-12-25): the `e2e` tests can't watch `frames/` during a build, so its use is covered by the plugin failing on a frame file in memory (every `e2e` build copies from disk). Also in its commit: the `cache clear` test group's own OS temp folder (`src/cli/index.test.ts`, after a stop and report), and `src/cli/serve/index.ts`'s unused `RunSession` import from _`P39`_ removed (option chosen: "Remove it in this commit (Rec.)").
