# _`S25`_ Embedded pages

approved 2026-12-29 (option chosen: "Approve and commit (Rec.)"); revised 2026-12-29 (_`R89`_, _`R90`_), re-approved 2026-12-29 with _`P44`_ (option chosen: "Approve and commit (Rec.)")

- _`R90`_ 2026-12-29: a link inside an embedded page to one of its own headings stays on the page, caused by _`D1300`_ (PLAN-P44-embedded-pages.md)
- _`R89`_ 2026-12-29: an embedded page counts as listed only when the Navigation lists a page embedding it, caused by _`D1297`_ (PLAN-P44-embedded-pages.md)

Today a page of the showroom shows exactly one documentation file, at its address (`#/<path>`, the `Route` type in `src/app/routing/`), and a link to another documentation file opens that file's own page.

The user, 2026-12-29: "I just found a situation where it would be useful for a link not to show a single `.md` file, but instead a page of concatenated `.md` files ... link A (shows `a.md`), link B (shows `b.md`), link any (shows: `a.md` followed below by `b.md`)". ("link" meant the Navigation's page items, and "page, default link page" a page item's `path` and a group's `page`.) Then, after the combined pages' costs were laid out: "Let's consider an alternative. We keep the one (primary) `.md` file per page, but allow (separately) injecting additional followup pages: either via additional configuration in `showroom.json`'s navigation definition, or in the page `.md` itself", choosing the second: "I think I like mechanism #2".

### Decisions

- _`D1276`_ (`live`; the user: "I think I like mechanism #2"; the first dialog's "embed (Recommended)" and "In place (Recommended)"): **A documentation file embeds another documentation file with a link whose title is `embed`**, e.g. `[Part B](./b.md "embed")`, alone in its paragraph: the showroom shows the linked file's content in place of that paragraph, as a linked showcase shown as a block replaces its paragraph. On GitHub and npm, which show no link title, it stays an ordinary link. The page keeps its one documentation file and its address (the file embedding others); the file it embeds is an **embedded page**. Rejected: a page of several documentation files, a list of paths where a page item's `path` and a group's `page` take one (a combined page: it needs an address of its own, every reload and share depending on it); follow-up pages appended at the page's end (the embed's place gives the author the order, and text between the parts); the keywords `followup`, `showreel` and `showpiece`.
- _`D1277`_ (`live`; the user: "Just mechanism #2 (for now)"): **Embedding is marked only in the documentation file itself**, never in `showroom.json` (see Ideas and later).
- _`D1278`_ (`refined by D1287`; the user: "We could subset the IDs and avoid a clash ... `#install` VS `#embed-a.md-install`"): **An embedded page's heading ids are prefixed**, `embed-<embedded page's path>-<id>`, so they never clash with the page's own or another embedded page's; the page's own headings keep their ids. Q6 settles the path's form.
- _`D1279`_ (`refined by D1288, refined by D1297 (PLAN-P44-embedded-pages.md)`; the user: "I want to say it counts."): **An embedded page counts as listed by the Navigation**: `check` doesn't report it as a documentation file the Navigation doesn't list. Q7 settles whether a pattern then skips it.
- _`D1280`_ (`live`; the user: "No further nesting. Followups within a followup are rendered as plain links, at least for now."): **No nesting**: an `embed` link inside an embedded page is shown as a plain link, to that file's own page.
- _`D1281`_ (`changed by D1300 (PLAN-P44-embedded-pages.md)`; the user: "Opens b.md on its own - it is simpler"): **A link to an embedded page** (without `embed`), from the page embedding it or anywhere else, **opens that file's own page**, never scrolling to its part. Every documentation file keeps its own page and address, as today (the user: "I don't think we HAVE to insist on its own page"; nothing to add, as every documentation file opens by its address already).

- _`D1282`_ (`live`; Q1, the user: "Q1 (c)"): **Nothing marks where an embedded page starts or ends**: its content flows on as if written in place of its link. Rejected: a caption line before it, linking to its own page; a divider.
- _`D1283`_ (`live`; Q2, recommendation approved): **An embedded page's showcases work as on its own page**: they are its own showcases, which `check` finds and builds once, shown in its part with their showcase frames, code panes and the showcase sidebar. Rejected: shown as plain code blocks and links.
- _`D1284`_ (`live`; Q3, recommendation approved): **Embedding the same file twice on one page, or a page embedding itself, is an error** of `check`; that `embed` link shows as a plain link. Rejected: a file twice, its second part's ids told apart by a counter.
- _`D1285`_ (`live`; Q4, recommendation approved): **An `embed` link with a `#heading` is an error**; it shows as a plain link. Embedding one section could come later (see Ideas and later). Rejected: the whole file with the anchor ignored, warned of; that heading's section only.
- _`D1286`_ (`live`; Q5, recommendation approved): **A misplaced or invalid `embed` link is an error** of `check`, as a misplaced linked showcase shown as a block is: one not alone in its paragraph, leading to no documentation file (a linked file, a URL, a missing file), or whose title holds more than `embed`; it shows as a plain link. Rejected: a warning.
- _`D1287`_ (`live`, refines _`D1278`_; Q6, recommendation approved): **The ids' prefix is the embedded page's path relative to the root, lower-cased, each run of characters other than letters and digits a `-`**: `docs/b.md`'s `install` is `embed-docs-b-md-install`, valid in a URL's hash as is. Two embedded pages of one page giving the same prefix (e.g. `a-b.md` and `a/b.md`) are an error, as _`D1284`_. Rejected: the path as is (`embed-docs/b.md-install`); the link's text, slugged.
- _`D1288`_ (`live`, refines _`D1279`_; Q7, the user: "Q7 (b)"): **Navigation patterns ignore embedding**: being embedded only keeps `check` from reporting a documentation file as one the Navigation doesn't list; a pattern still lists an embedded page as any other file. Rejected: a pattern skipping embedded pages.
- _`D1289`_ (`live`; Q8, recommendation approved): **The Navigation's anchors may name an embedded page's prefixed ids** (e.g. `docs/any.md#embed-docs-b-md-install`); `check` knows them, and such an item is the current one as any anchor is. Rejected: only the page's own headings.
- _`D1290`_ (`live`; Q9, recommendation approved): **The Glossary gets "Embedded page"**, as written in `CONTRIBUTE.md`.

### Ideas and later

- Embedding configured in `showroom.json` (_`D1277`_): a map from a documentation file to the files it embeds, for files that shouldn't be edited (e.g. a generated one). Never per Navigation item, as one file would then show differently by the item that opened it.
- Nesting (_`D1280`_).
- Embedding one section of a file, from a heading (_`D1285`_).

### Open points

- [x] _`O165`_ (resolved by _`D1282`_–_`D1290`_) (from _`D1276`_–_`D1281`_) **The draft's open choices**, Q1–Q9 in `./.workflow/.temp/questions-s25-embedded-pages/QUESTIONS.md`: the parts' boundary, showcases in an embedded page, embedding a file twice or itself, a `#heading` on an `embed` link, a misplaced or invalid `embed` link's severity, the ids' path form, patterns and embedded pages, the Navigation's anchors into an embedded page; and the Glossary term.
