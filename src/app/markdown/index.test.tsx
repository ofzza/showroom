/**
 * Tests of Markdown rendering of documentation files
 */

import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FluentProvider, RendererProvider, SSRProvider, createDOMRenderer, renderToStyleElements, webLightTheme } from '@fluentui/react-components';
import type { DocumentationFile, LinkedFile } from '../../host/index.js';
import type { ShownShowcase } from '../host/index.js';
import { COLOURED_TOKEN_CLASSES, UNCOLOURED_TOKEN_CLASSES } from '../code/index.js';
import { scanMarkdown } from '../../markdown/index.js';
import { NarrowViewportContext, getNarrowViewport, prepareNarrowStyles } from '../layout/index.js';
import { HEADING_LINK_LABEL, Markdown, UNRESOLVED_LINK_TOOLTIP } from './index.js';

/**
 * Linked files the rendered documentation files link to
 */
const _LINKED_FILES: LinkedFile[] = [
  { path: 'docs/diagram.png', size: 70, text: false },
  { path: 'src/big.json', size: 2 * 1024 * 1024, text: false },
  { path: 'src/index.ts', size: 75, text: true },
];

/**
 * Renders a Markdown documentation file to HTML on the server
 * @param content Markdown content of the file
 * @param path Path of the file
 * @param showcases Its shown showcases; none by default
 * @returns The rendered HTML, without the empty comments React puts between adjacent text nodes
 */
function _render(content: string, path = 'docs/guide.md', showcases?: ShownShowcase[]): string {
  const file: DocumentationFile = { path, kind: 'other', extension: '.md', content };
  const documentation: DocumentationFile[] = [{ path: 'README.md', kind: 'readme', extension: '.md', content: '' }, file];
  return renderToString(
    <SSRProvider>
      <FluentProvider theme={webLightTheme}>
        <Markdown file={file} documentation={documentation} linkedFiles={_LINKED_FILES} showcases={showcases} />
      </FluentProvider>
    </SSRProvider>,
  ).replaceAll('<!-- -->', '');
}

