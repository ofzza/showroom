/**
 * Tests of showcases in the showroom: placing showcase frames in rendered Markdown, and the showcase frame's iframe
 */

import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FluentProvider, SSRProvider, webLightTheme } from '@fluentui/react-components';
import type { DocumentationFile } from '../../host/index.js';
import { getShowcaseSources, isSourceView, scanMarkdown } from '../../markdown/index.js';
import type { LoadedShowcase, ShownShowcase, ShownVirtualFile } from '../host/index.js';
import { Markdown } from '../markdown/index.js';
import { ThemeContext, type ThemeName } from '../theme/index.js';
import {
  DEFAULT_FRAME_HEIGHT,
  OVERHANG_CLIP_WIDTH,
  ShowcaseFrame,
  applyHeightCeiling,
  getFrameHeight,
  getOverhangClipPath,
  getOverhangStyle,
  getRelayTargets,
  getShowcaseFrameTitle,
  getTopOverhang,
  remarkShowcaseFrames,
  splitShowcaseMarkdown,
  type OverhangEntry,
  type ShownOverhang,
} from './index.js';

/**
 * Path of the documentation file the tests render
 */
const _PATH = 'docs/guide.md';

/**
 * Gets the shown showcases of a documentation file, as `check` finds them, each with a URL naming its position, and one tab whose content names
 * it (`code of <n>`)
 * @param content Markdown content of the documentation file
 * @returns The shown showcases
 */
function _showcases(content: string): ShownShowcase[] {
  return scanMarkdown(_PATH, content).showcases.map(({ id, documentation, offset, display, entry }) => ({
    id,
    documentation,
    offset,
    display,
    views: ['demo'],
    markdown: '',
    entryTab: 0,
    checks: [],
    issues: [],
    buildMark: true,
    tabs: [{ label: 'HTML', path: entry, language: 'html', source: { kind: 'virtual', content: `code of ${id.slice(id.lastIndexOf('#') + 1)}` } }],
    url: `showcases/${id.replace('#', '/')}/index.html?hash=0123abcd`,
  }));
}

/**
 * Renders a documentation file with its showcases to HTML on the server
 * @param content Markdown content of the documentation file
 * @param showcases Shown showcases; those of the content by default
 * @param theme Name of the theme
 * @param virtualFiles Shown virtual files; none by default
 * @returns The rendered HTML, without the empty comments React puts between adjacent text nodes, and with every showcase frame (its box, with its
 * iframe and nothing logged, and its resize grip) replaced by `[<n>]`, `<n>` being its showcase's position
 */
function _render(content: string, showcases = _showcases(content), theme: ThemeName = 'light', virtualFiles: ShownVirtualFile[] = []): string {
  const file: DocumentationFile = { path: _PATH, kind: 'other', extension: '.md', content };
  return renderToString(
    <SSRProvider>
      <FluentProvider theme={webLightTheme}>
        <ThemeContext.Provider value={theme}>
          <Markdown file={file} documentation={[file]} showcases={showcases} virtualFiles={virtualFiles} />
        </ThemeContext.Provider>
      </FluentProvider>
    </SSRProvider>,
  )
    .replaceAll('<!-- -->', '')
    .replace(
      /<div [^>]*><iframe [^>]*src="showcases\/docs\/guide\.md\/(\d+)\/index\.html[^>]*><\/iframe><\/div>(?:<div [^>]*data-resize-grip=""[^>]*><span[^>]*><\/span><\/div>)?/g,
      '[$1]',
    );
}

