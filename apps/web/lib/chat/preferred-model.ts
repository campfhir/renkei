/**
 * invariant: the order is the space's own model, else (in a code space) its
 * owner's preferred code space model, else its owner's preferred chat model,
 * else none, which every reader takes as the organization's default.
 *
 * why: a pick the organization no longer offers (the model was disabled, or is
 * not a chat model) is passed over, so a stale choice never leaves a chat on a
 * model that cannot answer.
 */

import { getDataStore } from '@renkei/db';
import { getChatModelPrefs, getCodeModelPrefs } from '@renkei/user-prefs';

export function firstOffered(
  picks: readonly (string | null | undefined)[],
  offered: readonly string[]
): string | null {
  return picks.find((pick) => pick && offered.includes(pick)) ?? null;
}

export async function preferredChatModelId(
  ownerSubject: string,
  spaceId: string | null
): Promise<string | null> {
  const store = getDataStore();
  const [space, prefs, codePrefs] = await Promise.all([
    spaceId ? store.spaces.get(spaceId) : null,
    // why: fresh, because the Preferences page saves through another module
    // graph, and "I just picked this" must hold for the very next chat.
    getChatModelPrefs(ownerSubject, { fresh: true }),
    getCodeModelPrefs(ownerSubject, { fresh: true }),
  ]);
  const picks = [
    space?.llmModelId ?? null,
    // invariant: the code space preference speaks only for chats in a code
    // space.
    space?.kind === 'code' ? codePrefs.modelId : null,
    prefs.modelId,
  ];
  if (picks.every((pick) => !pick)) return null;
  const offered = (await store.chatModels.listChatModels()).map((model) => model.id);
  return firstOffered(picks, offered);
}
