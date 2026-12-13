/**
 * Which kind of chat session a chat is, for the person's lists
 * (permission-prefs.ts) and the tool rules (tool-decision.ts): a code
 * space's chat, a chat space's chat, or an ordinary chat.
 */

import { getSpaceRow, type SpaceRow } from './spaces';
import type { ChatSessionKind } from './permission-rules';

export function sessionKindOf(space: Pick<SpaceRow, 'kind'> | null): ChatSessionKind {
  if (!space) return 'chat';
  return space.kind === 'code' ? 'code' : 'space';
}

/** A chat's kind and its space, read once. */
export async function chatSession(chat: {
  spaceId: string | null;
}): Promise<{ kind: ChatSessionKind; space: SpaceRow | null }> {
  const space = chat.spaceId ? await getSpaceRow(chat.spaceId) : null;
  return { kind: sessionKindOf(space), space };
}
