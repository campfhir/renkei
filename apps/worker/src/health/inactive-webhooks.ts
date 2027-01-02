/**
 * Webhooks stop for someone who has not been seen for thirty days.
 *
 * The upkeep sweeps already leave a person alone after a week away
 * (away.ts), so by now their Graph subscriptions have lapsed at
 * Microsoft. What is left are the rows here, which are dropped, their
 * WebEx webhook, which does not expire and is deleted at WebEx where
 * their grant still opens, and the record that their webhooks are
 * stopped: the sweeps skip them without asking, and a delivery that
 * still arrives for them is dropped at the door. Nothing else of theirs is
 * touched. Signing in again clears the record, and the next pass of each
 * sweep sets their webhooks up as before.
 *
 * An administrator can stop one person's at once from Organization ›
 * Access (the web app's lib/webhook-stops.ts).
 */

import { getDataStore, actorAttrs } from '@renkei/db';
import { MICROSOFT, WEBEX_USER } from '@renkei/provider-grants';
import { getPublicBaseUrl } from '@renkei/settings';
import {
  WebexClient,
  deleteWebexWebhooksFor,
  webexUserWebhookTargetUrl,
} from '@renkei/connector-webex';
import type { WebexWebhooksClient } from '@renkei/connector-webex';
import type { AuthedFetch } from '@renkei/delegate-client';
import { resolveWebexUserAccessByAccount } from '../handlers/webex-linked-user';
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

export interface InactiveWebhooksDeps {
  /** Test hooks: a person's WebEx grant, and the client that speaks for it. */
  resolveWebex?: typeof resolveWebexUserAccessByAccount;
  makeWebexClient?: (auth: AuthedFetch) => WebexWebhooksClient;
}

/** What became of a person's WebEx webhook: how it reads in the log. */
type WebexOutcome = 'they had none' | 'deleted at WebEx' | 'left at WebEx, its deliveries refused';

const LEFT: WebexOutcome = 'left at WebEx, its deliveries refused';

/**
 * Delete one all-spaces webhook at WebEx. After thirty days the grant
 * seldom opens, and then the webhook stays there and the door refuses
 * what it sends. The person's choice to have one stays on the grant.
 */
async function stopWebexWebhook(
  accountId: string,
  deps: InactiveWebhooksDeps
): Promise<WebexOutcome> {
  const baseUrl = getPublicBaseUrl();
  if (!baseUrl) return LEFT;
  const access = await (deps.resolveWebex ?? resolveWebexUserAccessByAccount)(accountId).catch(
    () => null
  );
  if (!access) return LEFT;
  const client = (deps.makeWebexClient ?? ((auth) => new WebexClient(auth)))(access.auth);
  const removed = await deleteWebexWebhooksFor(
    client,
    webexUserWebhookTargetUrl(baseUrl, accountId)
  ).catch(() => null);
  return removed?.ok ? 'deleted at WebEx' : LEFT;
}

export async function sweepInactiveWebhooks(
  now: Date = new Date(),
  deps: InactiveWebhooksDeps = {}
): Promise<void> {
  const store = getDataStore();
  const stopped = new Set(await store.identities.webhooksStoppedSubjects());
  const due = dueForStop(await store.identities.lastSeen(), stopped, now);
  if (due.length === 0) return;
  // Whose WebEx grant has an all-spaces webhook, by person.
  const webexAccounts = new Map<string, string>();
  for (const grant of await store.providerGrants.listWithMetadata(WEBEX_USER, {
    equals: { allSpaces: 'true' },
  })) {
    if (grant.subject) webexAccounts.set(grant.subject, grant.accountId);
  }
  for (const subject of due) {
    let subscriptions = 0;
    for (const grant of await store.providerGrants.listForSubject(subject, {
      provider: MICROSOFT,
    })) {
      subscriptions += await store.webhookSubscriptions.deleteForAccount(
        MICROSOFT,
        grant.accountId
      );
    }
    const webexAccount = webexAccounts.get(subject);
    const webex: WebexOutcome = webexAccount
      ? await stopWebexWebhook(webexAccount, deps)
      : 'they had none';
    await store.identities.stopWebhooks(subject, now);
    logger.info(
      `{actor} has not been seen for ${WEBHOOKS_STOP_AFTER_DAYS} days, so their webhooks were stopped: {subscriptions} Microsoft 365 subscriptions were dropped, and of a WebEx webhook: {webex}; they start again when {user} next signs in`,
      { component: COMPONENT, ...(await actorAttrs(subject)), subscriptions, webex }
    );
  }
}
