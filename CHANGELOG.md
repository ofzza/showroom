# Changelog

All notable changes to `@ofzza/showroom`, by version as published to npm. This project is before its 1.0 release, so any version may change what it does; the showcase adapter interface (`ShowcaseAdapter` and its types) is experimental, and may change in any release until it is declared stable.

## Unreleased

## 0.1.0-beta.9 (2027-01-01)

### Changed

- The build cache takes about half the disk space, and half the writes: its entries store texts as UTF-8, where most showcases' bundles and source maps were stored as UTF-16 (on a host of 642 showcases, a development cache of 6.7 GB is now about 3.3 GB). Entries written by earlier versions are no longer used, and are pruned.
- `serve` writes only the showcase frames that changed: a showcase built again with the same content keeps its frame's files from an earlier run, where every run used to write every frame anew (on a host of 642 showcases, 3.4 GB after a one-line change). Its URL is unchanged.
- `serve` waits longer for changes to stop while they keep restarting its run: each restart doubles the wait, from 100 ms up to 5 s, and a run that ends sets it back. Something writing to the host repository for a while, such as an `npm install` rebuilding the host's packages, no longer keeps starting runs, which loaded the machine until the install ended. The terminal says how long it waits (`Changed again: restarting once changes stop for 1.6 s…`).

## 0.1.0-beta.8 (2026-12-30)

### Added

- **The narrow layout's breakpoint**: `styling`'s new `contentMinWidth` (a number followed by `px`, `em` or `rem`) is the page's minimum width beside the navigation; the showroom switches to its narrow layout below the navigation's width plus it plus the page's padding (`48px`), instead of `768px`. The breakpoint stays `768px` without it, or with a `navigationWidth` a media query can't take, of which `check` warns, as of a `contentMinWidth` larger than `contentMaxWidth` in the same unit (see README.md › The narrow layout). `StylingConfiguration` has `contentMinWidth`.

## 0.1.0-beta.7 (2026-12-29)

### Fixed

- The navigation keeps its width (`styling.navigationWidth`, `320px` by default) beside wide content, such as a long code line, which used to squash it; the content gives up the room instead.
- With build workers, a run aborted by a change (`serve`) no longer sometimes goes on to build one more showcase of a group whose build was ending just then.

## 0.1.0-beta.6 (2026-12-29)

### Added

- **Embedded pages**: a Markdown documentation file shows another documentation file in its page with a link titled `embed`, alone in its paragraph (`[Part B](./b.md "embed")`), replaced by that file's content; on GitHub and npm it stays a link. The embedded page's heading ids are prefixed with its path (`#embed-b-md-install`), its links to its own headings stay on the page, its showcases, links and images are its own, and it keeps its own page; an `embed` link in an embedded page stays a link. A file a page in the navigation embeds counts as listed, and the navigation's anchors may name its prefixed ids. `check` reports misplaced or broken `embed` links. `DocumentationFile.embeds` and the type `DocumentationEmbed` are exported (see README.md › Embedded pages).

## 0.1.0-beta.5 (2026-12-28)

### Added

- **Styling**: `showroom.json`'s new `styling` section sets the showroom's look: `navigationWidth` (the navigation's width, `320px` by default) and `contentMaxWidth` (the page's maximum width, `960px` by default, or `none`), any CSS length; `accentColor`, the brand colour, a hex colour from which a 16-shade palette is generated, or the 16 shades themselves; `logo`, an image before the project's name in the header (one, or one per theme); `favicon` (else the logo); and `defaultTheme` (`light`, `dark` or `system`), the theme a reader starts with until they toggle it. The logo's and favicon's images are linked files, checked by `check`. A width the browser rejects falls back to its default with a console warning (see README.md › `styling`). `StylingConfiguration` is exported, and `HostInformation` carries `styling`.

## 0.1.0-beta.4 (2026-12-27)

### Added

