/**
 * Tests of the entry point's public API
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import * as api from './index.js';
import * as buildCache from './build-cache/index.js';
import * as frame from './frame/index.js';
import * as showcases from './showcases/index.js';
import type {
  CheckIssue,
  CheckOptions,
  CheckResult,
  Configuration,
  DocumentationEmbed,
  DocumentationFile,
  HostInformation,
  LinkedFile,
  ProjectConfiguration,
  ProjectInformation,
  Showcase,
  ShowcaseAdapter,
  ShowcaseBuildRequest,
  ShowcaseBuildResult,
  ShowcaseCheckContext,
  ShowcaseExcerpt,
  ShowcaseProject,
  ShowcaseConsoleLine,
  ShowcaseHostCopy,
  ShowcaseHostCopyContent,
  ShowcaseRecording,
  ShowcaseRun,
  ShowcaseRunOptions,
  ShowcaseSourceView,
  ShowcaseValidation,
  ShowcaseView,
  ShowcaseViewName,
  TrustRequest,
  StackAdapter,
  VirtualFile,
} from './index.js';

describe('index', () => {
  // Tests that the entry point re-exports every module's public API: its runtime values through `expect`, and its types through `expectTypeOf`,
  // which the `unit` project's typecheck pass verifies at compile time.

  it('Exports the runtime API', () => {
    expect(Object.keys(api).sort()).toEqual([
      'BUILT_IN_DOCUMENTATION',
      'CACHE_USAGE',
      'CONFIGURATION_FILE_NAME',
      'DEFAULT_OUT_DIR',
      'DotNetStackAdapter',
      'TypeScriptStackAdapter',
      'USAGE',
      'check',
      'getStackAdapter',
      'getStackAdapterNames',
      'main',
      'readConfiguration',
      'validateConfiguration',
    ]);
  });

  it('Never re-exports the showcase builds, the build cache or the frame script', () => {
    // All are internal (see AGENTS.md › Exports); the exact list above already leaves them out, this names them
    const names = [...Object.keys(showcases), ...Object.keys(buildCache), ...Object.keys(frame)];
    expect(names.filter((name) => name in api)).toEqual([]);
  });

  it('Exports the types', () => {
    expectTypeOf<Awaited<ReturnType<typeof api.check>>>().toEqualTypeOf<CheckResult>();
    expectTypeOf<Parameters<typeof api.check>[1]>().toEqualTypeOf<CheckOptions | undefined>();
    expectTypeOf<CheckOptions['outDir']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<CheckOptions['showcases']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<CheckResult['host']>().toEqualTypeOf<HostInformation | undefined>();
    expectTypeOf<DocumentationFile['embeds']>().toEqualTypeOf<DocumentationEmbed[] | undefined>();
    expectTypeOf<Configuration['stack']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<api.TypeScriptStackAdapter>().toExtend<StackAdapter>();
    expectTypeOf<api.DotNetStackAdapter>().toExtend<StackAdapter>();
    // project is an object only, its fields overriding the stack adapter's, and showcase adapters get the merged project (D879, D882, D884)
    expectTypeOf<Configuration['project']>().toEqualTypeOf<ProjectConfiguration | undefined>();
    expectTypeOf<ProjectConfiguration['name']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<ProjectConfiguration['ignore']>().toEqualTypeOf<string[] | null | undefined>();
    expectTypeOf<ShowcaseBuildRequest['project']>().toEqualTypeOf<ShowcaseProject>();
    expectTypeOf<ShowcaseCheckContext['project']>().toEqualTypeOf<ShowcaseProject>();
    expectTypeOf<ShowcaseProject>().toExtend<ProjectInformation>();
    // The views: a source view names its file and excerpt, and what holds views by name alone holds names (D975)
    expectTypeOf<Showcase['views']>().toEqualTypeOf<ShowcaseView[]>();
    expectTypeOf<Extract<ShowcaseView, object>>().toEqualTypeOf<ShowcaseSourceView>();
    expectTypeOf<ShowcaseSourceView['excerpt']>().toEqualTypeOf<ShowcaseExcerpt | undefined>();
    expectTypeOf<ShowcaseAdapter['defaultViews']>().toEqualTypeOf<readonly ShowcaseViewName[] | undefined>();
    expectTypeOf<Configuration['showcaseViews']>().toEqualTypeOf<Record<string, ShowcaseViewName | ShowcaseViewName[]> | undefined>();
    expectTypeOf<ShowcaseProject['path']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ShowcaseProject['ignore']>().toEqualTypeOf<string[]>();
    expectTypeOf<Parameters<StackAdapter['readProject']>[1]>().toEqualTypeOf<string | undefined>();
    // The project file may give no name, which showroom.json's project can (D883, D892)
    expectTypeOf<Awaited<ReturnType<StackAdapter['readProject']>>>().toEqualTypeOf<Partial<ProjectInformation>>();
    expectTypeOf<StackAdapter['defaultProject']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<CheckIssue['line']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<Configuration['customShowcaseAdapters']>().toEqualTypeOf<Record<string, string> | undefined>();
    expectTypeOf<Configuration['overlay']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<Showcase['overlay']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<HostInformation['showcases']>().toEqualTypeOf<Showcase[]>();
    expectTypeOf<HostInformation['virtualFiles']>().toEqualTypeOf<VirtualFile[]>();
    expectTypeOf<HostInformation['linkedFiles']>().toEqualTypeOf<LinkedFile[]>();
    expectTypeOf<ReturnType<ShowcaseAdapter['validate']>>().toEqualTypeOf<ShowcaseValidation | Promise<ShowcaseValidation>>();
    expectTypeOf<Parameters<ShowcaseAdapter['build']>[0]>().toEqualTypeOf<ShowcaseBuildRequest>();
    expectTypeOf<Awaited<ReturnType<ShowcaseAdapter['build']>>>().toEqualTypeOf<ShowcaseBuildResult>();
    // Recorded showcases (PLAN-P20 D768)
    expectTypeOf<ShowcaseBuildResult['recording']>().toEqualTypeOf<ShowcaseRecording | undefined>();
    expectTypeOf<ShowcaseRecording['lines']>().toEqualTypeOf<ShowcaseConsoleLine[]>();
    expectTypeOf<ShowcaseBuildRequest['hostCopy']>().toEqualTypeOf<ShowcaseHostCopy | undefined>();
    expectTypeOf<Awaited<ReturnType<ShowcaseHostCopy['run']>>>().toEqualTypeOf<ShowcaseRun>();
    expectTypeOf<Parameters<ShowcaseHostCopy['run']>[2]>().toEqualTypeOf<ShowcaseRunOptions>();
    expectTypeOf<ShowcaseAdapter['hostCopy']>().toEqualTypeOf<ShowcaseHostCopyContent | undefined>();
    expectTypeOf<Parameters<NonNullable<ShowcaseAdapter['check']>>[2]>().toEqualTypeOf<ShowcaseCheckContext>();
    expectTypeOf<CheckOptions['passEnv']>().toEqualTypeOf<string[] | undefined>();
    expectTypeOf<TrustRequest['recorded']>().toEqualTypeOf<number>();
  });
});
