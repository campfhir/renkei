import { getSpaceRow, type SpaceRow } from './spaces';
import type { ChatSessionKind } from './permission-rules';

export function sessionKindOf(space: Pick<SpaceRow, 'kind'> | null): ChatSessionKind {
  if (!space) return 'chat';
  return space.kind === 'code' ? 'code' : 'space';
}

export async function chatSession(chat: {
  spaceId: string | null;
}): Promise<{ kind: ChatSessionKind; space: SpaceRow | null }> {
  const space = chat.spaceId ? await getSpaceRow(chat.spaceId) : null;
  return { kind: sessionKindOf(space), space };
}
