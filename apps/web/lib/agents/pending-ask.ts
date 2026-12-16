/**
 * invariant: a paused task's card belongs to whoever decides it: the bot's
 * owner; for an organization's bot the person who asked it, or any
 * administrator when nobody did (lib/bots/pending-ask.ts says how it reads).
 * The viewer is looked for first, since their own card is the one they may
 * press.
 *
 * security: failing that the card is somebody else's, and the viewer is told
 * who it waits for and what is asked, without the changes in full.
 */

import { getDataStore } from '@renkei/db';
import { ORGANIZATION_BOT_SUBJECT } from '@renkei/agents';
import { pendingAskOf, type PendingAsk } from '@/lib/bots/pending-ask';
import { isOrganizationAdmin } from './organization-bots';

export async function readPendingAsk(
  runId: string,
  viewer: string,
  /** invariant: `name` is what the viewer would call them. */
  owner: { subject: string; name: string }
): Promise<PendingAsk | null> {
  const store = getDataStore().agentRuns;
  const own = await store.findPauseCard(runId, viewer);
  if (own) return pendingAskOf(own, true, 'you');
  const organization = await store.findPauseCard(runId, ORGANIZATION_BOT_SUBJECT);
  if (organization) {
    return pendingAskOf(organization, await isOrganizationAdmin(viewer), 'an administrator');
  }
  if (owner.subject === viewer) return null;
  const owners = await store.findPauseCard(runId, owner.subject);
  return owners ? pendingAskOf(owners, false, owner.name) : null;
}

/**
 * invariant: the cards are the owner's; `viewerIsOwner` says whether the
 * person looking may decide them or only read what is asked.
 */
export async function listPendingAsks(
  agentId: string,
  ownerSubject: string,
  viewerIsOwner: boolean
): Promise<Map<string, PendingAsk>> {
  const store = getDataStore().agentRuns;
  const asks = new Map<string, PendingAsk>();
  for (const kind of ['approval', 'question']) {
    const cards = await store.listPendingCards(ownerSubject, { kind, agentId, limit: 50 });
    for (const card of cards) {
      if (!card.runId) continue;
      const ask = pendingAskOf(
        { id: card.cardId, kind, summary: card.summary, suggestedAction: card.suggestedAction },
        viewerIsOwner,
        'its owner'
      );
      if (ask) asks.set(card.runId, ask);
    }
  }
  return asks;
}
