import { LoadingLine } from '@/components/skeleton';
import type { SpaceRow } from '@/lib/chat/spaces';
import {
  loadCodeCheckoutState,
  loadCodeEnvironment,
  loadCodeReadme,
  type CodeSpaceCore,
} from '@/lib/code/space-view';
import { CodeRepoStrip, EnvironmentCard } from './code-sections';
import ReadmeSection from './readme-section';

/**
 * why: each part of the page that crosses the network (the sandbox worker, the
 * git host) is a server component awaited inside its own Suspense boundary
 * (code/[spaceId]/page.tsx), so the page paints from the database first and
 * these arrive as they are answered.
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

/** why: the repository's name is known before the worker answers. */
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
