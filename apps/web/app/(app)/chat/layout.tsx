import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import ChatFrame from './_components/chat-frame';

/**
 * vendor: a layout's check does not re-run on partial navigations, so every
 * page under this one still checks the session for itself.
 */
export default async function ChatLayout({ children }: { children: ReactNode }) {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/chat`));
  return (
    <ChatFrame>
      <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-white dark:bg-gray-950">
        {children}
      </div>
    </ChatFrame>
  );
}