- **Targets**: a showcase's JavaScript and CSS are built for the browsers its host repository states, in the nearest `browserslist` config from its documentation file's folder upward (`package.json`'s `browserslist` field, `.browserslistrc` or `browserslist`, its `production` section), or in `showroom.json`'s new `targets` (`{ "js": "<query>", "css": ["<query>", …] }`, `browserslist` queries), the more specific source winning for each key, `showroom.json` over a config in the root. `serve`, `build` and `check --showcases` lower alike for them; without them, JavaScript is still built for Vite's default target and CSS isn't lowered. `ts`, `react` and `angular` showcases are built for them (an `angular` showcase's component styles aside), and custom showcase adapters get them on their build request (`ShowcaseBuildRequest.targets`, experimental). `extends` and `browserslist config` queries are refused. `browserslist` is a new dependency (see README.md › Targets).

### Fixed

- **`light-dark()` in a `ts`, `react` or `angular` showcase's CSS works in `showroom build`'s output**, as in `serve`: production builds no longer lower showcases' CSS for older browsers, only minify it. Lowered, `light-dark()` depended on a `color-scheme` in the same CSS, never on the one the showroom sets for its theme, so its colours were left out (e.g. Angular Material's `mat.theme()` backgrounds transparent).

## 0.1.0-beta.3 (2026-12-25)

### Added

- **A navigation group's own page**: a group in `showroom.json`'s `navigation` can name a `page` (a documentation file, a folder for its `README`, or `/`), which its caption opens; clicking the caption opens the page and expands the group, while the chevron before it expands and collapses it. Its `title` is optional then, and no pattern lists the page again among its items (see README.md › Navigation). `NavigationItem`'s groups carry it as `page`.
- **Icons in the navigation**: each page's item shows a page icon before its text, and each URL's an "open in a new tab" icon, so pages, links to other sites and categories (a group without a page of its own) tell apart at a glance.
- **Folder addresses**: a folder's address (e.g. `#/docs/api` or `#/docs/api/`) opens its `README`, and so does a navigation `path` naming a folder.
- **Build workers**: `--workers <n>` on `serve`, `build` and `check --showcases`, or `showroom.json`'s `workers`, builds the showcases in up to `n` worker threads at once, by groups sharing a tsconfig, for large host repositories; each holds memory of its own, so it is opt-in (`1` by default). What each showcase builds to is unchanged; a custom showcase adapter is also created in each build worker building its showcases (see README.md › Build workers). `CheckOptions` takes `workers` too.
- **The build cache**: `serve`, `build` and `check --showcases` keep each showcase's build in the user's cache folder, and reuse it while nothing the build depends on changed (its files read, its marker and code, the lockfiles, the installed TypeScript, React and Angular, `showroom` itself), so a second `build` with nothing changed takes seconds, and `serve` rebuilds only the showcases a change reaches. Only the built-in `ts`, `react`, `angular`, `html` and `jsonschema` showcase adapters' showcases are cached, under trust, never a build with an error. `--no-cache`, or `showroom.json`'s `cache: false`, turns it off; `showroom cache clear [--root <dir> | --all]` empties it (see README.md › The build cache). A deleted host repository's build cache is removed by the next `serve`, `build` or `check --showcases` on any repository. `CheckOptions` takes `cache` (off by default), and `ShowcaseBuildResult` an optional `outsideReads`, the files a build read outside the host repository's root.
- **`SHOWROOM_CACHE_DIR`** sets the folder `showroom` keeps its build cache and run folders in, instead of the user's cache folder (e.g. to cache it in CI); one inside the host repository is an error of `check` (see README.md › Where showroom keeps its files).

### Changed

- **Temporary files live in the user's cache folder, not in the OS temp folder**: `serve`'s and `build`'s Vite cache, `serve`'s showcase frames and the showcases' scratch folders are now in a run folder of `showroom`'s cache folder, as recorded showcases' host copy already was, so they no longer fill a temporary folder held in memory (a `tmpfs`), and a killed or crashed process's run folder is removed by the next `serve`, `build` or `check --showcases` (see README.md › Where showroom keeps its files). `check()` with `showcases` writes there too. `showroom cache clear` also removes them, and with `--all` the temporary folders earlier versions left in the OS temp folder.
- **`showroom serve` holds its showcase frames on disk**: every file of each showcase frame, not only its source maps, is written to its run folder and served from there, so a large host's showcase frames no longer fill `serve`'s memory (on a host of 436 showcases, about 1.3 GB), nor do two sets of them while it builds again after a change.
- **Less memory with 1 build worker**: the main thread builds the showcases group by group, as build workers do, releasing the files TypeScript parsed for a group before the next, so a large host's `serve` and `build` no longer hold every group's parsed files until the end of a run; what each showcase builds to, and the issues, are unchanged.
- **`showroom build` holds its showcase frames on disk too**: they are written to its run folder and copied into the output folder once Vite has written the showroom, rather than kept in memory until then, so building a large host needs less memory.
- **Faster `angular` builds**: an `angular` showcase's compile emits only the files the showcase reaches, rather than every file of its tsconfig's program, and a run's compiles parse each file once per compiler options; what a showcase builds to is unchanged. A host TypeScript file that only Vite reaches (e.g. through a dynamic import with a variable), which Angular's compiler never compiles, now fails the showcase's build at that file, rather than failing at run time.
- **`showroom serve`'s page loads less data**: the module holding the host information is served without an inline source map, which made it about 5 times as large (on a host of 436 showcases, 3.3 MB instead of 18.4 MB).

### Fixed

- **Ctrl-C during `showroom build` no longer leaves Vite's cache folder behind**, and a `serve` or `build` stopped soon after it starts no longer leaves the folder Vite's dependency optimizer writes after it is closed: it goes with its run folder at the next start.

## 0.1.0-beta.2 (2026-12-18)

### Added

- **Resizing a showcase frame by hand**: a showcase frame in a `demo` view has a resize grip under it, dragged (with a mouse, a pen or a finger) or moved with the arrow keys to give it a manual height, which it keeps, its content scrolling, until resized again or fitted to its content; with the `overlay` key, its overlays are drawn over the page from its manual height (see README.md › Resizing a showcase frame).
- **Fitting a showcase frame to its content**: a double-click on the resize grip, Enter on it, or the header bar's "Fit to content" button (shown while the showcase frame has a manual height) measures it afresh and follows its content's height again, also for a showcase frame whose growth stopped being followed.

### Fixed

- **The reload button no longer grows a showcase sized to its viewport**: a showcase frame whose growth stopped being followed (e.g. a `100vh` page) grew a few steps more on every reload; it now keeps its height until fitted to its content.

## 0.1.0-beta.1 (2026-12-16)

### Breaking changes

- **The `overlays` key is renamed `overlay`**: a marker opting into overlays over the page (see README.md › Overlays over the page) says `overlay`, and `overlays` is an unknown key, an error of `check`. `Showcase.overlays: true` is replaced by `Showcase.overlay`, the setting in force (a breaking change of exported types).

### Added

- **The `overlay` setting**: `showroom.json`'s `overlay` (`"auto"` by default, `"all"`, or a CSS selector), and a marker's own (`overlay=auto`, `overlay=all`, `overlay=<selector>`), say which elements only place a showcase's overlays, never overlays themselves: only what they hold is drawn over the page. `auto` passes over a top-layer element covering the viewport and painting nothing (Angular CDK 22's popover container), and any other absolutely positioned element painting nothing and holding no text; `all` counts every box, as before.
- **Removing lines from source excerpts**: a selector after a `!` removes its lines instead of adding them (`view=source#!boilerplate`, `!L3`, `!L3-L5`), a removed region taking its start and end lines with it; the selectors are steps, applied left to right, starting from the whole file when the first one removes lines, so a file can be shown without its scaffolding, and a later step can add back part of what an earlier one removed (`source#!setup+L12`); a step that changes nothing is an error (see README.md › Source excerpts).

