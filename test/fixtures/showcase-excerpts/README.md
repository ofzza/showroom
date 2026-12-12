# Source excerpts

A code block showcase showing a line and a region of its entry point, then its page:

```html showcase view=source#L1+setup,demo
<p id="out">Ready</p>
<!-- #region setup -->
<script>
  document.getElementById('out').textContent = 'Set';
</script>
<!-- #endregion -->
```

A linked showcase of a real file, showing regions of other files, repeated views and mixed selectors:

[The page](./demo/page.html 'showcase block view=source#body,source:./demo/lib.js#setup+L12,source:demo/styles.css#theme,source:demo/lib.js,demo')

A linked showcase shown inline, naming another file: [the page](./demo/page.html 'showcase view=source:demo/lib.js#theme-helpers').

A file both named by a view and included, which keeps its place among the tabs:

```html showcase view=source:demo/notes.txt#L2,demo include=demo/notes.txt,markdown
<p>Notes</p>
```

A virtual file with no showcase adapter, showing an excerpt of itself:

```css showcase file=notes.css view=source#theme,markdown
/* #region theme */
:root {
  color: teal;
}
/* #endregion */
```

A named virtual file, and a showcase showing an excerpt of it:

```js showcase file=widget.js
// #region make
export const make = () => 1;
// #endregion
```

```html showcase view=source:widget.js#make,demo
<script type="module" src="./widget.js"></script>
```

An excerpt of a documentation file:

```html showcase view=source:docs/guide.md#L1+L3,demo
<p>Guide</p>
```

Removing lines: a file without a region, one of its lines added back:

```html showcase view=source:demo/lib.js#!theme-helpers+L9,demo
<p>Removed</p>
```

Removing a line, then a region right after it:

```html showcase view=source:demo/lib.js#!L1+!setup,demo
<p>Removed twice</p>
```
