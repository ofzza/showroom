# _`S24`_ Styling

approved 2026-12-28 (option chosen: "Approve and commit (Rec.)")

The showroom's look is fixed today: the Navigation is FluentUI's `small` drawer, 320 px wide (`NAVIGATION_WIDTH`, `src/app/layout/`), the content at most 960 px wide (`CONTENT_MAX_WIDTH`), the layout at most their sum, centered; FluentUI's web themes (brand colour included); `showroom`'s own favicon, inlined in `src/app/index.html`; no logo; the theme the reader toggled last, else the browser's `prefers-color-scheme`.

The user, 2026-12-28: "Right now we're setting the menu width to 360px and the content width to 960px. I want to make these configurable via `showroom.json` settings. Let's make a new \"styling\" section, with (optional) \"menuWidth\" and \"contentWidth\" and we might add additional items later ... Feel free to propose additional items we might want to make configurable?" (The menu is 320 px wide, not 360; "menu" meant the Navigation, Q5.)

### Decisions

- _`D1258`_ (`live`): **`showroom.json` gets an optional `styling` section**, an object of the showroom's look, every key optional, unknown keys refused (as `project`'s and `targets`' are); more keys may join it later. It changes the showroom only, never a showcase frame (whose theme still follows the showroom's light or dark theme alone).
- _`D1259`_ (`live`; Q5 "Navigation: navigationWidth (Rec.)", the first dialog's "Both, capped (Rec.)"): **`styling.navigationWidth`** is the Navigation's width, 320 px by default, for the inline drawer and the narrow viewport's overlay drawer alike, which is never wider than the viewport. Rejected: `menuWidth` (the user's first name; the Glossary's term is Navigation); the inline drawer only.
- _`D1260`_ (`live`; Q2, the user: "Let's rename the property \"contentMaxWidth\" and then go with \"none\" - it reads better and describes how the property is applied more precisely."): **`styling.contentMaxWidth`** is the content's maximum width, 960 px by default, or `none` for no maximum (the content fills the room beside the Navigation); the layout's maximum width is the Navigation's width plus it, and none with `none`. Rejected: `contentWidth` (the user's first name); `"full"`.
- _`D1261`_ (`live`; Q1, option chosen: "Any string, loosely"): **`navigationWidth` and `contentMaxWidth` are CSS lengths, checked loosely**: any non-empty string holding nothing that could leave a CSS value (`;`, `{`, `}`, `\`, `url(`, a line break), so `calc()`, `min()`, `clamp()` and any unit work; a length the browser rejects shows only in the browser (_`K38`_). Rejected: a number followed by one of a list of units; that plus `calc()`, `min()`, `max()` and `clamp()` checked by a parser of our own; pixel numbers (the first dialog).
- _`D1262`_ (`live`; Q3, option chosen: "Either"; Q4, option chosen: "Hex only (Rec.)"; Q9, option chosen: "One for both (Rec.)"): **`styling.accentColor`** is the showroom's brand colour: a hex colour (`#rgb` or `#rrggbb`), from which `showroom` generates FluentUI's 16-shade brand palette (the colour as its primary shade, 80), or the 16 shades themselves (`{ "10": "#…", …, "160": "#…" }`, every one a hex colour, as FluentUI's theme designer exports them); one value builds both the light and the dark theme, as FluentUI does. Fragile: a generated palette's contrast isn't guaranteed for every colour (the user checks a few in a browser), so the 16 shades are the way out. Rejected: one form only; any CSS colour (a colour parser of our own); a value per theme.
- _`D1263`_ (`live`; Q6, option chosen: "Path or {light, dark} (Rec.)"): **`styling.logo`** is an image shown before the project's name in the header, at its line's height: a path relative to the root, or `{ "light": …, "dark": … }`, a path for each theme. Its images are handed out and copied as linked files are; `check` reports one missing, not a file, leading outside the root or in the output folder as an error of `showroom.json`. Rejected: one path only.
- _`D1264`_ (`live`; Q7, option chosen: "favicon key, else logo (Rec.)"): **`styling.favicon`** is the browser tab's icon, a path relative to the root (`.svg`, `.png` or `.ico`), checked as the logo is; without it, the logo (its `light` image) is the favicon, and without either, `showroom`'s own. Rejected: a `favicon` key alone; the logo alone, with no key.
- _`D1265`_ (`live`; the first dialog's Q3 "A + B (Rec.)"; Q8, option chosen: "Reader's choice wins (Rec.)"): **`styling.defaultTheme`** is `light`, `dark` or `system` (the default, today's behaviour): the theme a reader starts with until they toggle it; a reader's kept choice still wins. Rejected: `defaultTheme` winning over the kept choice, the toggle lasting one visit.

### Ideas and later

- The body's and the code's fonts (`font-family` strings over FluentUI's font tokens): offered, not chosen (the first dialog's Q3).
- A custom stylesheet: offered, not chosen. Fragile: the showroom's class names are Griffel's hashes, which change between versions, so only element selectors and `showroom`'s CSS custom properties would stay stable.
- A configurable narrow viewport breakpoint (768 px): offered and advised against. Footprint: every narrow style is a static media query (`NARROW_VIEWPORT`), and media queries can't read CSS custom properties, so it would need generated CSS.
- An accent colour per theme (Q9).

### Open points

- [x] _`O164`_ (resolved by _`D1269`_ (PLAN-P43-styling.md)) (from _`D1261`_, _`K38`_) **A width the browser rejects**: whether the showroom checks each width in the browser (`CSS.supports()`) and falls back to its default, with a console warning. For planning.