### Changed

- **Source excerpts' selectors may come in any order and overlap**: they are no longer refused out of the file's order or overlapping, as each is a step adding or removing lines; an excerpt that worked before picks the same lines.
- **`source` views are dedented as a whole**: every line a `source` view shows loses the leading whitespace they all share, no longer each run between its `⋯` rows on its own, so the lines inside a wrapper left out stay indented under the lines around it.
- **`ShowcaseExcerpt.lines` holds runs of consecutive lines** (experimental API): adjacent selectors (`L1-L3+L4-L5`) give one run where they gave two, and `ShowcaseExcerpt.selectors` may hold `!` (see README.md › Custom showcase adapters (experimental)).

### Fixed

- **Angular CDK 22's overlays no longer cover the page below their showcase**: with the `overlay` key, CDK's popover container, which fills the viewport, was drawn over the page as an overlay of its own, the showcase frame's background hiding the page below it; now only its pane is.

## 0.1.0-alpha.7 (2026-11-29)

### Added

- **Popovers, modal dialogs and customizable selects' pickers over the page**: with the `overlays` key, what the browser shows in its top layer (an open popover, a modal dialog, a customizable select's picker) is drawn over the page at its full height, and a press outside the showcase frame closes the light-dismiss ones (`auto` and `hint` popovers, `closedby="any"` dialogs, pickers); without the key, nothing changes for them (see README.md › Overlays over the page).
- **Source excerpts**: a `source` view can show another file (`view=source:./lib.ts`) and only some of a file's lines (`view=source#L14-L16`, or a named region, `view=source#setup`, found in any language's `region` comments), joined by `+`; the lines left out are dimmed `⋯` rows, marked by the issues on them, and the file a view names is an included file, a tab of the code pane (see README.md › Source excerpts).

