import { LoadingLine } from '@/components/skeleton';
import type { SpaceRow } from '@/lib/chat/spaces';
import {
  loadCodeCheckoutState,
  loadCodeEnvironment,
  loadCodePipelineRuns,
  loadCodeReadme,
  type CodeSpaceCore,
} from '@/lib/code/space-view';
import { CodeRepoStrip, EnvironmentCard } from './code-sections';
import ReadmeSection from './readme-section';
import PipelineRuns from './pipeline-runs';
import type { PipelineHost } from './pipeline-runs.model';

/**
 * The parts of a code space's page that cross the network — the clone
 * as the sandbox worker has it, the environment's names from the same
 * worker, the README and the pipeline runs from the repository's git
 * host — as server
 * components of their own, each awaited inside its own Suspense
 * boundary (code/[spaceId]/page.tsx) so the page paints from the
 * database first and these arrive as they are answered. Each renders
 * the same client component the page always showed, with the data as
 * its props.
 */

export async function CheckoutStrip({ spaceId, core }: { spaceId: string; core: CodeSpaceCore }) {
  const checkout = await loadCodeCheckoutState(core.space);
  return (
    <CodeRepoStrip
      spaceId={spaceId}
      code={{
        ...checkout,
        repoFullName: core.repoFullName,
        repoProvider: core.repoProvider,
        enabled: core.enabled,
      }}
    />
  );
}

/** The strip while the worker answers: the repository's name is known already. */
export function CheckoutStripSkeleton({ repoFullName }: { repoFullName: string }) {
  return (
    <section
      className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-2 dark:border-gray-800 dark:bg-gray-900/40"
      data-testid="code-repo-strip"
      aria-busy="true"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="text-sm font-semibold">Repository</h2>
        <span className="font-mono text-sm">{repoFullName}</span>
      </div>
      <LoadingLine size="xs" className="mt-1" label="Checking the checkout…" />
    </section>
  );
}

export async function Environment({
  spaceId,
  space,
  enabled,
  canEdit,
  envProblems,
}: {
  spaceId: string;
  space: SpaceRow;
  enabled: boolean;
  canEdit: boolean;
  envProblems: string[];
}) {
  const env = await loadCodeEnvironment(space);
  return (
    <EnvironmentCard
      spaceId={spaceId}
      env={env}
      enabled={enabled}
      canEdit={canEdit}
      envProblems={envProblems}
    />
  );
}

export async function Readme({ viewerSubject, space }: { viewerSubject: string; space: SpaceRow }) {
  const readme = await loadCodeReadme(viewerSubject, space);
  return <ReadmeSection readme={readme} />;
}

/** The Actions or Pipelines tab: the repository's newest runs, with the viewer's own access. */
export async function PipelineRunsIsland({
  viewerSubject,
  space,
  host,
}: {
  viewerSubject: string;
  space: SpaceRow & { repo: NonNullable<SpaceRow['repo']> };
  host: PipelineHost;
}) {
  const { runs, error, readAt } = await loadCodePipelineRuns(viewerSubject, space);
  return (
    <PipelineRuns
      spaceId={space.id}
      host={host}
      repoFullName={space.repo.fullName}
      runs={runs}
      error={error}
      readAt={readAt}
    />
  );
}
