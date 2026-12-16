/**
 * vendor: Graph subscriptions expire by design (days, not forever), so unlike
 * the WebEx sweep this one is routine upkeep, not just repair: renew what is
 * near expiry, recreate what lapsed or was removed, bootstrap grants that never
 * got their set (a dead-lettered connect event), and run a catch-up delta round
 * where notifications have gone quiet.
 *
 * invariant: per-grant failures are logged and skipped; one revoked grant must
 * not stall the sweep for the rest.
 */

import { getDataStore } from '@renkei/db';
import { getPublicBaseUrl } from '@renkei/settings';
import { MICROSOFT } from '@renkei/provider-grants';
import { deleteGraphSubscription, listGraphSubscriptions } from '@renkei/connector-microsoft';
import type { AuthedFetch } from '@renkei/delegate-client';
import { logger } from '../logger';
import { whoHas } from '../log-actor';
import { awayCheck } from './away';
import { resolveMicrosoftAccess } from '../handlers/microsoft-access';
import type { ActorFields } from '@renkei/db';
import { ensureMicrosoftSubscriptions, runSubscriptionSync } from '../handlers/microsoft-sync';

const COMPONENT = 'microsoft/subscription-health';

/**
 * invariant: a subject with this prefix is the organization's rather than a
 * person's (@renkei/user-keys says the same).
 */
const ORGANIZATION_SUBJECT_PREFIX = 'org:';

/** why: same cadence as the WebEx sweep; the renewal margin is 24h, so plenty. */
export const MICROSOFT_SUBSCRIPTION_INTERVAL_MS = 15 * 60_000;

/**
 * invariant: a cursor this stale means notifications are not arriving, and the
 * sweep catches up.
 */
const STALE_SYNC_MS = 6 * 60 * 60 * 1000;

/**
 * why: best-effort. A failure leaves the orphan delivering, which is where it
 * already was.
 */
async function reapOrphanedGraphSubscriptions(
  accountId: string,
  owner: ActorFields,
  auth: AuthedFetch,
  baseUrl: string
): Promise<void> {
  const listed = await listGraphSubscriptions(auth);
  if (!listed.ok) {
    logger.warn(
      "{actor}'s Graph subscriptions could not be listed; an orphaned one, if any, keeps delivering until it expires: {error}",
      {
        component: COMPONENT,
        ...owner,
        accountId,
        error: typeof listed.err.message === 'string' ? listed.err.message.slice(0, 200) : '',
      }
    );
    return;
  }

  const known = new Set(
    (await getDataStore().webhookSubscriptions.listForAccount(MICROSOFT, accountId)).flatMap(
      (row) => (row.subscriptionId ? [row.subscriptionId] : [])
    )
  );

  for (const subscription of listed.val) {
    if (known.has(subscription.id)) continue;
    // invariant: only ours is reaped: same origin and this account's path
    // segment.
    const url = subscription.notificationUrl ?? '';
    if (!url.startsWith(baseUrl) || !url.includes(`/${accountId}`)) continue;

    const deleted = await deleteGraphSubscription(auth, subscription.id);
    logger.warn(
      "a Graph subscription to {actor}'s {resource} had no row in this deployment; {outcome}",
      {
        component: COMPONENT,
        ...owner,
        accountId,
        subscriptionId: subscription.id,
        resource: subscription.resource ?? '(unknown resource)',
        succeeded: deleted.ok,
        outcome: deleted.ok
          ? 'it was deleted'
          : 'deleting it failed, so it keeps delivering until it expires',
      }
    );
  }
}

export async function sweepMicrosoftSubscriptions(): Promise<void> {
  const baseUrl = getPublicBaseUrl();
  if (!baseUrl) {
    logger.warn('the public base URL is not set; the Microsoft subscription sweep did nothing', {
      component: COMPONENT,
    });
    return;
  }

  const store = getDataStore();

  let grants: Array<{ accountId: string; subject: string | null }>;
  try {
    grants = await store.providerGrants.listWithMetadata(MICROSOFT);
  } catch (error) {
    logger.error('the Microsoft 365 grants could not be listed; this sweep did nothing: {error}', {
      component: COMPONENT,
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  // why: rows whose grant vanished (deleted outside the disconnect route) serve
  // nobody and would never renew.
  const grantKeys = new Set(grants.map((g) => g.accountId));
  const allRows = await store.webhookSubscriptions.listForProvider(MICROSOFT);
  for (const row of allRows) {
    if (!grantKeys.has(row.accountId)) {
      await store.webhookSubscriptions.delete(row.id);
      logger.warn(
        'dropped a Graph subscription row to {resource} whose Microsoft 365 grant is gone; it served nobody',
        {
          component: COMPONENT,
          accountId: row.accountId,
          resource: row.resource,
        }
      );
    }
  }

  // why: someone who has not used Renkei for a week is left alone. Their grant
  // cannot be opened without them, and asking every pass only fills the log.
  const away = await awayCheck(new Date());
  for (const { accountId, subject } of grants) {
    // invariant: the organization's own Microsoft sign-ins (a SharePoint
    // organization account, docs/organization-accounts.md) are for bots' tools
    // alone: never subscribed to, never indexed into anybody's Library.
    if (subject?.startsWith(ORGANIZATION_SUBJECT_PREFIX)) continue;
    if (away.isAway(subject)) continue;
    const owner = await whoHas(accountId);
    try {
      const access = await resolveMicrosoftAccess(accountId);
      const rows = await ensureMicrosoftSubscriptions(access, baseUrl);
      // why: ensure returns only rows the user opted into. Catching up on a row
      // it withheld would index a category the user turned off.
      const desiredIds = new Set(rows.map((row) => row.id));

      // why: a subscription can survive at Graph with no row here (a grant
      // deleted outside the disconnect route, a restore from a backup, a
      // database moved between hosts). Graph then delivers to it until it
      // expires, and every delivery is a notification we cannot attribute and
      // must drop. Deleting it is the only thing that stops that.
      //
      // invariant: scoped by notificationUrl, not merely by "absent from our
      // table". One Entra app registration is commonly shared by several
      // deployments, and a dev box reaping by table-absence alone would delete
      // production's subscriptions.
      await reapOrphanedGraphSubscriptions(accountId, owner, access.auth, baseUrl);

      const staleBefore = Date.now() - STALE_SYNC_MS;
      const stale = await store.webhookSubscriptions.listStale(
        MICROSOFT,
        accountId,
        new Date(staleBefore)
      );
      for (const row of stale) {
        if (!desiredIds.has(row.id)) continue;
        const synced = await runSubscriptionSync(access, {
          id: row.id,
          resource: row.resource,
          subscription_id: row.subscriptionId,
          client_state: row.clientState,
          expires_at: row.expiresAt,
          delta_link: row.deltaLink,
        });
        if (synced.changed > 0 || synced.removed > 0) {
          // why: a warn on purpose. Catch-up finding changes means
          // notifications were being missed until now.
          logger.warn(
            "a catch-up delta round over {actor}'s {resource} found {changed} changed and {removed} removed item(s); notifications had been missed until now",
            {
              component: COMPONENT,
              ...owner,
              accountId,
              resource: row.resource,
              changed: synced.changed,
              removed: synced.removed,
            }
          );
        }
      }
    } catch (error) {
      logger.warn(
        "{actor}'s Microsoft 365 subscriptions could not be checked this pass; they are tried again next sweep: {error}",
        {
          component: COMPONENT,
          ...owner,
          accountId,
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }
  away.report(COMPONENT, 'their Microsoft 365 subscriptions were not checked or renewed');
}
