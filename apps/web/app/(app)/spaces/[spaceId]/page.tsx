import { notFound, redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { loadSpaceView } from '@/lib/chat/space-view';
import SpaceView from '../../chat/_components/space-view';

/**
 * One space: instructions, files, memory, toolset and the chats inside
 * it. Editors change it; viewers read it and start their own chats in it.
 */
export default async function SpacePage({ params }: { params: Promise<{ spaceId: string }> }) {
  const { spaceId } = await params;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/spaces/${spaceId}`));
  const access = await resolveSpaceAccess(session.subject, spaceId);
  if (!access) notFound();
  const view = await loadSpaceView(session.subject, spaceId, access);
  if (!view) notFound();
  return <SpaceView key={spaceId} initial={view} />;
}
