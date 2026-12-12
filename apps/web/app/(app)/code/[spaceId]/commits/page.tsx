import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import CommitsPage from '../../_components/commits-page';

/**
 * A code space's recent commit history on its own branch, on a page
 * of its own — works for either host, through lib/code/repo-host.ts.
 */
export default async function CodeSpaceCommitsPage({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}) {
  const { spaceId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/code/${spaceId}/commits`));
  const access = await resolveResourceAccess(session.subject, 'space', spaceId);
  if (!access) notFound();
  const space = await getSpaceRow(spaceId);
  if (!space || space.kind !== 'code' || !space.repo) notFound();
  return (
    <CommitsPage spaceId={spaceId} spaceName={space.name} repoFullName={space.repo.fullName} />
  );
}