### Changed

- **`source` views are dedented**: each run of lines a `source` view shows (a whole file, or each run of an excerpt between its `⋯` rows) loses the leading whitespace all its lines share, so an excerpt indented inside its file reads from the left margin; the copy button copies the lines as shown (see README.md › Source excerpts).
- **A showcase may list `source` views any number of times** (e.g. `view=source#setup,demo,source:./lib.ts`); every other view is still listed once.
- **`ShowcaseView` names a `source` view's file and excerpt** (a breaking change of exported types): `Showcase.views` and `VirtualFile.views` hold `markdown`, `demo`, `console` and `none` as before, and each `source` view as a `ShowcaseSourceView`, `{ kind: 'source', path, excerpt? }` (the file it shows, relative to the root, and the lines a `ShowcaseExcerpt` picks); what holds views by name alone (`ShowcaseAdapter.defaultViews`, `Configuration.showcaseViews`) holds the new `ShowcaseViewName`. A showcase's `include` also lists the files its `source` views name (see README.md › Custom showcase adapters (experimental)).
- **`showroom serve` shows a run in progress**: after a change, once checking and building take half a second, the issues bar leads with "Updating after a change…" and a spinner, and `serve` writes when a run starts, restarts and ends (with its time), and `No issues.` once the issues clear (see README.md › `showroom serve`).
- **`showroom serve`'s issues bar stays in view while the page scrolls**: it keeps its place at the page's top, and stays at the top of the window once scrolled past, its list scrolling within it past a third of the window's height.

### Fixed

- **A virtual file with no showcase adapter shows its code inside a list item too**: shown with `view=source,markdown` or the like, its `source` view was empty when its fence sat in a list item, as it was read again from the fence's Markdown rather than taken from the code block.
- **`showroom serve` no longer shows errors the host repository's own rebuild already fixed**: a change during a run restarts it, stopping its remaining showcase builds, so a run overlapping the host's build (e.g. a package rebuilt into its `dist/`) never swaps in its transient errors.
- **Stopping `showroom serve` no longer waits for a run in progress**: it stops the run, and waits only for the showcase build in progress, so its temporary folder is removed before a harness's time limit.

## 0.1.0-alpha.6 (2026-11-28)

### Added

