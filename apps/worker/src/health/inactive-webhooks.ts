/**
 * Webhooks stop for someone who has not been seen for thirty days.
 *
 * The upkeep sweeps already leave a person alone after a week away
 * (away.ts), so by now their Graph subscriptions have lapsed at
 * Microsoft. What is left are the rows here, which are dropped, and the
 * record that their webhooks are stopped: the sweeps skip them without
 * asking, and a delivery that still arrives for them (a WebEx webhook
 * does not expire) is dropped at the door. Nothing else of theirs is
 * touched. Signing in again clears the record, and the next pass of each
 * sweep sets their webhooks up as before.
 *
 * An administrator can stop one person's at once from Organization ›
 * Access (the web app's lib/webhook-stops.ts).
 */

import { getDataStore, actorAttrs } from '@renkei/db';
import { MICROSOFT } from '@renkei/provider-grants';
import { logger } from '../logger';

const COMPONENT = 'health/inactive-webhooks';

export const WEBHOOKS_STOP_AFTER_DAYS = 30;
const STOP_AFTER_MS = WEBHOOKS_STOP_AFTER_DAYS * 24 * 60 * 60_000;

/** Once an hour is plenty for a rule counted in days. */
export const INACTIVE_WEBHOOKS_INTERVAL_MS = 60 * 60_000;

/** Who has been away long enough at `now`, among people whose webhooks are still kept. */
export function dueForStop(
  seen: readonly { subject: string; lastSeenAt: Date | null }[],
  stopped: ReadonlySet<string>,
  now: Date
): string[] {
  const cut = now.getTime() - STOP_AFTER_MS;
  return seen
    .filter(
      (row) =>
        row.lastSeenAt !== null && row.lastSeenAt.getTime() < cut && !stopped.has(row.subject)
    )
    .map((row) => row.subject);
}

export async function sweepInactiveWebhooks(now: Date = new Date()): Promise<void> {
  const store = getDataStore();
  const stopped = new Set(await store.identities.webhooksStoppedSubjects());
  for (const subject of dueForStop(await store.identities.lastSeen(), stopped, now)) {
    let subscriptions = 0;
    for (const grant of await store.providerGrants.listForSubject(subject, {
      provider: MICROSOFT,
    })) {
      subscriptions += await store.webhookSubscriptions.deleteForAccount(
        MICROSOFT,
        grant.accountId
      );
    }
    await store.identities.stopWebhooks(subject, now);
    logger.info(
      `{actor} has not been seen for ${WEBHOOKS_STOP_AFTER_DAYS} days, so their webhooks were stopped: {subscriptions} Microsoft 365 subscriptions were dropped; they start again when {user} next signs in`,
      { component: COMPONENT, ...(await actorAttrs(subject)), subscriptions }
    );
  }
}
