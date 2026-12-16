/**
 * invariant: the servers and orgs a chat is kept to are read the way a
 * turn reads its toolset (start-turn.ts): the chat's own, else its
 * space's, else the person's default for this kind of chat.
 *
 * security: a card's confirm button runs outside a turn, on a token of
 * its own, and carries the same list, so pressing it reaches nothing the
 * chat itself could not.
 */

import { parseInstanceKey } from '@/lib/connectors/instance-keys';
import { getSpaceRow } from './spaces';
import { effectiveToolConfig, type ChatToolConfig } from './tool-config';
import { getDefaultChatTools } from './tool-prefs';

export async function chatConnectorInstances(
  subject: string,
  chat: { spaceId: string | null; toolConfig: ChatToolConfig | null }
): Promise<string[]> {
  const space = chat.spaceId ? await getSpaceRow(chat.spaceId) : null;
  const kind = space?.kind === 'code' ? 'code' : 'chat';
  const userDefault =
    chat.toolConfig || space?.toolConfig ? null : await getDefaultChatTools(subject, { kind });
  const config = effectiveToolConfig(chat.toolConfig, space?.toolConfig ?? null, userDefault, kind);
  return config.connectors.filter((key) => parseInstanceKey(key) !== null);
}