describe('app/showcases', () => {
  // Tests placing showcase frames and blocks through the Markdown component, on hand-written Markdown whose showcases `scanMarkdown()` finds (so offsets are
  // the ones `check` gives), with each showcase frame's iframe reduced to its position; and the iframe itself, server-rendered.

  describe('Placement', () => {
    // Where the remark plugin puts each showcase: a showcase shown as a block (its code pane marked by `data-code-pane-state`) in its fence's or
    // paragraph's place; a linked showcase shown inline nowhere, as its link opens it in the showcase sidebar.

    it("Places a code block showcase as a block in its fence's place, and leaves a linked one shown inline as its link", () => {
      const html = _render('Intro\n\n```html showcase\n<p>x</p>\n```\n\nSee [the demo](demo.html "showcase") here.');
      expect(html).toMatch(/<p>Intro<\/p>\s*<div [^>]*data-code-pane-state="hidden"[^>]*>.*\[1\].*code of 1.*<\/div>\s*<p>See /s);
      expect(html).not.toContain('[2]');
      // The fence itself is gone: its code is only in the code pane
      expect(html).not.toContain('&lt;p&gt;x&lt;/p&gt;');
    });

    it("Places a linked showcase shown as a block in its paragraph's place, in a list item and a blockquote too", () => {
      const html = _render('Before\n\n[a](a.html "showcase block")\n\n- [b](b.html "showcase block")\n\n> [c](c.html "showcase block")');
      expect(html).toMatch(/<p>Before<\/p>\s*<div [^>]*data-code-pane-state[^>]*>.*\[1\].*code of 1/s);
      expect(html).toMatch(/<li>\s*<div [^>]*data-code-pane-state[^>]*>.*\[2\]/s);
      expect(html).toMatch(/<blockquote>\s*<div [^>]*data-code-pane-state[^>]*>.*\[3\]/s);
      // The links' text isn't shown
      expect(html).not.toMatch(/>a<\/a>|>b<\/a>|>c<\/a>/);
    });

    it('Leaves a showcase with no showcase frame as plain Markdown', () => {
      // A showcase missing from the shown showcases, e.g. while serve's first build threw
      const html = _render('```html showcase\n<p>x</p>\n```\n\n[a](a.html "showcase block")', []);
      expect(html).toContain('<code class="hljs language-html">');
      // Its paragraph stays (the link to a.html points to nothing here, so it is plain text)
      expect(html).toMatch(/<p><span [^>]*>a<\/span><\/p>/);
      expect(html).not.toContain('data-code-pane-state');
    });

    it('Places no showcase frame for linked showcases shown inline, wherever their links are', () => {
      // Before P16 (D513, .workflow/SPEC-S12-showcase-views.md), each was placed before its paragraph, heading or table
      const html = _render('[a](a.html "showcase") and [b](b.html "showcase")\n\n- item [c](c.html "showcase")\n\n## Demo [d](d.html "showcase")');
      expect(html).not.toContain('<iframe');
      expect(html).toMatch(/<li>item /);
      expect(html).toMatch(/<h2 id="demo-d"/);
    });

    it('Skips a showcase whose offset matches no fence or link, and those of other documentation files', () => {
      const content = 'Text\n\n[a](a.html "showcase block")';
      const [showcase] = _showcases(content);
      expect(_render(content, [showcase])).toContain('[1]');
      expect(_render(content, [{ ...showcase, offset: 0 }])).not.toContain('[1]');
      expect(_render(content, [{ ...showcase, documentation: 'README.md' }])).not.toContain('[1]');
      expect(_render(content, [])).not.toContain('<iframe');
    });

    it('Removes a showcase shown as nothing, block or linked, leaving no trace of its fence or paragraph', () => {
      const content = 'Before\n\n```html showcase view=none\n<p>x</p>\n```\n\n[a](a.html "showcase block view=none")\n\nAfter';
      const html = _render(
        content,
        _showcases(content).map((showcase) => ({ ...showcase, views: ['none'] })),
      );
      expect(html).toMatch(/<p>Before<\/p>\s*<p>After<\/p>/);
      expect(html).not.toContain('data-code-pane-state');
    });

    it("Places the shown virtual files with no showcase adapter in their fences' place, or removes them, leaving the others as code blocks", () => {
      const content =
        '```css showcase file=a.css\na {}\n```\n\n```css showcase file=b.css view=markdown\nb {}\n```\n\n```css showcase file=c.css view=none\nc {}\n```';
      const sources = getShowcaseSources(content);
      const virtualFiles = scanMarkdown(_PATH, content)
        .virtualFiles.filter(({ views }) => views?.[0] && !isSourceView(views[0]))
        .map(({ path, offset, views, content }) => ({ path, documentation: _PATH, offset, views: views!, markdown: sources.get(offset)!, content }));
      const html = _render(content, [], 'light', virtualFiles);
      // a.css stays an ordinary code block; b.css shows its fence, marker included; c.css is gone
      expect(html).toContain('class="hljs language-css">');
      expect(html).not.toContain('showcase file=a.css');
      expect(html).toMatch(/class="hljs language-md">.*showcase file=b.css view=markdown.*class="hljs language-css">/s);
      expect(html).not.toContain('c {}');
      expect(html).not.toContain('data-code-pane-state');
    });

    it('Shows a virtual file with no showcase adapter whose source view is an excerpt, its fence inside a list item', () => {
      // D987, D994: shipped though its only view is a source view, and shown from its content, not its fence's Markdown
      const content = '- An item:\n\n  ```css showcase file=a.css view=source#L2\n  a {}\n  b {}\n  c {}\n  ```\n';
      const sources = getShowcaseSources(content);
      const virtualFiles = scanMarkdown(_PATH, content).virtualFiles.map(({ path, offset, views, content: text }) => ({
        path,
        documentation: _PATH,
        offset,
        views: views!.map((view) => (isSourceView(view) && view.excerpt ? { ...view, excerpt: { ...view.excerpt, lines: [{ from: 2, to: 2 }] } } : view)),
        markdown: sources.get(offset)!,
        content: text,
      }));
      expect(virtualFiles[0].content).toBe('a {}\nb {}\nc {}');
      const html = _render(content, [], 'light', virtualFiles);
      expect(html).toMatch(/data-elision-row="1-1">⋯<\/div><div>2<\/div><div [^>]*data-elision-row="3-3">⋯/);
      expect(html).toContain('class="hljs language-css">');
      expect(html).not.toContain('showcase file=a.css');
    });

    it('Changes nothing without showcases', () => {
      const transform = remarkShowcaseFrames({ showcases: [] });
      const tree = { type: 'root', children: [{ type: 'paragraph', position: { start: { offset: 0 } } }] };
      transform(tree);
      expect(tree.children).toHaveLength(1);
    });
  });

  describe('Markdown and source views', () => {
    // Splitting a showcase's Markdown source into the segments its markdown view highlights, on hand-written sources.

    it('Splits a fence into its lines, as Markdown, around its inside, as its language', () => {
      expect(splitShowcaseMarkdown('```ts showcase=ts\nconst a = 1;\nconst b = 2;\n```')).toEqual([
        { text: '```ts showcase=ts', language: 'md' },
        { text: 'const a = 1;\nconst b = 2;', language: 'ts' },
        { text: '```', language: 'md' },
      ]);
      expect(splitShowcaseMarkdown('~~~~HTML showcase\n<p>~~~</p>\n~~~~~')).toEqual([
        { text: '~~~~HTML showcase', language: 'md' },
        { text: '<p>~~~</p>', language: 'html' },
        { text: '~~~~~', language: 'md' },
      ]);
    });

    it('Splits a fence with nothing inside, or never closed', () => {
      expect(splitShowcaseMarkdown('```css showcase file=a.css\n```')).toEqual([
        { text: '```css showcase file=a.css', language: 'md' },
        { text: '```', language: 'md' },
      ]);
      // A shorter fence doesn't close it
      expect(splitShowcaseMarkdown('````js showcase\na\n```')).toEqual([
        { text: '````js showcase', language: 'md' },
        { text: 'a\n```', language: 'js' },
      ]);
    });

    it('Keeps a link, or a fence in a blockquote, whole, as Markdown', () => {
      expect(splitShowcaseMarkdown('[a](a.html "showcase block")')).toEqual([{ text: '[a](a.html "showcase block")', language: 'md' }]);
      expect(splitShowcaseMarkdown('> ```html showcase\n> <p>x</p>\n> ```')).toEqual([{ text: '> ```html showcase\n> <p>x</p>\n> ```', language: 'md' }]);
    });
  });

  describe('Showcase frame', () => {
    // The iframe a showcase frame renders as, before any message: its URL with the theme, its title and its default height.

    const showcase: LoadedShowcase = {
      id: 'docs/my notes.md#2',
      documentation: 'docs/my notes.md',
      offset: 0,
      display: 'inline',
      views: ['demo'],
      markdown: '',
      entryTab: 0,
      checks: [],
      issues: [],
      buildMark: true,
      tabs: [],
      url: 'showcases/docs/my%20notes.md/2/index.html?hash=0123abcd',
    };

    /**
     * Renders a showcase frame
     * @param theme Name of the theme
     * @param reload How many times it was asked to reload
     * @returns The rendered HTML
     */
    const render = (theme: ThemeName, reload?: number) =>
      renderToString(
        <SSRProvider>
          <FluentProvider theme={webLightTheme}>
            <ThemeContext.Provider value={theme}>
              <ShowcaseFrame showcase={showcase} reload={reload} />
            </ThemeContext.Provider>
          </FluentProvider>
        </SSRProvider>,
      );

    it('Renders a lazily loaded iframe with the theme added to its URL', () => {
      const html = render('dark');
      expect(html).toContain('src="showcases/docs/my%20notes.md/2/index.html?hash=0123abcd&amp;theme=dark"');
      expect(html).toContain('title="Showcase 2 of docs/my notes.md"');
      expect(html).toContain('loading="lazy"');
      expect(html).toContain(`height:${DEFAULT_FRAME_HEIGHT}px`);
      expect(html).toContain('color-scheme:dark');
      expect(html).not.toContain('min-height');
      // The showcase is the host repository's own code, so it isn't sandboxed, and keeps its storage and cookies
      expect(html).not.toContain('sandbox');
      expect(render('light')).toContain('&amp;theme=light');
    });

    it('Loads the same URL whatever its reload count starts at', () => {
      // A reload is the same URL loaded again by hand, never a URL of its own (D948 in .workflow/PLAN-P29-reload.md); the reload itself is an effect
      expect(render('dark', 3)).toContain('src="showcases/docs/my%20notes.md/2/index.html?hash=0123abcd&amp;theme=dark"');
    });

    it('Takes its manual height, else what it reported, else the default, unless its page is taller than its content', () => {
      expect(getFrameHeight({})).toBe(DEFAULT_FRAME_HEIGHT);
      expect(getFrameHeight({ height: 111 })).toBe(111);
      expect(getFrameHeight({ manualHeight: 240, height: 111 })).toBe(240);
      expect(getFrameHeight({ out: { height: 400 }, manualHeight: 240, height: 111 })).toBe(400);
    });

    it('Caps the reports of a reloaded held showcase frame at its ceiling, which follows a lower one', () => {
      // See D1126 (PLAN-P36-manual-height.md): a viewport-sized showcase would otherwise grow 3 more times on every reload
      expect(applyHeightCeiling({ height: 214 })).toEqual({ height: 214 });
      expect(applyHeightCeiling({ height: 214 }, 198)).toEqual({ height: 198, ceiling: 198 });
      expect(applyHeightCeiling({ height: 120, flow: 120 }, 198)).toEqual({ height: 120, flow: 120, ceiling: 120 });
      expect(applyHeightCeiling({ height: 400, flow: 300 }, 198)).toEqual({ height: 198, flow: 198, ceiling: 198 });
    });

    describe('Its resize grip', () => {
      // A showcase frame given `onManualHeight` renders its resize grip right after its box (S21 and P36 in .workflow/); the drag, the double-click,
      // Escape and the keys are checked by the user in a browser.

      /**
       * Renders a showcase frame with a manual height, or none
       * @param props The showcase frame's properties
       * @returns The rendered HTML
       */
      const renderSized = (props: { manualHeight?: number; hidden?: boolean; grip?: boolean; minHeight?: number }) =>
        renderToString(
          <SSRProvider>
            <FluentProvider theme={webLightTheme}>
              <ThemeContext.Provider value="light">
                <ShowcaseFrame
                  showcase={showcase}
                  block
                  manualHeight={props.manualHeight}
                  hidden={props.hidden}
                  minHeight={props.minHeight}
                  {...(props.grip === false ? {} : { onManualHeight: () => undefined })}
                />
              </ThemeContext.Provider>
            </FluentProvider>
          </SSRProvider>,
        );

      it('Renders its resize grip after its box, naming the box and its showcase frame', () => {
        const html = renderSized({ manualHeight: 240, minHeight: 32 });
        expect(html).toContain('height:240px');
        expect(html).toMatch(/<\/iframe><\/div><div [^>]*role="separator"/);
        const id = /<div id="([^"]+)"[^>]*><iframe/.exec(html)?.[1];
        expect(id).toBeDefined();
        expect(html).toContain(`aria-controls="${id}"`);
        expect(html).toContain('aria-orientation="horizontal"');
        expect(html).toContain('tabindex="0"');
        expect(html).toContain('aria-valuenow="240"');
        expect(html).toContain('aria-valuemin="32"');
        expect(html).toContain('aria-valuetext="240 px, manual"');
        expect(html).toContain('aria-label="Resize Showcase 2 of docs/my notes.md"');
      });

      it('Fits its content until it has a manual height, from the default height', () => {
        const html = renderSized({});
        expect(html).toContain(`height:${DEFAULT_FRAME_HEIGHT}px`);
        expect(html).toContain(`aria-valuetext="${DEFAULT_FRAME_HEIGHT} px, fits content"`);
      });

      it('Has none when hidden, or not given onManualHeight', () => {
        expect(renderSized({ hidden: true })).not.toContain('role="separator"');
        expect(renderSized({ grip: false, manualHeight: 240 })).not.toContain('role="separator"');
        // Its manual height still applies without its grip
        expect(renderSized({ grip: false, manualHeight: 240 })).toContain('height:240px');
      });
    });

    it('Titles a showcase frame by its position and documentation file', () => {
      expect(getShowcaseFrameTitle({ ...showcase, id: 'README.md#12', documentation: 'README.md' })).toBe('Showcase 12 of README.md');
    });

    describe('Overlays over the page', () => {
      // A showcase opted in (`overlay`) gets `overlay=<setting>` in its URL; with an overhang (given as the starting one, as no message comes in the
      // server-side rendering), its iframe is as high as its whole page, pulled back by negative margins, clipped, and its box raised (S19 and P25 in
      // .workflow/). The registry, the relay and the stacking are checked in a browser by the user.

      const box = { left: 0, top: 100, right: 200, bottom: 400 };
      const below: ShownOverhang = { height: 400, offset: 0, flow: 111, boxes: [box], open: true };

      /**
       * Renders a showcase frame with an overhang to start with
       * @param props The showcase's opt-in, and the showcase frame's properties
       * @returns The rendered HTML
       */
      const renderOut = (props: { overlay?: false | string; initialOverhang?: ShownOverhang; overhang?: boolean; hidden?: boolean; minHeight?: number }) =>
        renderToString(
          <SSRProvider>
            <FluentProvider theme={webLightTheme}>
              <ThemeContext.Provider value="light">
                <ShowcaseFrame
                  showcase={props.overlay === false ? showcase : { ...showcase, overlay: props.overlay ?? 'auto' }}
                  initialOverhang={props.initialOverhang ?? below}
                  overhang={props.overhang}
                  hidden={props.hidden}
                  minHeight={props.minHeight}
                />
              </ThemeContext.Provider>
            </FluentProvider>
          </SSRProvider>,
        );

      it('Clips to the content and the overlays, as clockwise rectangles', () => {
        expect(getOverhangClipPath(0, 111, [box])).toBe(`path('M0 0H${OVERHANG_CLIP_WIDTH}V111H0ZM0 100H200V400H0Z')`);
        expect(getOverhangClipPath(40, 150, [])).toBe(`path('M0 40H${OVERHANG_CLIP_WIDTH}V150H0Z')`);
      });

      it('Pulls the iframe back by what reaches below and above its content, or leaves it when nothing does', () => {
        expect(getOverhangStyle(below)).toEqual({
          height: 400,
          marginTop: -0,
          marginBottom: -289,
          clipPath: getOverhangClipPath(0, 111, [box]),
          content: 111,
          reaches: true,
        });
        const above = { left: 0, top: 0, right: 200, bottom: 100 };
        expect(getOverhangStyle({ height: 211, offset: 100, flow: 211, boxes: [above], open: true })).toMatchObject({
          height: 211,
          marginTop: -100,
          marginBottom: -0,
          content: 111,
        });
        // A demo view's minimum height counts as content
        expect(getOverhangStyle({ ...below, height: 60, flow: 20, boxes: [{ ...box, bottom: 60 }] }, 32)).toMatchObject({
          height: 60,
          marginBottom: -28,
          content: 32,
        });
        expect(getOverhangStyle({ height: 111, offset: 0, flow: 111, boxes: [], open: true })).toBeUndefined();
        expect(getOverhangStyle({ height: 30, offset: 0, flow: 20, boxes: [], open: true }, 32)).toBeUndefined();
      });

      it('Takes a manual height for its content, raising nothing for content past it alone', () => {
        // See D1108 and D1119 (PLAN-P36-manual-height.md): the reported flow is replaced at once, and a page only taller than its manual height is
        // clipped, its box and block never raised
        const tall: ShownOverhang = { height: 400, offset: 0, flow: 400, boxes: [], open: false };
        expect(getOverhangStyle(tall, 32, 150)).toEqual({
          height: 400,
          marginTop: -0,
          marginBottom: -250,
          clipPath: getOverhangClipPath(0, 150, []),
          content: 150,
          reaches: false,
        });
        expect(getOverhangStyle(below, 32, 300)).toMatchObject({ height: 400, marginBottom: -100, content: 300, reaches: true });
        expect(getOverhangStyle({ ...below, offset: 20, flow: 131 }, 32, 50)).toMatchObject({ marginTop: -20, content: 50, reaches: true });
        // The floor still applies, and a manual height as tall as the page leaves nothing to pull back
        expect(getOverhangStyle(tall, 32, 10)).toMatchObject({ content: 32 });
        expect(getOverhangStyle(tall, 32, 400)).toBeUndefined();
      });

      it('Renders an opted-in showcase frame with its overlays out, its box raised', () => {
        const html = renderOut({});
        expect(html).toContain('&amp;theme=light&amp;overlay=auto');
        expect(renderOut({ overlay: '.a+.b' })).toContain('&amp;overlay=.a%2B.b');
        expect(html).toContain('height:400px');
        expect(html).toContain('margin-bottom:-289px');
        expect(html).toContain('clip-path:path(');
        expect(html).toContain('data-overhang="1"');
        expect(html).toContain('z-index:1');
      });

      it('Keeps its overlays in when not opted in, hidden, collapsed, or with nothing out', () => {
        const optedOut = renderOut({ overlay: false });
        expect(optedOut).not.toContain('overlay=');
        const hidden = renderOut({ hidden: true });
        expect(hidden).not.toContain('overlay=');
        // Collapsed in the showcase sidebar: still opted in, its overlays kept in (D924)
        const collapsed = renderOut({ overhang: false });
        expect(collapsed).toContain('overlay=auto');
        const inside = renderOut({ initialOverhang: { height: 111, offset: 0, flow: 111, boxes: [], open: true } });
        for (const html of [optedOut, hidden, collapsed, inside]) {
          expect(html).not.toContain('margin-bottom');
          expect(html).not.toContain('clip-path');
          expect(html).not.toContain('data-overhang');
          expect(html).not.toContain('z-index');
        }
      });

      it('Clips content past its manual height without raising its box, and raises it for overlays reaching out of it', () => {
        const render = (initialOverhang: ShownOverhang) =>
          renderToString(
            <SSRProvider>
              <FluentProvider theme={webLightTheme}>
                <ThemeContext.Provider value="light">
                  <ShowcaseFrame
                    showcase={{ ...showcase, overlay: 'auto' }}
                    initialOverhang={initialOverhang}
                    manualHeight={150}
                    onManualHeight={() => undefined}
                  />
                </ThemeContext.Provider>
              </FluentProvider>
            </SSRProvider>,
          );
        const clipped = render({ height: 400, offset: 0, flow: 400, boxes: [], open: false });
        expect(clipped).toContain('height:400px');
        expect(clipped).toContain('margin-bottom:-250px');
        expect(clipped).toContain('clip-path:path(');
        expect(clipped).not.toContain('data-overhang');
        expect(clipped).not.toContain('z-index');
        // Its resize grip starts from the height it takes on the page, never its iframe's
        expect(clipped).toContain('aria-valuenow="150"');
        expect(clipped).toContain('aria-valuemax="400"');
        expect(render(below)).toContain('data-overhang="1"');
      });

      it('Relays presses to the opted-in showcase frames with an overlay open, other than the one pressed in', () => {
        const frames = [1, 2, 3, 4].map(() => ({}) as HTMLIFrameElement);
        const entries: OverhangEntry[] = [
          { frame: frames[0], relay: true, open: true, raised: true, openedAt: 1 },
          { frame: frames[1], relay: true, open: false, raised: false, openedAt: 0 },
          { frame: frames[2], relay: false, open: true, raised: false, openedAt: 0 },
          { frame: frames[3], relay: true, open: true, raised: false, openedAt: 2 },
        ];
        expect(getRelayTargets(entries).map(({ frame }) => frames.indexOf(frame))).toEqual([0, 3]);
        expect(getRelayTargets(entries, frames[3]).map(({ frame }) => frames.indexOf(frame))).toEqual([0]);
      });

      it('Raises the showcase frame whose overlay opened last above the other raised ones', () => {
        const entry = (openedAt: number, raised = true) => ({ frame: {} as HTMLIFrameElement, relay: true, open: true, raised, openedAt });
        const entries = [entry(1), entry(3), entry(5, false), entry(2)];
        expect(getTopOverhang(entries)).toBe(entries[1]);
        expect(getTopOverhang([entry(1, false)])).toBeUndefined();
      });
    });
  });
});
