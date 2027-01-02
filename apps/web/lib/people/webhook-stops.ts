/**
 * Stopping the webhooks Renkei keeps for one person: their Graph
 * subscriptions, their WebEx all-spaces webhook, and the record that says
 * the upkeep sweeps leave them alone and deliveries for them are dropped.
 * A WebEx webhook does not expire: it is deleted at WebEx where the
 * person's grant can still be opened, and a delivery that arrives anyway
 * is refused at the door (app/api/webhooks/webex/user).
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
import {
  WebexClient,
  deleteWebexWebhooksFor,
  webexUserWebhookTargetUrl,
  type WebexWebhooksClient,
} from '@renkei/connector-webex';
import { getOrigin } from '@/lib/get-origin';
import { resolveWebexUserAccess, type WebexUserAccess } from '@/lib/webex-user-access';

export interface StoppedWebhooks {
  /** Graph subscriptions dropped here. */
  subscriptions: number;
  /** How many of those Microsoft would not delete: they lapse there within three days. */
  leftAtMicrosoft: number;
  /** WebEx webhooks deleted at WebEx. */
  webex: number;
  /** Their WebEx webhook could not be deleted there: its deliveries are refused here instead. */
  leftAtWebex: boolean;
}

export interface WebhookStopDeps {
  /** Test hooks: the person's WebEx grant, and the client that speaks for it. */
  webexAccess?: (subject: string) => Promise<WebexUserAccess | null>;
  makeWebexClient?: (auth: WebexUserAccess['auth']) => WebexWebhooksClient;
}

/**
 * Delete a person's all-spaces webhook at WebEx. Their choice to have one
 * stays on the grant, so the upkeep sweep makes it again once they are
 * back. Null when they have none to delete.
 */
async function stopWebexWebhooks(
  subject: string,
  origin: string,
  deps: WebhookStopDeps
): Promise<{ deleted: number; left: boolean } | null> {
  const access = await (deps.webexAccess ?? resolveWebexUserAccess)(subject).catch(() => null);
  if (!access || access.metadata.allSpaces !== true) return null;
  const client = (deps.makeWebexClient ?? ((auth) => new WebexClient(auth)))(access.auth);
  // The grant opens only while its holder's key is held: for someone
  // long gone WebEx is not reached, and the door refuses what it sends.
  const removed = await deleteWebexWebhooksFor(
    client,
    webexUserWebhookTargetUrl(origin, access.accountId)
  ).catch(() => null);
  return removed?.ok ? { deleted: removed.val.deleted, left: false } : { deleted: 0, left: true };
}

/**
 * Drop a person's Graph subscriptions, at Microsoft where their grant
 * can still be opened, and here either way; and their WebEx webhook at
 * WebEx, where that grant opens. `record` says it on the
 * person, which is what keeps the sweeps from making them again.
 */
export async function stopPersonWebhooks(
  subject: string,
  at: Date,
  options: { record: boolean; origin?: string },
  deps: WebhookStopDeps = {}
): Promise<StoppedWebhooks> {
  const store = getDataStore();
  const stopped: StoppedWebhooks = {
    subscriptions: 0,
    leftAtMicrosoft: 0,
    webex: 0,
    leftAtWebex: false,
  };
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
  const configured = options.origin ? null : await getOrigin();
  const origin = options.origin ?? (configured?.ok ? configured.val : null);
  const webex = origin ? await stopWebexWebhooks(subject, origin, deps) : null;
  if (webex) {
    stopped.webex = webex.deleted;
    stopped.leftAtWebex = webex.left;
  }
  if (options.record) await store.identities.stopWebhooks(subject, at);
  return stopped;
}
