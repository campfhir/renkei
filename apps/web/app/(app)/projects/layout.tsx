import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import ChatFrame from '../chat/_components/chat-frame';

/**
 * The Projects pages' frame: the same one the chat and Spaces pages
 * stand in, so the menu and the recent chats stay where they are.
 * Signed-out visitors go to sign-in from here; every page under it still
 * checks the session for itself.
 */
export default async function ProjectsLayout({ children }: { children: ReactNode }) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/projects`));
  return (
    <ChatFrame>
      <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-white dark:bg-gray-950">
        {children}
      </div>
    </ChatFrame>
  );
}
