/**
 * Everything the owner-facing run page renders below the header, fetched
 * together so the initial page load and every later live-stream refresh
 * read the exact same projection — one function, one set of rules, instead
 * of the page's server component and the stream route each growing their
 * own copy of the pause-card query.
 */

import { getDataStore } from '@renkei/db';
import { pendingAskOf, type PendingAsk } from '@/lib/bots/pending-ask';
import { getRunForOwner, type RunDetail } from './runs-view';

export interface OwnerRunPageData {
  run: RunDetail;
  /**
   * What the task is waiting on a person for, while it is: the go-ahead or
   * the question, as the card on the page says it (lib/bots/pending-ask.ts).
   */
  pending: PendingAsk | null;
}

export async function getOwnerRunPageData(
  ownerSubject: string,
  viewerIsOwner: boolean,
  agentId: string,
  runId: string
): Promise<OwnerRunPageData | null> {
  const run = await getRunForOwner(ownerSubject, agentId, runId);
  if (!run) return null;

  // The page carries the card the task waits on, so the person reading it
  // can decide right here. The decision is the OWNER's to make (approving
  // spends their grants), so someone the bot is shared with reads what is
  // asked and that it waits for the owner, with nothing to press.
  const card =
    run.status === 'waiting'
      ? await getDataStore().agentRuns.findPauseCard(runId, ownerSubject)
      : null;

  return {
    run,
    pending: card ? pendingAskOf(card, viewerIsOwner, 'its owner') : null,
  };
}
