/**
 * The servers and orgs a chat is kept to, read the way a turn reads its
 * toolset (start-turn.ts): the chat's own, else its project's, else the
 * person's default for this kind of chat. A card's confirm button runs
 * outside a turn, on a token of its own, and carries the same list, so
 * pressing it reaches nothing the chat itself could not.
 */

import { parseInstanceKey } from '@/lib/connectors/instance-keys';
import { getProjectRow } from './projects';
import { effectiveToolConfig, type ChatToolConfig } from './tool-config';
import { getDefaultChatTools } from './tool-prefs';

export async function chatConnectorInstances(
  subject: string,
  chat: { projectId: string | null; toolConfig: ChatToolConfig | null }
): Promise<string[]> {
  const project = chat.projectId ? await getProjectRow(chat.projectId) : null;
  const kind = project?.kind === 'code' ? 'code' : 'chat';
  const userDefault =
    chat.toolConfig || project?.toolConfig ? null : await getDefaultChatTools(subject, { kind });
  const config = effectiveToolConfig(
    chat.toolConfig,
    project?.toolConfig ?? null,
    userDefault,
    kind
  );
  return config.connectors.filter((key) => parseInstanceKey(key) !== null);
}
