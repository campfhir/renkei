/**
 * why: two roads, both taken. The run's row is marked interrupted, and the
 * loop reads the row before each model call (subagent.ts, through its
 * recorder), so a sub-agent on another replica stops at its next step. A loop
 * in this process has its model call in flight aborted at once, through the
 * controller it registered here.
 */

import { getDataStore } from '@renkei/db';

declare global {
  var __renkeiSubagentStops: Map<string, AbortController> | undefined;
}

// why: on globalThis, because the route that stops and the turn that runs may
// sit in different server bundles of the one process.
function stops(): Map<string, AbortController> {
  globalThis.__renkeiSubagentStops ??= new Map();
  return globalThis.__renkeiSubagentStops;
}

const keyOf = (chatId: string, toolUseId: string) => `${chatId}:${toolUseId}`;

export function watchSubagentStop(
  chatId: string,
  toolUseId: string,
  controller: AbortController
): () => void {
  const key = keyOf(chatId, toolUseId);
  stops().set(key, controller);
  return () => {
    if (stops().get(key) === controller) stops().delete(key);
  };
}

/**
 * invariant: true when one was still running (marked on its row, or found
 * working here); false when there was nothing left to stop.
 */
export async function stopSubagent(
  chatId: string,
  toolUseId: string,
  reason: string
): Promise<boolean> {
  const marked = await getDataStore().chatThreads.stopSubagentRun(chatId, toolUseId, reason);
  const here = stops().get(keyOf(chatId, toolUseId));
  here?.abort();
  return marked || here !== undefined;
}
