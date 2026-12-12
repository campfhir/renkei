import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import PullsPage from '../../_components/pulls-page';

/**
 * A code space's open pull requests, on a page of its own so the
 * space page stays a summary — works for either host, through
 * lib/code/repo-host.ts.
 */
export default async function CodeSpacePullsPage({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}) {
  const { spaceId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/code/${spaceId}/pulls`));
  const access = await resolveResourceAccess(session.subject, 'space', spaceId);
  if (!access) notFound();
  const space = await getSpaceRow(spaceId);
  if (!space || space.kind !== 'code' || !space.repo) notFound();
  return <PullsPage spaceId={spaceId} spaceName={space.name} repoFullName={space.repo.fullName} />;
}
