# _`P46`_ Reused showcase frames in `serve`

approved 2027-01-01 (option chosen: "Approve, then implement (Rec.)"); implemented 2027-01-01 (option chosen: "Approve and commit (Rec.)"); `getUnusedFramesFolders()` kept, used by `removeUnusedFrameFiles()`, instead of replaced (step 2)

Picks up _`L26`_ (PLAN.md): a `serve` run writes every showcase frame anew (_`D1203`_ (PLAN-P39-temporary-folders-and-serve-memory.md)), even when it is unchanged. Keeps a served frame's files for a frame built again with the same content, and removes the frame files no served frame refers to after each run. One segment. Not a specification change: `serve` serves the same frames at the same URLs.

### Evidence

- Measured 2027-01-01 on a copy of blox (642 showcases; `./.workflow/.temp/bench-blox/REPORT.md`): a cold `serve` wrote 10.1 GB, 3.4 GB of it showcase frames (5.2 MB a showcase in development mode, two thirds of it source maps); one update after a one-line change wrote 3.36 GB in its 16.3 s, though every showcase came from the build cache.
- Checked 2027-01-01: `serve` keeps a run's frames folder while any served frame's file is in it (`getUnusedFramesFolders()`, _`D1187`_ (PLAN-P39-temporary-folders-and-serve-memory.md)), and runs are one at a time, the served frames swapped whole (_`D1187`_), so the frames served when a run starts stay on disk until after it settles. A frame's `hash` is the first 8 hexadecimal digits of the SHA-256 of its files, sorted by path, each path and content preceded by its length (`getShowcaseFrameHash()`), taken after the frame script is inserted.

- Measured 2027-01-01 on the blox copy, with _`P46`_ and the build cache stored as UTF-8 (`./.workflow/.temp/p46/`): a cold `serve` wrote 6.85 GB (10.1 GB before: 3.4 GB of cache, 3.4 GB of frames); each of two updates after a one-line change wrote nothing, in 8.1 s and 7.9 s (16.3 s before, 12.7 s with the UTF-8 cache alone); the frames folders stayed at 3369 MB after each.

### Decisions

- _`D1326`_ (`live`; Q1, option chosen: "Reuse served (Rec.)"; picks up _`L26`_ (PLAN.md); changes _`D1203`_ (PLAN-P39-temporary-folders-and-serve-memory.md)): **A frame built with a served frame's content keeps that frame's files**: `buildShowcases()` gets the frames `serve` serves (an internal option, `servedFrames`), and, given `framesFolder`, a built frame whose folder and digest (_`D1327`_) equal a served frame's, every file of which is on disk, takes that frame's files (their paths into an earlier run's frames folder) instead of writing its own. Rejected: content-addressed folders (`frames/<frame folder>/<digest>/`, _`L26`_'s idea: a new store layout and clean-up rules for the same saving). Builds, cache lookups and the frame script's insertion are unchanged; only the writes are skipped. Without `servedFrames` (the first run, `build`, the library), every frame is written, as today.
- _`D1327`_ (`live`): **Frames are matched by their full digest**: the SHA-256 `getShowcaseFrameHash()` computes, kept whole on the frame (`ShowcaseFrame.digest`, internal, as `ShowcaseFrame` is never re-exported); `hash`, its URL's `?hash=`, stays its first 8 digits, unchanged.
- _`D1328`_ (`live`; Q2, option chosen: "Per file (Rec.)"; changes _`D1187`_ (PLAN-P39-temporary-folders-and-serve-memory.md)): **After each run, `serve` removes every frame file no served frame refers to**: it walks its frames folders (`frames/run-*/`), removes each file that isn't a served frame's, and a frames folder none of whose files are served whole, as today. Walking the folders also removes what an aborted or failed run wrote. Rejected: whole run folders only (an old run's stale frames stay while one of its frames is reused, up to a full set per run), whole frame folders (a frame folder can hold another's).
- _`D1329`_ (`live`; Q3, option chosen: "No check (Rec.)"): **A reused file isn't checked on disk**: the frames folders are `serve`'s own, in its run folder; a file removed from outside gives a 404, as today.

### Steps

1. `src/showcases/`: the full digest (`getShowcaseFrameDigest()`, `getShowcaseFrameHash()` its first 8 digits) and `ShowcaseFrame.digest` (_`D1327`_); `servedFrames` and the reuse when a frame is delivered (_`D1326`_), in a pure helper (`getReusableFrameFiles()`); unit tests of the helper (the same folder and digest, another digest, another folder, a file in memory); an `integration` test on `showcase-ts` in development mode: a second run given the first's frames writes no file into its own frames folder, with the same URLs and files, and a changed showcase's frame written anew.
2. `src/cli/serve/`: the served frames passed to each run after the first (_`D1326`_); the clean-up walking the frames folders (_`D1328`_, replacing `getUnusedFramesFolders()` with `getUnusedFrameFiles()`), unit-tested on scratch folders (files served in an older run's folder kept, the rest removed, a folder with none served removed whole, an aborted run's files removed); the `serve` tier unchanged.
3. Documentation: `AGENTS.md` (the gotcha on `serve` and `build` keeping the showcase frames on disk; Testing's showcase builds and `serve` paragraphs), `CHANGELOG.md`'s `## Unreleased`, and _`L26`_'s status.

### Open points
