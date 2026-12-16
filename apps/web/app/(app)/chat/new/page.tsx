import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { isUuid } from '@/lib/uuid';
import { resolveResourceAccess } from '@/lib/chat/access';
import { createChat } from '@/lib/chat/store';
import { getSpaceRow } from '@/lib/chat/spaces';

/**
 * why: the empty chat is created here, before the first Send, so that Send is
 * an ordinary turn on a chat that already exists and the thread never has to
 * change address or reload under the person mid-reply.
 *
 * invariant: an empty chat stays out of the menu until its first message, and
 * one nobody ever wrote in is swept after a day.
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

  // why: a space the person cannot see is silently left out: the chat starts
  // on its own rather than failing.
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

  const chatId = await createChat({
    ...input,
    spaceId,
    autoMode: space?.kind === 'code',
    // invariant: a temporary chat stands outside spaces
    // (lib/chat/temporary.ts).
    temporary: temporary === '1' && !spaceId,
  });
  redirect(
    agent && isUuid(agent) && space?.kind !== 'code'
      ? `/chat/${chatId}?agent=${encodeURIComponent(agent)}`
      : `/chat/${chatId}`
  );
}