- **A showcase can be reloaded**: a showcase block's header bar has a reload button (a circular arrow, at its right end) wherever its showcase frame runs, loading it again from its first state, for a showcase that does something when it starts or keeps state as it is used; its console starts afresh, and the block keeps its height (see README.md › Showcase views).

### Changed

- **`showroom serve`'s showcases have their source maps as files of their own**, each beside its chunk, rather than inline; `serve` keeps them on disk in its temporary folder rather than in memory (see README.md › `ts` showcases).
- **Vite 8.4.0 or later**: `vite` is raised to `^8.4.0`, which no longer keeps every build in memory.

### Fixed

- **A code block's copy button no longer covers its vertical scrollbar**: in a showcase's `source` and `markdown` views, and in the showcase sidebar, the copy button sits left of the scrollbar.
- **`showroom serve` no longer runs out of memory on a large host repository after a change**: with many `ts`, `react` or `angular` showcases, a run after a change (e.g. a package rebuilt) could exhaust the heap, as every build stayed in memory and the showcase frames held their source maps inline.
- **`showroom serve` removes its temporary folder when stopped with `SIGTERM`**: Vite's dev server exited before `serve` could remove it.

## 0.1.0-alpha.5 (2026-11-25)

### Changed

- **The console moved into the header bar**: the console panel's counter in the showcase frame's bottom-right corner is gone, and nothing of the console is drawn over the showcase until it is opened. The `runtime` status mark now reads `>_ runtime`, and counts the lines logged too (e.g. `>_ runtime ✓ · 12 lines`, `>_ runtime ✗ 1 · 12 lines`); the newest line shows briefly in the header bar, after the status marks, then fades; clicking it, or the mark, opens the console panel, and clicking the mark again closes it. The console panel no longer opens by itself on an uncaught error. A showcase's overlays cover its header bar, in the showcase sidebar too (see README.md › The console panel).

### Added

- **Every heading links to itself**: hovering a heading in the showroom shows a link icon in front of it, and clicking the icon or the heading puts the heading's address in the URL (e.g. `#/docs/guide.md#install`), without adding to the browser's history, so it can be copied and survives a reload (see README.md › The showroom).

### Changed

- **A navigation group's `collapsed` passes down**: a group without `collapsed` now starts as its parent group does, instead of always expanded, so `"collapsed": true` collapses the groups below it too; a group's own `"collapsed": false` expands it, and the groups below it that set none. The resolved `NavigationItem`'s group gets `collapsed: true` when it starts collapsed either way (see README.md › Navigation).

## 0.1.0-alpha.4 (2026-11-24)

### Breaking changes

- **`showroom.json`'s `sourceRoot`, `ignore`, `code` and `documentation` moved into `project`**: at the top level, they are now unknown keys. Write `{ "stack": "typescript", "project": { "sourceRoot": "lib", "ignore": ["vendor/"] } }` where you wrote `{ "stack": "typescript", "sourceRoot": "lib", "ignore": ["vendor/"] }`.
- **`showroom.json`'s `project` is an object only**: the project file's path is now its `path`. Write `"project": { "path": "src/App/App.csproj" }` where you wrote `"project": "src/App/App.csproj"`; a string is an error saying so.
- **`stack` alone decides whether a stack adapter runs**: a stack adapter's name, exactly as written, runs it; any other name, or none, runs none. A name that is no stack adapter's is no longer an error by itself: without a stack adapter, `project` must give a `name`, and the error for a missing one says that `stack` names no stack adapter, listing them. A stack adapter's name in another case is still an error.
- **`Configuration`** (`readConfiguration()`, `validateConfiguration()`): `stack` is optional, `project` is a `ProjectConfiguration` (below), and `sourceRoot`, `ignore`, `code` and `documentation` are gone from it.
- **`StackAdapter.readProject()` resolves to `Partial<ProjectInformation>`**: a project file may give no `name`, as `showroom.json`'s `project` can; the `typescript` stack adapter no longer fails on a `package.json` without one, and `showroom` requires a name once both are merged.
- **The showcase adapter interface's `ShowcaseBuildRequest.project` and `ShowcaseCheckContext.project` are a `ShowcaseProject`** (experimental), always given: the merged project, not `showroom.json`'s `project` as written.
- **Error messages name the new keys**: `"project": "path" "<path>" is outside the host repository` (was `Project "<path>" is …`), `"project": "sourceRoot" "<path>" is outside the host repository` (was `Source root "<path>" is …`), and the `dotnet` stack adapter's `"project": "path"`.

