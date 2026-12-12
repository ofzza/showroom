# Excerpt errors

A line past the file's end:

```html showcase view=source:lib.js#L99,demo
<p>1</p>
```

A region not found:

```html showcase view=source:lib.js#missing,demo
<p>2</p>
```

An empty region:

```html showcase view=source:lib.js#empty,demo
<p>3</p>
```

A removal of nothing:

```html showcase view=source:lib.js#a+!b,demo
<p>4</p>
```

An addition of nothing:

```html showcase view=source:lib.js#a+L2,demo
<p>5</p>
```

Two regions sharing a name:

```html showcase view=source:twice.js#same,demo
<p>6</p>
```

A region with no end:

```html showcase view=source:unbalanced.js#open,demo
<p>7</p>
```

An end with no start:

```html showcase view=source:stray.js#a,demo
<p>8</p>
```

A file that isn't text:

```html showcase view=source:image.gif#L1,demo
<p>9</p>
```

A missing file, reported once:

```html showcase view=source:missing.js#L1,demo
<p>10</p>
```

A selector's syntax:

```html showcase view=source#L0,demo
<p>11</p>
```

An excerpt of its own entry point, past its end:

```html showcase view=source#L2,demo
<p>12</p>
```

Nothing left:

```html showcase view=source:lib.js#a+!a,demo
<p>13</p>
```
