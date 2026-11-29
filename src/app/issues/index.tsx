/**
 * The issues bar: the current issues of the host repository being served (the check's errors and warnings, and the showcases' build errors), in a
 * collapsible message bar at the top of the page, kept in view while the page scrolls, led by a line while a run is in progress; `serve` only, as
 * `build` stops on errors
 */

import { useEffect, useState, type ReactNode } from 'react';
import { Button, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle, Spinner, makeStyles, tokens } from '@fluentui/react-components';
import type { CheckIssue } from '../../cli/check/index.js';

// #region Issues bar

/**
 * Stacking level of the issues bar, kept in view over the page: above a showcase block raised for its overlays (1, or 2 for the latest), a code
 * block's sticky header (1) and copy button (2), and the showcase sidebar's sticky header bar (3)
 */
export const ISSUES_BAR_LEVEL = 4;

/**
 * Maximum height of the issues bar's list, which scrolls within it beyond, so the bar kept in view never covers more than a third of the viewport
 */
export const ISSUES_LIST_MAX_HEIGHT = '33vh';

/**
 * Styles of the issues bar: sticky, so it takes its own space at the page's top, and stays at the viewport's top while the page scrolls
 */
const _useStyles = makeStyles({
  bar: { position: 'sticky', top: '0', zIndex: ISSUES_BAR_LEVEL, marginBottom: tokens.spacingVerticalL },
  list: {
    margin: `${tokens.spacingVerticalXS} 0 0`,
    paddingLeft: tokens.spacingHorizontalL,
    maxHeight: ISSUES_LIST_MAX_HEIGHT,
    overflowY: 'auto',
  },
  location: { fontFamily: tokens.fontFamilyMonospace },
  running: { display: 'flex', alignItems: 'center', columnGap: tokens.spacingHorizontalS },
});

/**
 * Time a run must be in progress before the issues bar shows it, in milliseconds, so a quick run doesn't flash it on every save
 */
export const RUN_SHOWN_DELAY_MS = 500;

/**
 * Text of the issues bar's line while a run is in progress
 */
export const RUN_LINE = 'Updating after a change…';

/**
 * Represents a run in progress, as the page knows it
 */
export interface RunInProgress {
  /**
   * When the page learned of it, in milliseconds since the epoch
   */
  since: number;
}

/**
 * Checks if the issues bar shows the run in progress: once it has been for RUN_SHOWN_DELAY_MS
 * @param running The run in progress, if any
 * @param now The time now, in milliseconds since the epoch
 * @returns True if it is shown
 */
export function isRunShown(running: RunInProgress | undefined, now: number): boolean {
  return running !== undefined && now - running.since >= RUN_SHOWN_DELAY_MS;
}

/**
 * Gets the issues bar's title: the number of errors and of warnings
 * @param issues The issues
 * @returns E.g. `2 errors, 1 warning`
 */
export function getIssuesTitle(issues: readonly CheckIssue[]): string {
  const count = (severity: CheckIssue['severity'], name: string) => {
    const n = issues.filter((issue) => issue.severity === severity).length;
    return n ? [`${n} ${name}${n === 1 ? '' : 's'}`] : [];
  };
  return [...count('error', 'error'), ...count('warning', 'warning')].join(', ');
}

/**
 * Gets an issue's location: its file, and its line if it has one
 * @param issue The issue
 * @returns E.g. `docs/guide.md:12`, or undefined if the issue has no file
 */
export function getIssueLocation(issue: CheckIssue): string | undefined {
  return issue.path ? `${issue.path}${issue.line !== undefined ? `:${issue.line}` : ''}` : undefined;
}

/**
 * Represents the properties of the issues bar
 */
export interface IssuesBarProps {
  /**
   * The current issues
   */
  issues: CheckIssue[];
  /**
   * The run in progress, if any
   */
  running?: RunInProgress;
}

/**
 * Renders the issues bar, kept in view at the viewport's top while the page scrolls: an error bar if any issue is an error, otherwise a warning bar,
 * titled with their numbers, listing every issue with its file and line when expanded (at first), the list scrolling within it past a third of the
 * viewport's height. Once a run has been in progress for RUN_SHOWN_DELAY_MS, a line with a spinner leads it, and the issues
 * stay listed as they are (the last run's); without issues, it is an info bar holding that line alone. Nothing without issues or a run shown.
 * @param props Properties of the component
 * @returns The issues bar
 */
export function IssuesBar({ issues, running }: IssuesBarProps): ReactNode {
  const styles = _useStyles();
  const [expanded, setExpanded] = useState(true);
  // The time now, read on render, and again once the run's delay passes
  const [now, setNow] = useState(() => Date.now());
  const shown = isRunShown(running, now);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, running.since + RUN_SHOWN_DELAY_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [running]);
  const line = shown ? (
    <div className={styles.running} role="status">
      <Spinner size="extra-tiny" />
      {RUN_LINE}
    </div>
  ) : null;
  if (!issues.length) {
    return line ? (
      <MessageBar className={styles.bar} intent="info" layout="multiline">
        <MessageBarBody>{line}</MessageBarBody>
      </MessageBar>
    ) : null;
  }
  return (
    <MessageBar className={styles.bar} intent={issues.some((issue) => issue.severity === 'error') ? 'error' : 'warning'} layout="multiline">
      <MessageBarBody>
        {line}
        <MessageBarTitle>{getIssuesTitle(issues)}</MessageBarTitle>
        {expanded ? (
          <ul className={styles.list}>
            {issues.map((issue, index) => {
              const location = getIssueLocation(issue);
              return (
                <li key={index}>
                  {location ? <span className={styles.location}>{location}: </span> : null}
                  {issue.message}
                </li>
              );
            })}
          </ul>
        ) : null}
      </MessageBarBody>
      <MessageBarActions>
        <Button appearance="transparent" size="small" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Hide' : 'Show'}
        </Button>
      </MessageBarActions>
    </MessageBar>
  );
}

// #endregion
