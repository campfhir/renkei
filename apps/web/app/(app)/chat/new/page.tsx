import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { isUuid } from '@/lib/uuid';
import { resolveResourceAccess } from '@/lib/chat/access';
import { createChat } from '@/lib/chat/store';
import { getSpaceRow } from '@/lib/chat/spaces';

/**
 * "+ New": an empty chat is created here and now (optionally inside the
 * space named by `?space=`) and the browser goes straight to its
 * address. The first Send is then an ordinary turn on a chat that already
 * exists — the thread never has to change address or reload under the
 * person mid-reply. An empty chat stays out of the menu until its first
 * message, and one nobody ever wrote in is swept after a day.
 * `?temporary=1` starts a temporary chat (lib/chat/temporary.ts).
 * `?agent=` (an agent's "Ask in a chat") opens the new chat with its
 * first message addressed to that agent (lib/chat/agent-asks.ts); the
 * composer checks the person may ask it.
 *
 * In a code space the new chat becomes the space's active chat and
 * the previous one history (lib/code/active-chat.ts). While that previous
 * chat is still replying no new one may start, and this page — a
 * redirect, with nowhere to say so — sends the person to the chat that
 * is busy, where the reply can be stopped; the buttons that call the API
 * directly say why instead.
 */
export default async function NewChatPage({
  searchParams,
}: {
  searchParams: Promise<{ space?: string; temporary?: string; agent?: string }>;
}) {
  const { space: requestedSpaceId, temporary, agent } = await searchParams;
  const session = await getSessionFromCookies();
  if (!session) {
    const query = requestedSpaceId
      ? `?space=${encodeURIComponent(requestedSpaceId)}`
      : temporary === '1'
        ? '?temporary=1'
        : '';
    redirect(signInUrl(`/chat/new${query}`));
  }

  // A space the person cannot see is silently left out, as before: the
  // chat starts on its own rather than failing.
  let spaceId: string | null = null;
  if (requestedSpaceId && isUuid(requestedSpaceId)) {
    const access = await resolveResourceAccess(session.subject, 'space', requestedSpaceId);
    if (access) spaceId = requestedSpaceId;
  }
  const input = {
    ownerSubject: session.subject,
    llmModelId: null,
    toolConfig: null,
    thinkingEnabled: false,
  };
  const space = spaceId ? await getSpaceRow(spaceId) : null;
  // A code space's chat starts in auto mode, in a worktree of its own.
  const chatId = await createChat({
    ...input,
    spaceId,
    autoMode: space?.kind === 'code',
    // A temporary chat stands outside spaces (lib/chat/temporary.ts).
    temporary: temporary === '1' && !spaceId,
  });
  redirect(
    agent && isUuid(agent) && space?.kind !== 'code'
      ? `/chat/${chatId}?agent=${encodeURIComponent(agent)}`
      : `/chat/${chatId}`
  );
}