### Added

- **A navigation group collapsed at first**: a group in `showroom.json`'s `navigation` may set `"collapsed": true` to start collapsed; it still expands when the open page is one of its items. The resolved `NavigationItem`'s group gets `collapsed: true` (see README.md › Navigation).
- **Overlays over the page**, opted into per showcase with the `overlays` key on its marker: a showcase's open dropdowns, menus and popovers are drawn over the page around its showcase frame, below or above it, instead of growing it, and the page never moves; only the overlays cover it. A press anywhere outside the showcase frame, on the showroom or in another showcase frame, closes them as a press outside would. `check` reports the key on a showcase without a `demo` view. The host information's `Showcase` gets `overlays: true` when its marker has the key (see README.md › Overlays over the page).
- **Project overrides**: `showroom.json`'s `project` overrides what the stack adapter gives, whichever stack adapter runs: `path`, the project information (`name`, `version`, `description`, `license`, `author`, `homepage`, `repository`), `sourceRoot`, and `ignore`, `code` and `documentation`, appended to the stack adapter's patterns. `null` unsets a value: a field is dropped, `sourceRoot` falls back to the root, and a pattern list drops the stack adapter's patterns. See README.md › Configuration › `project`.
- **Host repositories without a stack adapter** (e.g. a Java one): with a `stack` naming no stack adapter (`custom` if left out), no stack adapter runs, and `project` gives the project information itself, `name` required. There are no defaults: the source root is the root, and nothing is code or ignored unless `project`'s `code` and `ignore` say so. See README.md › Without a stack adapter.
- **`StackAdapter.defaultProject`**: the project file a stack adapter reads by default (`package.json` for `typescript`, none for `dotnet`).
- **The types `ProjectConfiguration`** (`showroom.json`'s `project`) **and `ShowcaseProject`** (experimental: the merged project information, `path`, `sourceRoot`, and every pattern that applies, as showcase adapters get it).

### Changed

- **A showcase frame grows for open overlays**: a dropdown, popover or menu, absolutely positioned (in place, in a portal, or in a fixed layer such as Angular CDK's overlay container or MUI's modal root), now counts toward the showcase frame's height while it is open, instead of being cut off at its bottom, and the showcase frame shrinks back when it closes. Fixed boxes, and anything hidden, visually hidden, empty or clipped, never count. An overlay that keeps itself within the window (MUI's `Popover`) still never grows it (see README.md).
- **No host check runs when the check has no project**: when the stack adapter can't read the project file, or the merged project has no name, `check` still reports every other issue, but runs no showcase adapter's host check.

### Fixed

- **`showroom.json`'s errors no longer name the file twice**: `check`, `serve` and `build` printed e.g. `error: showroom.json: showroom.json: unknown key "x"`, and now print `error: showroom.json: unknown key "x"`; `CheckIssue.message` no longer starts with `showroom.json: `, as its `path` names the file. `readConfiguration()`'s and `validateConfiguration()`'s `errors` keep it.

## 0.1.0-alpha.3 (2026-11-18)

### Breaking changes

- **`showroom` runs the host repository's code only when you trust it**: pass `--trust` to `check`, `serve` or `build` (or `trust: true` to `check()`). Without it, no custom showcase adapter is loaded, no host check runs, no tool is loaded from the host repository (its TypeScript, Angular's compiler, a CSS preprocessor), and no showcase is built, `html` included: every showcase shows its source, with a notice in place of its status marks, `check`, `serve` and `build` warn, and `build` publishes a showroom of the sources. Add `--trust` where you build or check your own repository, e.g. in CI (see README.md › Trust; its GitHub Pages recipe now builds and deploys in two jobs).