describe('app/markdown', () => {
  // Tests the Markdown component by rendering hand-written Markdown to HTML with `react-dom/server`, and looking for the elements it should produce.

  it('Renders GitHub-flavoured Markdown', () => {
    const html = _render('Some **bold** text\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n\n~~gone~~');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<table>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('<del>gone</del>');
  });

  it('Gives headings GitHub-compatible ids', () => {
    const html = _render('# Getting started\n\n## Install & run\n\n## Install & run');
    expect(html).toContain('<h1 id="getting-started"');
    expect(html).toContain('<h2 id="install--run"');
    expect(html).toContain('<h2 id="install--run-1"');
  });

  it('Links every heading to itself, by its page and id, with a link icon before its text', () => {
    // See D938 (PLAN-P27-collapsed-inherited.md): the icon is a link to the heading's route, so it can be copied or opened in a new tab
    const html = _render('# Guide\n\n## Install\n\n## Install\n\n###### Deep', 'docs/guide.md');
    const headings = [...html.matchAll(/<(h[1-6]) id="([^"]*)"[^>]*><a ([^>]*)>(.*?)<\/a>([^<]*)<\/h[1-6]>/g)];
    expect(headings.map(([, level, id, , , text]) => [level, id, text])).toEqual([
      ['h1', 'guide', 'Guide'],
      ['h2', 'install', 'Install'],
      ['h2', 'install-1', 'Install'],
      ['h6', 'deep', 'Deep'],
    ]);
    headings.forEach(([, , id, attributes, icon]) => {
      expect(attributes).toContain(`href="#/docs/guide.md#${id}"`);
      expect(attributes).toContain(`aria-label="${HEADING_LINK_LABEL}"`);
      expect(icon).toMatch(/^<svg [^>]*aria-hidden="true"/);
    });
  });

  it("Hides a heading's link icon in the Narrow layout, at the breakpoint in force", () => {
    // The heading link's narrow rule follows the derived breakpoint too (D1319 in PLAN-P45-narrow-breakpoint.md); read in the CSS Griffel collects
    const file: DocumentationFile = { path: 'README.md', kind: 'readme', extension: '.md', content: '## Usage' };
    const css = (query: string): string => {
      const renderer = createDOMRenderer();
      renderToString(
        <RendererProvider renderer={renderer}>
          <SSRProvider>
            <FluentProvider theme={webLightTheme}>
              <NarrowViewportContext.Provider value={query}>
                <Markdown file={file} documentation={[file]} />
              </NarrowViewportContext.Provider>
            </FluentProvider>
          </SSRProvider>
        </RendererProvider>,
      );
      return renderToString(<>{renderToStyleElements(renderer)}</>);
    };
    expect(css(getNarrowViewport())).toMatch(/@media \(max-width: 767\.98px\)\{\.[\w-]+\{display:none;\}/);
    const derived = getNarrowViewport('calc(320px + 400px + 48px)');
    prepareNarrowStyles(derived);
    expect(css(derived)).toMatch(/@media \(max-width: calc\(calc\(320px \+ 400px \+ 48px\) - 0\.02px\)\)\{\.[\w-]+\{display:none;\}/);
  });

  it("Links the root README's headings to the home page's route", () => {
    const file: DocumentationFile = { path: 'README.md', kind: 'readme', extension: '.md', content: '## Usage' };
    const html = renderToString(
      <SSRProvider>
        <FluentProvider theme={webLightTheme}>
          <Markdown file={file} documentation={[file]} />
        </FluentProvider>
      </SSRProvider>,
    );
    expect(html).toMatch(/<h2 id="usage"[^>]*><a href="#\/#usage"/);
  });

  it('Gives headings the ids the Markdown scan gives them', () => {
    // check judges the navigation's anchors by the scan's ids, so they must be the ones rehype-slug renders
    const content = [
      '# The `showroom` [*command*](./cli.md) ![logo](./logo.png)<br> **line**',
      'Setext & _more_\n---',
      '## Usage',
      '## Usage',
      '### Ünïcode — dashes',
    ].join('\n\n');
    const ids = [..._render(content).matchAll(/<h[1-6] id="([^"]*)"/g)].map(([, id]) => id);
    expect(ids).toHaveLength(5);
    expect(ids).toEqual(scanMarkdown('docs/guide.md', content).headings.map(({ id }) => id));
  });

  it('Highlights fenced code blocks, but not inline code', () => {
    const html = _render('Run `npm test`.\n\n```ts\nconst answer: number = 42;\n```\n\n```bash\necho "hi"\n```\n\n```tsx\nconst a = <b />;\n```');
    expect(html).toContain('<code>npm test</code>');
    expect(html).toContain('class="hljs language-ts"');
    expect(html).toContain('<span class="hljs-keyword">const</span>');
    expect(html).toContain('<span class="hljs-number">42</span>');
    expect(html).toContain('class="hljs language-bash"');
    expect(html).toContain('<span class="hljs-string">&quot;hi&quot;</span>');
    expect(html).toContain('class="hljs language-tsx"');
  });

  it('Shows every code block with line numbers and a copy button, whatever its length', () => {
    const html = _render('```ts\nconst a = 1;\nconst b = 2;\n```\n\n```\none line\n```\n\nRun `npm test`.');
    expect(html).toMatch(/<div [^>]*aria-hidden="true"[^>]*><div>1<\/div><div>2<\/div><\/div>/);
    expect(html).toMatch(/<div [^>]*aria-hidden="true"[^>]*><div>1<\/div><\/div>/);
    expect(html.match(/aria-label="Copy code"/g)).toHaveLength(2);
    // Inline code is no code block
    expect(html).toContain('<code>npm test</code>');
  });

  it('Shows the code block of a virtual file with no showcase adapter as any other, with no caption', () => {
    // Included files name the files showcases use, in the code pane (D390, .workflow/SPEC-S10-presentation.md)
    const html = _render('```css showcase file=theme.css\nb { color: red; }\n```');
    expect(html).toMatch(/<div [^>]*aria-hidden="true"[^>]*><div>1<\/div><\/div>/);
    expect(html).toContain('class="hljs language-css"');
    expect(html).not.toContain('theme.css');
  });

  it('Colours every token class highlight.js emits', () => {
    // A class left out is shown in the code block's own colour: README.md's `md` examples are a single `hljs-code` token, and once weren't coloured
    const samples = [
      ['md', '# Title\n\n- *item* **bold** [link](x)\n\n> quote\n\n```html\n<b>x</b>\n```\n\n`code`'],
      ['ts', 'class A extends B { m(p: number): string { return `${p}\\n` + /re/.source; } } // c\nconst f = (x) => x >= 1 && this;'],
      ['html', '<!doctype html>\n<a href="x" class="y">t &amp;</a>'],
      ['css', '@media (x) { a:hover, #id .c[data-x="1"] { color: #fff !important; width: 1px; } }'],
      ['json', '{ "a": [1, true, null, "s"] }'],
      ['bash', '#!/bin/sh\nexport A="$B" && echo $(ls) # c'],
      ['diff', '--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y'],
      // C#, for the cs showcase adapter (PLAN-P20 D790 C23): its directives, attributes, generics, interpolated and verbatim strings
      [
        'cs',
        '#:project ../src/Numbers\n#nullable enable\nusing System;\nnamespace N;\n[Obsolete("x")]\npublic record R<T>(int A) where T : class { public string S => $"{A:N0}" + @"\\p"; } // c\n/// <summary>d</summary>\nvar x = 1.5m; char c = \'a\'; bool b = x is > 1 and < 2;',
      ],
    ];
    const html = samples.map(([language, code]) => _render(`\`\`\`${language}\n${code}\n\`\`\``)).join('');
    const emitted = new Set([...html.matchAll(/class="(hljs-[\w-]+)/g)].map((match) => match[1]!));
    expect(emitted).toContain('hljs-code');
    expect([...emitted].filter((name) => !COLOURED_TOKEN_CLASSES.includes(name) && !UNCOLOURED_TOKEN_CLASSES.includes(name))).toEqual([]);
  });

  it('Links documentation files to their routes, and absolute URLs to a new tab', () => {
    const html = _render('[Home](../README.md) [Install](#install) [Site](https://example.com)');
    expect(html).toMatch(/<a [^>]*href="#\/"[^>]*>Home<\/a>/);
    expect(html).toMatch(/<a [^>]*href="#\/docs\/guide.md#install"[^>]*>Install<\/a>/);
    expect(html).toMatch(/<a [^>]*href="https:\/\/example.com"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>Site<\/a>/);
  });

  it('Links text linked files to their copies, opened in the showcase sidebar on click, and other linked files to a new tab', () => {
    const html = _render('[code](../src/index.ts#L2) [big](../src/big.json) [diagram](diagram.png)');
    // The showcase sidebar opens on click, which needs effects; the link still names the copy, for the browser's own "open in a new tab"
    // The icon is before the text, inside the link (D516, .workflow/SPEC-S12-showcase-views.md)
    expect(html).toMatch(/<a [^>]*href="files\/src\/index.ts"[^>]*><svg [^>]*aria-hidden="true"[^>]*>.*?<\/svg>code<\/a>/);
    expect(html).not.toMatch(/<a [^>]*href="files\/src\/index.ts"[^>]*target=/);
    expect(html).toMatch(/<a [^>]*href="files\/src\/big.json"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*><svg [^>]*>.*?<\/svg>big<\/a>/);
    expect(html).toMatch(/<a [^>]*href="files\/docs\/diagram.png"[^>]*target="_blank"[^>]*><svg [^>]*>.*?<\/svg>diagram<\/a>/);
  });

  it('Marks links to linked files with a "code" icon, and no other link or image', () => {
    const html = _render('[code](../src/index.ts) [Home](../README.md) [Site](https://example.com) ![A diagram](./diagram.png)');
    expect(html.match(/<svg /g)).toHaveLength(1);
    expect(html).toMatch(/<svg [^>]*data-link-icon="file"[^>]*>.*?<\/svg>code</);
  });

  it('Links a linked showcase shown inline to its entry point, marked with a "play" icon, opening it in the showcase sidebar on click', () => {
    // No showcase frame is placed for it (D513, .workflow/SPEC-S12-showcase-views.md): its link opens it, even when its entry point isn't text
    for (const href of ['../src/index.ts', '../src/big.json']) {
      const content = `See [the demo](${href} "showcase") here.`;
      const showcase: ShownShowcase = {
        id: 'docs/guide.md#1',
        documentation: 'docs/guide.md',
        offset: content.indexOf('[the demo]'),
        display: 'inline',
        views: ['demo'],
        markdown: '',
        entryTab: 0,
        checks: [],
        issues: [],
        buildMark: true,
        tabs: [],
        url: 'showcases/docs/guide.md/1/index.html?hash=0123abcd',
      };
      const html = _render(content, 'docs/guide.md', [showcase]);
      expect(html).toMatch(/<a [^>]*href="files\/src\/[^"]+"[^>]*><svg [^>]*data-link-icon="showcase"[^>]*>.*?<\/svg>the demo<\/a>/);
      expect(html).not.toMatch(/<a [^>]*href="files\/src\/[^"]+"[^>]*target=/);
      expect(html).not.toContain('<iframe');
    }
  });

  it('Shows links to anything else as plain text', () => {
    const html = _render('See [the missing code](../src/missing.ts), [a folder](../src/).');
    expect(html).not.toContain('../src/missing.ts');
    expect(html).toMatch(/<span [^>]*tabindex="0"[^>]*>the missing code<\/span>/);
    expect(html).toMatch(/<span [^>]*tabindex="0"[^>]*>a folder<\/span>/);
    // The tooltip itself only appears on hover or focus, through a portal, so only its trigger is rendered here
    expect(UNRESOLVED_LINK_TOOLTIP).toBe('Not in the showroom');
  });

  it('Shows relative images from their linked files, absolute ones as they are, and any other as its alt text', () => {
    const html = _render('![A diagram](./diagram.png) ![A badge](https://example.com/badge.svg) ![A photo](./photo.jpg)');
    expect(html).toContain('<img src="files/docs/diagram.png" alt="A diagram"/>');
    expect(html).toContain('<img src="https://example.com/badge.svg" alt="A badge"/>');
    expect(html).not.toContain('photo.jpg');
    expect(html).toContain('<span>A photo</span>');
  });

  it('Leaves out raw HTML, keeping the Markdown around it', () => {
    const html = _render('<div align="center">\n\n**Inside**\n\n</div>\n\n<script>alert(1)</script>\n\nAfter <b>tag</b>');
    expect(html).not.toContain('<div align');
    expect(html).not.toContain('script');
    expect(html).not.toContain('&lt;');
    expect(html).toContain('<strong>Inside</strong>');
    expect(html).toContain('After tag');
  });

  it('Drops unsafe link targets', () => {
    const html = _render('[Click](javascript:alert(1))');
    expect(html).not.toContain('javascript:');
  });
  describe('Embedded pages', () => {
    // An embedding page rendered on the server with hand-written documentation files and embeds, as check gives them (D1298, D1300, D1302, D1308
    // in PLAN-P44-embedded-pages.md).

    const fence = '```html showcase\n<p>A</p>\n```';
    const partA = [
      '# Part A',
      '## Install',
      'See [installing](#install), [again](./a.md#install), [the page](./a.md), [B](b.md) and [nested](./b.md "embed").',
      '![A diagram](../diagram.png)',
      fence,
    ].join('\n\n');
    const any = '# Any\n\n[Part A](./parts/a.md "embed")\n\nBetween the parts.\n\n[License](../LICENSE "embed")\n';
    const file = (path: string, content: string, extra: Partial<DocumentationFile> = {}): DocumentationFile => ({
      path,
      kind: 'other',
      extension: path.includes('.') ? path.slice(path.lastIndexOf('.')) : '',
      content,
      ...extra,
    });
    const page = file('docs/any.md', any, {
      embeds: [
        { path: 'docs/parts/a.md', line: 3, offset: any.indexOf('[Part A]') },
        { path: 'LICENSE', line: 7, offset: any.indexOf('[License]') },
      ],
    });
    const documentation = [
      file('LICENSE', 'MIT License', { kind: 'license' }),
      page,
      file('docs/parts/a.md', partA, { embeds: [{ path: 'docs/parts/b.md', line: 5, offset: partA.indexOf('[nested]') }] }),
      file('docs/parts/b.md', '# Part B'),
    ];
    const showcase: ShownShowcase = {
      id: 'docs/parts/a.md#1',
      documentation: 'docs/parts/a.md',
      offset: partA.indexOf(fence),
      display: 'block',
      views: ['demo'],
      markdown: fence,
      entryTab: 0,
      checks: [],
      issues: [],
      buildMark: true,
      tabs: [],
      url: 'showcases/docs/parts/a.md/1/index.html?hash=0123abcd',
    };
    const render = (embedding = page): string =>
      renderToString(
        <SSRProvider>
          <FluentProvider theme={webLightTheme}>
            <Markdown file={embedding} documentation={documentation} linkedFiles={_LINKED_FILES} showcases={[showcase]} />
          </FluentProvider>
        </SSRProvider>,
      ).replaceAll('<!-- -->', '');

    it("Shows each embedded page in place of its link's paragraph, a Markdown one as Markdown and any other as plain text", () => {
      const html = render();
      expect(html).not.toContain('>Part A</a>');
      expect(html).not.toContain('>License</a>');
      const order = ['<h1 id="any"', 'data-embedded-page="docs/parts/a.md"', 'Between the parts.', 'data-embedded-page="LICENSE"'];
      expect(order.map((text) => html.indexOf(text))).toEqual(order.map((text) => html.indexOf(text)).sort((a, b) => a - b));
      expect(html).toMatch(/data-embedded-page="LICENSE"><pre [^>]*>MIT License<\/pre>/);
    });

    it("Prefixes an embedded page's heading ids, as check does, and links them to the page embedding it", () => {
      const html = render();
      const ids = [...html.matchAll(/<h[1-6] id="([^"]*)"[^>]*><a href="([^"]*)"/g)].map(([, id, href]) => [id, href]);
      expect(ids).toEqual([
        ['any', '#/docs/any.md#any'],
        ['embed-docs-parts-a-md-part-a', '#/docs/any.md#embed-docs-parts-a-md-part-a'],
        ['embed-docs-parts-a-md-install', '#/docs/any.md#embed-docs-parts-a-md-install'],
      ]);
      expect(ids.slice(1).map(([id]) => id)).toEqual(scanMarkdown('docs/parts/a.md', partA).headings.map(({ id }) => `embed-docs-parts-a-md-${id}`));
    });

    it("Keeps an embedded page's links to its own headings on the page, opens its other links as on its own page, and leaves its embeds as links", () => {
      const html = render();
      const href = (text: string) => new RegExp(`<a [^>]*href="([^"]*)"[^>]*>${text}</a>`).exec(html)?.[1];
      expect(href('installing')).toBe('#/docs/any.md#embed-docs-parts-a-md-install');
      expect(href('again')).toBe('#/docs/any.md#embed-docs-parts-a-md-install');
      expect(href('the page')).toBe('#/docs/parts/a.md');
      expect(href('B')).toBe('#/docs/parts/b.md');
      // No nesting (D1280 in .workflow/SPEC-S25-embedded-pages.md)
      expect(href('nested')).toBe('#/docs/parts/b.md');
      expect(html).not.toContain('data-embedded-page="docs/parts/b.md"');
    });

    it("Shows an embedded page's images and showcases, resolved from its own folder", () => {
      const html = render();
      expect(html).toContain('<img src="files/docs/diagram.png" alt="A diagram"/>');
      expect(html).toContain('src="showcases/docs/parts/a.md/1/index.html?hash=0123abcd');
    });

    it('Shows an embedded page on its own page with its own ids, its embeds embedded', () => {
      const html = render(documentation[2]);
      expect(html).toContain('<h2 id="install"');
      expect(html).toContain('data-embedded-page="docs/parts/b.md"');
      expect(html).toContain('<h1 id="embed-docs-parts-b-md-part-b"');
    });
  });
});
