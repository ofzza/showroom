# Showcase overlays

The `overlay` key, where it can be: a bare key takes `showroom.json`'s `overlay`, a selector, and a marker's own setting overrides it. Where it can't
be is in `errors.md`.

```html showcase overlay
<p>A code block showcase with overlays, taking showroom.json's selector</p>
```

[The page as a block](./page.html 'showcase block overlay=all')

An inline showcase with a demo view: [the page](./page.html 'showcase view=demo overlay=auto').

```html showcase overlay=.pane
<p>A code block showcase with a selector of its own</p>
```

```html showcase
<p>A code block showcase without overlays</p>
```
