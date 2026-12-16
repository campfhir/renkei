import { notFound, redirect } from 'next/navigation';
import { sandboxServicesEnabled } from '@renkei/sandbox-client';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import ServicesPage from '../../_components/services-page';

/** why: a page of its own so the space page stays a summary. */
export default async function CodeSpaceServicesPage({
  params,
}: {
  params: Promise<{ spaceId: string }>;
}) {
  const { spaceId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/code/${spaceId}/services`));
  const access = await resolveResourceAccess(session.subject, 'space', spaceId);
  if (!access) notFound();
  const space = await getSpaceRow(spaceId);
  if (!space || space.kind !== 'code' || !space.repo) notFound();
  return (
    <ServicesPage
      spaceId={spaceId}
      spaceName={space.name}
      repoFullName={space.repo.fullName}
      enabled={await sandboxServicesEnabled()}
      canEdit={access.role !== 'viewer'}
    />
  );
}
