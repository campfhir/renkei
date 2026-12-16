import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { loadCodeSpaceCore } from '@/lib/code/space-view';
import { loadLocalCodeSpaceCore } from '@/lib/code/local/space-view';
import { MACHINE_SEEN_WITHIN_MS } from '@/lib/code/local/machine';
import { lastWatchedMachine } from '@/lib/code/local/files-watch';
import SpaceView from '../../chat/_components/space-view';
import { CodeRail, EnvironmentCardSkeleton } from '../_components/code-sections';
import {
  CheckoutStrip,
  CheckoutStripSkeleton,
  Environment,
  Readme,
} from '../_components/code-islands';
import ReadmeSection from '../_components/readme-section';
import LocalStrip from '../_components/local-strip';
import LocalFiles from '../_components/local-files';
import { DEFAULT_CODE_INSTRUCTIONS } from '@/lib/code/default-instructions';

/**
 * why: the page paints as soon as the database has answered (the space, its
 * chats, its spend). The three parts that cross the network stream in behind
 * Suspense boundaries of their own (code-islands.tsx): the checkout's state and
 * the environment's names from the sandbox worker, the README from the git
 * host. A slow worker or host no longer holds the whole page.
 */
export default async function CodeSpacePage({
  params,
  searchParams,
}: {
  params: Promise<{ spaceId: string }>;
  searchParams: Promise<{ envProblems?: string }>;
}) {
  const { spaceId } = await params;
  const { envProblems } = await searchParams;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/code/${spaceId}`));
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) notFound();
  const local = await loadLocalCodeSpaceCore(session.subject, spaceId, access);
  if (local) {
    const machine = await lastWatchedMachine(
      spaceId,
      session.subject,
      new Date(Date.now() - MACHINE_SEEN_WITHIN_MS)
    );
    return (
      <SpaceView
        key={spaceId}
        initial={local.view}
        variant="code"
        local
        usage={local.usage}
        strip={<LocalStrip key="strip" spaceId={spaceId} machine={machine} />}
        files={<LocalFiles key="files" spaceId={spaceId} machine={machine} />}
      />
    );
  }
  const core = await loadCodeSpaceCore(session.subject, spaceId, access);
  if (!core) notFound();
  const canEdit = core.view.role !== 'viewer';
  // vendor: React checks server-made elements it finds among siblings on the
  // client the way it checks a list, and a key is what satisfies it.
  return (
    <SpaceView
      key={spaceId}
      initial={core.view}
      variant="code"
      defaultInstructions={DEFAULT_CODE_INSTRUCTIONS}
      readme={
        <Suspense key="readme" fallback={<ReadmeSection readme={null} loading />}>
          <Readme viewerSubject={session.subject} space={core.space} />
        </Suspense>
      }
      usage={core.usage}
      download={{ repoFullName: core.repoFullName }}
      strip={
        <Suspense key="strip" fallback={<CheckoutStripSkeleton repoFullName={core.repoFullName} />}>
          <CheckoutStrip spaceId={spaceId} core={core} />
        </Suspense>
      }
      rail={
        <CodeRail
          key="rail"
          spaceId={spaceId}
          code={{ repoProvider: core.repoProvider, branch: core.branch, enabled: core.enabled }}
          environment={
            <Suspense fallback={<EnvironmentCardSkeleton />}>
              <Environment
                spaceId={spaceId}
                space={core.space}
                enabled={core.enabled}
                canEdit={canEdit}
                envProblems={envProblems ? envProblems.split('\n').filter(Boolean) : []}
              />
            </Suspense>
          }
        />
      }
    />
  );
}
