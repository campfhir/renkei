import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { loadChatSidebar } from '@/lib/chat/sidebar';
import SpacesIndex from '../chat/_components/spaces-index';

/**
 * Spaces: mine, and the ones shared with me or published to the org.
 * `?new=1` opens the create dialog straight away (the sidebar's "+").
 */
export default async function SpacesPage({
  searchParams,
}: {
  searchParams: Promise<{ new?: string }>;
}) {
  const { new: openNew } = await searchParams;
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/spaces`));
  const sidebar = await loadChatSidebar(session.subject);
  return <SpacesIndex spaces={sidebar.spaces} openNew={openNew === '1'} />;
}
