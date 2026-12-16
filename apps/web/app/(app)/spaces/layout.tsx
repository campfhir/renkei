import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import ChatFrame from '../chat/_components/chat-frame';

/**
 * why: the chat pages' own frame, since a space is where chats are kept
 * together and its chats are ordinary chat pages.
 *
 * security: signed-out visitors go to sign-in from here; every page under
 * it still checks the session for itself.
 */
export default async function SpacesLayout({ children }: { children: ReactNode }) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/spaces`));
  return (
    <ChatFrame>
      <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-white dark:bg-gray-950">
        {children}
      </div>
    </ChatFrame>
  );
}
