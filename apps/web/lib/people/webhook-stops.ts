/**
 * Stopping the webhooks Renkei keeps for one person: their Graph
 * subscriptions, and the record that says the upkeep sweeps leave them
 * alone and deliveries for them are dropped (a WebEx webhook does not
 * expire, so it is refused at the door instead).
 *
 * An administrator does this from Organization › Access for someone who
 * has stopped coming; deactivating a person does it too; and the worker
 * does it by itself after thirty days away
 * (apps/worker/src/health/inactive-webhooks.ts). Nothing else of the
 * person's is touched: the connectors stay connected, and the next time
 * they sign in the sweeps set the webhooks up again.
 */

import { getDataStore } from '@renkei/db';
import { MICROSOFT } from '@renkei/provider-grants';
import { grantFetch } from '@renkei/delegate-client';
import { deleteGraphSubscription } from '@renkei/connector-microsoft';

export interface StoppedWebhooks {
  /** Graph subscriptions dropped here. */
  subscriptions: number;
  /** How many of those Microsoft would not delete: they lapse there within three days. */
  leftAtMicrosoft: number;
}

/**
 * Drop a person's Graph subscriptions, at Microsoft where their grant
 * can still be opened, and here either way. `record` says it on the
 * person, which is what keeps the sweeps from making them again.
 */
export async function stopPersonWebhooks(
  subject: string,
  at: Date,
  options: { record: boolean }
): Promise<StoppedWebhooks> {
  const store = getDataStore();
  const stopped: StoppedWebhooks = { subscriptions: 0, leftAtMicrosoft: 0 };
  for (const grant of await store.providerGrants.listForSubject(subject, { provider: MICROSOFT })) {
    const rows = await store.webhookSubscriptions.listForAccount(MICROSOFT, grant.accountId);
    const auth = grantFetch({ provider: MICROSOFT, accountId: grant.accountId });
    for (const row of rows) {
      if (!row.subscriptionId) continue;
      // The grant opens only while its holder's key is held, which for
      // someone long gone it is not: the subscription then lapses by itself.
      const deleted = await deleteGraphSubscription(auth, row.subscriptionId).catch(() => null);
      if (!deleted?.ok) stopped.leftAtMicrosoft += 1;
    }
    stopped.subscriptions += await store.webhookSubscriptions.deleteForAccount(
      MICROSOFT,
      grant.accountId
    );
  }
  if (options.record) await store.identities.stopWebhooks(subject, at);
  return stopped;
}
