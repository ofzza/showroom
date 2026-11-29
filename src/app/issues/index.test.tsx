/**
 * Tests of the issues bar
 */

import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { FluentProvider, RendererProvider, SSRProvider, createDOMRenderer, renderToStyleElements, webLightTheme } from '@fluentui/react-components';
import type { CheckIssue } from '../../cli/check/index.js';
import {
  ISSUES_BAR_LEVEL,
  ISSUES_LIST_MAX_HEIGHT,
  IssuesBar,
  RUN_LINE,
  RUN_SHOWN_DELAY_MS,
  getIssueLocation,
  getIssuesTitle,
  isRunShown,
  type RunInProgress,
} from './index.js';

/**
 * Renders the issues bar to HTML on the server
 * @param issues The issues
 * @param running The run in progress, if any
 * @returns The rendered HTML, without the empty comments React puts between adjacent text nodes
 */
function _render(issues: CheckIssue[], running?: RunInProgress): string {
  return renderToString(
    <SSRProvider>
      <FluentProvider theme={webLightTheme}>
        <IssuesBar issues={issues} running={running} />
      </FluentProvider>
    </SSRProvider>,
  ).replaceAll('<!-- -->', '');
}

describe('app/issues', () => {
  // Tests the issues bar rendered to HTML on the server (expanded, as it starts; collapsing needs a DOM), and its title and locations; a run in
  // progress is given with a start long enough ago, or just now, as no timer runs there.

  const error: CheckIssue = { severity: 'error', message: 'Showcase README.md#1 (README.md:5): Broke <here>', path: 'README.md', line: 7 };
  const warning: CheckIssue = { severity: 'warning', message: 'Several readme files', path: 'docs' };

  it('Renders nothing without issues', () => {
    expect(_render([])).not.toContain('fui-MessageBar');
  });

  it('Lists every issue with its file and line, escaped', () => {
    const html = _render([error, warning, { severity: 'warning', message: 'No file' }]);
    expect(html).toContain('README.md:7: </span>Showcase README.md#1 (README.md:5): Broke &lt;here&gt;');
    expect(html).toContain('docs: </span>Several readme files');
    expect(html).toContain('<li>No file</li>');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('>Hide<');
  });

  it('Leads with a line and a spinner once a run has been in progress for its delay, keeping the issues as they are', () => {
    const long = { since: Date.now() - RUN_SHOWN_DELAY_MS - 1000 };
    const alone = _render([], long);
    expect(alone).toContain('fui-MessageBar');
    expect(alone).toContain('fui-Spinner');
    expect(alone).toContain(`role="status"`);
    expect(alone).toContain(RUN_LINE);
    const icon = (html: string) => /<path d="([^"]*)"/.exec(html)?.[1];
    expect(icon(alone)).not.toBe(icon(_render([warning])));
    expect(icon(alone)).not.toBe(icon(_render([error])));
    const listed = _render([error], long);
    expect(listed.indexOf(RUN_LINE)).toBeLessThan(listed.indexOf('1 error'));
    expect(listed).toContain('Broke &lt;here&gt;');
  });

  it('Shows no run line before its delay', () => {
    // A quick run would otherwise flash the bar on every save (D1004)
    expect(_render([], { since: Date.now() + 60_000 })).not.toContain('fui-MessageBar');
    expect(_render([warning], { since: Date.now() + 60_000 })).not.toContain(RUN_LINE);
    expect(isRunShown(undefined, 10_000)).toBe(false);
    expect(isRunShown({ since: 10_000 }, 10_000 + RUN_SHOWN_DELAY_MS - 1)).toBe(false);
    expect(isRunShown({ since: 10_000 }, 10_000 + RUN_SHOWN_DELAY_MS)).toBe(true);
  });

  it('Stays in view at the top while the page scrolls, over raised showcase blocks, its list capped to scroll within it', () => {
    // A run in progress or an issue would otherwise be missed on a page scrolled down; Griffel's server renderer collects the bar's CSS, as the
    // server-side rendering alone carries only class names
    const renderer = createDOMRenderer();
    renderToString(
      <RendererProvider renderer={renderer}>
        <SSRProvider>
          <FluentProvider theme={webLightTheme}>
            <IssuesBar issues={[error]} running={{ since: 0 }} />
          </FluentProvider>
        </SSRProvider>
      </RendererProvider>,
    );
    const css = renderToString(<>{renderToStyleElements(renderer)}</>);
    expect(css).toContain('position:sticky');
    expect(css).toContain(`z-index:${ISSUES_BAR_LEVEL}`);
    expect(css).toContain(`max-height:${ISSUES_LIST_MAX_HEIGHT}`);
    expect(css).toContain('overflow-y:auto');
    // A showcase block raised for its overlays goes up to level 2, the showcase sidebar's sticky header bar to 3
    expect(ISSUES_BAR_LEVEL).toBeGreaterThan(3);
  });

  it('Is an error bar with any error, otherwise a warning bar', () => {
    // The intent only shows in the bar's icon
    const icon = (issues: CheckIssue[]) => /<path d="([^"]*)"/.exec(_render(issues))?.[1];
    expect(icon([warning, error])).toBe(icon([error]));
    expect(icon([warning])).not.toBe(icon([error]));
  });

  it('Titles the bar with the number of errors and warnings', () => {
    expect(getIssuesTitle([error])).toBe('1 error');
    expect(getIssuesTitle([error, error, warning])).toBe('2 errors, 1 warning');
    expect(getIssuesTitle([warning, warning])).toBe('2 warnings');
    expect(getIssuesTitle([])).toBe('');
  });

  it("Gets an issue's location", () => {
    expect(getIssueLocation(error)).toBe('README.md:7');
    expect(getIssueLocation(warning)).toBe('docs');
    expect(getIssueLocation({ severity: 'error', message: 'x', path: 'a.md', line: 0 })).toBe('a.md:0');
    expect(getIssueLocation({ severity: 'error', message: 'x' })).toBeUndefined();
  });
});