### Added

- **`--trust` and `--no-trust`** on every command; `--no-trust` runs without trust, without asking or warning about it.
- **The trust prompt**: without either flag, and when the host repository has something to trust, `showroom` asks in a terminal whether to trust it, naming what would run (`[y/N]`); with no terminal, it runs without trust, and warns. Ctrl-C at the prompt ends the command with exit code `130`. A trusted `serve` writes a notice whenever it loads a custom showcase adapter module it hadn't loaded yet.
- **`main()`'s third parameter, `input`** (`CliInput`, the new type): what the prompt asks through; the terminal on standard input by default, never a pipe.
- **`CheckOptions.trust`** (`false` by default, `true`, or a function given a `TrustRequest`, the new type naming what would run), and **`CheckResult.trusted`**.
- **The `cs` showcase adapter**: C# showcases, each one `.cs` file built and run with the host's .NET SDK (10 or later, 11 included) as a file-based app, referencing the host's projects and packages with its own `#:project` and `#:package` directives, its output recorded; its compiler errors and its own warnings are its issues. It needs the .NET SDK on the `PATH`, which its host check verifies without running anything of the host repository. See README.md › `cs` showcases, and its example, `examples/cs/`.
- **The `jsonschema` showcase adapter**: JSON Schema showcases, each one schema (a `json` code block, or a linked `.json` file) drawn as a class diagram of its definitions and how they reference one another, in the showroom's theme. It reads the schema with `@ofzza/tsschema` (a new dependency, pinned) and draws it with Mermaid, both coming with `showroom`, so it needs nothing from the host repository; its syntax errors, Mermaid's limits, and what `tsschema` doesn't read yet (`definitions`, references into other files, `properties` without `"type": "object"`) are its build's issues. See README.md › `jsonschema` showcases, and its example, `examples/jsonschema/`.
- **The shared Mermaid bundle**: the package now ships Mermaid, bundled, in `dist/mermaid/` (about 3.85 MB, so the package unpacks to about 4.9 MB), and `build` writes it into the output folder's `mermaid/` folder when it builds a `jsonschema` showcase.
- **Recorded showcases** (experimental): a showcase adapter can build and run its showcases as programs on the machine running `showroom`, in a copy of the host repository in the user's cache folder, and record what they print and how they ended. The showroom shows the recording in the `console` view, titled "Recorded output", ending in how the run ended, with a `runtime` status mark "recorded when built"; a failed recording (a non-zero exit code, the time limit, a signal, or anything on standard error) is an error of `check --showcases` and `build`, quoting the first line written to standard error. Programs run with a cleaned environment, their input closed, a time limit (30 s, 300 s for a build step) and their output capped (1 MB); see README.md › Recorded showcases.
- **`--pass-env <name>`** on every command (and `CheckOptions.passEnv`): passes an environment variable on to recorded showcases' build steps, never to their recorded run.
- **The showcase adapter interface** (experimental): `ShowcaseAdapter.recorded` and `hostCopy`; `ShowcaseBuildRequest`'s `project`, `stack`, `hostCopy` (with `run()`) and `showcaseFolder`; `ShowcaseBuildResult.recording`; and the types `ShowcaseCheckContext`, `ShowcaseHostCopyContent`, `ShowcaseHostCopy`, `ShowcaseRunOptions`, `ShowcaseRun`, `ShowcaseRecording` and `ShowcaseConsoleLine`.
- **`TrustRequest.executables` and `recorded`**: the programs the built-in showcase adapters would start (the `cs` showcase adapter's `dotnet`, and the SDK folders a `global.json` names inside the host repository), and how many showcases would be recorded; the prompt names them.

### Changed

- **A host check gets a third argument**, `context` (`ShowcaseCheckContext`: the configured `project` and `stack`); and a showcase adapter's `checks` can't list `runtime`, which `showroom` adds for a recording.
- **`cs` is a built-in showcase adapter's name**: a custom showcase adapter can't take it.
- **The fence languages `csharp` and `c#` give a code block showcase's entry point the `.cs` extension**, as `cs` does.
- **Control characters from the host repository are shown escaped** (e.g. `\x1b`) in everything `showroom` writes to the terminal: the issues, the prompt and its notices.
- **`serve` sends linked files with `X-Content-Type-Options: nosniff`**, and without trust, linked `.html`, `.htm`, `.svg`, `.xml` and `.xhtml` files as plain text.
- **A navigation item's URL must be `http:`, `https:`, `mailto:` or protocol-relative**: any other scheme (e.g. `javascript:`) is an error.
- **`build` refuses an output folder that is a symbolic link**, or that leads outside the host repository through one.
- **The showroom's own Vite reads no PostCSS configuration, `.env` files or public folder**, which it looked for from its folder up, inside the host repository when `showroom` is installed in it.

### Fixed

- **A project name holding `$&` or `$'`** no longer garbles the showroom page's title.
- **The bundler's plugin timings** ("JavaScript callbacks ran for 3.3s of this 3.8s build") are no longer reported as a showcase's build warning: they say nothing the host repository can act on, and came and went with the machine's speed.

## 0.1.0-alpha.2 (2026-11-16)

### Breaking changes

- **`ShowcaseAdapter.build()` returns `issues` and `checks`** instead of `errors` and `warnings` (since `0.1.0-alpha.1`): `issues` is one list of `ShowcaseBuildIssue`s (replacing `ShowcaseBuildError`), each with its `severity` (`error` or `warning`) and, for an issue of a check, the `check` it belongs to, one of the result's `checks` (e.g. `type check`). An error naming no check means there are no files; a check's errors leave them usable.
- **`VirtualFile`'s `kind` gives way to `named` and `showcase`**, and `VirtualFileKind` is removed: "resources" are now virtual files with no showcase adapter (`showcase file=<name>`), and `file=` can also name a code block showcase's virtual file.
- **`showroom.json`'s `exposeShowcaseMarkdownSyntax` is removed**: list `markdown` in a showcase's `include=` instead, for a tab showing it as written.
- **A linked showcase shown inline is a link opening the showcase sidebar**, which shows it as a block shows it, with no showcase views by default (`view=demo` runs it there), instead of a showcase frame before its paragraph.

### Added

- **Navigation from `showroom.json`**: `navigation` lists pages (documentation files, with an optional heading anchor, the home page, absolute URLs and patterns) and groups, nested to any depth; a documentation file may be listed again under another anchor. `check()` gives it as `HostInformation.navigation` (`NavigationItem`; `NavigationEntry` in the configuration).
- **The default navigation labels each documentation file by its first heading** (`DocumentationFile.heading`), or by its path when it has none or the label is taken.
- **Showcase views**: a showcase shown as a block is shown by its `markdown`, `source`, `demo` and `console` views, or `none`, chosen by its marker's `view=`, `showroom.json`'s `showcaseViews`, or its showcase adapter's defaults (`ShowcaseAdapter.defaultViews`; `source,console` for `ts` showcases, `demo` for the others); `Showcase.views`.
- **Status marks and an issue list** on every showcase block (`build`, each check, and `runtime`), with the issues' lines marked in its code; a showcase that doesn't build shows "Not built". `serve` updates them without reloading the page.
- **The console panel is the showroom's**, over every showcase frame, `html` ones included, capturing the page's console from its start.
- **`include=` takes the keywords `source` and `markdown`**, placing the entry point's tab and a tab showing the showcase as written among the included files (`Showcase.tabs`, `ShowcaseTab`).
- **Named virtual files**: `file=` names a code block showcase's virtual file, so other showcases can use it by a name that doesn't change when a showcase is added above it.
- **The `dotnet` stack adapter**, for .NET host repositories (`DotNetStackAdapter`), and `showroom.json`'s `project` key, naming the project file.

## 0.1.0-alpha.1 (2026-11-14)

First published version.
