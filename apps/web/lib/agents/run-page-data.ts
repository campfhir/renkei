/**
 * why: fetched in one function so the initial page load and every later
 * live-stream refresh read the exact same projection, instead of the page's
 * server component and the stream route each growing their own copy of the
 * pause-card query.
 */

import { getDataStore } from '@renkei/db';
import { pendingAskOf, type PendingAsk } from '@/lib/bots/pending-ask';
import { getRunForOwner, type RunDetail } from './runs-view';

export interface OwnerRunPageData {
  run: RunDetail;
  /**
   * invariant: what the task is waiting on a person for, while it is: the
   * go-ahead or the question, as the card on the page says it
   * (lib/bots/pending-ask.ts).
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

  // why: the page carries the card the task waits on, so the person reading
  // it can decide right here.
  //
  // security: the decision is the owner's to make (approving spends their
  // grants), so someone the bot is shared with reads what is asked and that
  // it waits for the owner, with nothing to press.
  const card =
    run.status === 'waiting'
      ? await getDataStore().agentRuns.findPauseCard(runId, ownerSubject)
      : null;

  return {
    run,
    pending: card ? pendingAskOf(card, viewerIsOwner, 'its owner') : null,
  };
}
