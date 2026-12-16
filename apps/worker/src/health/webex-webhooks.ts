/**
 * vendor: WebEx deletes webhooks out from under us and flips persistently
 * failing ones to inactive, after which deliveries silently stop with nothing
 * to notice. Each opted-in grant's registration is made with that user's own
 * token; there is no bot.
 *
 * why: every repair is logged loudly, because a repair means events were being
 * lost until now.
 *
 * The sweep needs the stored public base URL: the worker serves no requests, so
 * there is no origin to fall back on. Until an operator sets it, the sweep
 * skips with a warning rather than register webhooks that point somewhere
 * wrong.
 *
 * Checking every grant on every wake tripped WebEx's rate limit on tenants with
 * many opted-in users (repeated 429s from `/webhooks`), for a check that is
 * pure overhead when nothing has rotted. So due-time is tracked per grant, as
 * the content-watch sweep does: the outer cadence
 * (`WEBHOOK_HEALTH_INTERVAL_MS`) is a floor, and each tenant's
 * `webexWebhookHealthMinutes` decides how long a grant may go unchecked beyond
 * it.
 */

import { getDataStore } from '@renkei/db';
import { getPublicBaseUrl, getOrgSettings } from '@renkei/settings';
import { logger } from '../logger';
import { whoHas } from '../log-actor';
import { awayCheck } from './away';
import {
  WebexClient,
  webexUserWebhookTargetUrl,
  ensureWebexWebhooks,
} from '@renkei/connector-webex';
import type { WebexWebhooksClient } from '@renkei/connector-webex';
import type { AuthedFetch } from '@renkei/delegate-client';
import { resolveWebexUserAccessByAccount } from '../handlers/webex-linked-user';

/**
 * why: only how often the worker wakes to look for a due grant; per-grant
 * due-time does the real pacing.
 */
export const WEBHOOK_HEALTH_INTERVAL_MS = 15 * 60_000;

/** invariant: the floor of the per-org dial (`webexWebhookHealthMinutes`). */
const MIN_CHECK_DUE_MS = 15 * 60_000;

export interface WebhookSweepDeps {
  /** why: here so a test can hand in its own WebEx client. */
  makeClient?: (auth: AuthedFetch) => WebexWebhooksClient;
  resolveAccess?: typeof resolveWebexUserAccessByAccount;
  now?: () => Date;
}

/**
 * invariant: per-grant failures are logged and skipped; one user's dead token
 * must not stop the sweep for everyone else.
 */
export async function sweepWebexWebhooks(deps: WebhookSweepDeps = {}): Promise<void> {
  const makeClient = deps.makeClient ?? ((auth: AuthedFetch) => new WebexClient(auth));
  const resolveAccess = deps.resolveAccess ?? resolveWebexUserAccessByAccount;
  const now = (deps.now ?? (() => new Date()))();

  const baseUrl = getPublicBaseUrl();
  if (!baseUrl) {
    logger.warn('the public base URL is not set; the WebEx webhook sweep did nothing', {
      component: 'webex/webhook-health',
    });
    return;
  }

  const store = getDataStore();

  let grantRows: Array<{ accountId: string; subject: string | null; metadata: unknown }>;
  try {
    grantRows = await store.providerGrants.listWithMetadata('webex', {
      equals: { allSpaces: 'true' },
    });
  } catch (error) {
    logger.error('the opted-in WebEx grants could not be listed; this sweep did nothing: {error}', {
      component: 'webex/webhook-health',
      error: error instanceof Error ? error.message : String(error),
    });
    return;
  }

  // why: the org dial is read once per pass, not per grant.
  let dueMsCached: number | undefined;
  const dueMsFor = async (): Promise<number> => {
    if (dueMsCached !== undefined) return dueMsCached;
    const floorMinutes = MIN_CHECK_DUE_MS / 60_000;
    const settings = await getOrgSettings();
    const minutes = settings.ok
      ? Math.max(floorMinutes, settings.val.webexWebhookHealthMinutes)
      : floorMinutes;
    const ms = minutes * 60_000;
    dueMsCached = ms;
    return ms;
  };

  // why: someone who has not used Renkei for a week is left alone. Their grant
  // cannot be opened without them, and asking every pass only fills the log.
  const away = await awayCheck(now);
  for (const row of grantRows) {
    const metadata: { allSpacesSecret?: unknown; webhookHealthCheckedAt?: unknown } =
      typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
        ? row.metadata
        : {};
    const secret = typeof metadata.allSpacesSecret === 'string' ? metadata.allSpacesSecret : null;
    if (!secret) continue;
    if (away.isAway(row.subject)) continue;

    const checkedAt =
      typeof metadata.webhookHealthCheckedAt === 'string'
        ? new Date(metadata.webhookHealthCheckedAt)
        : null;
    const dueMs = await dueMsFor();
    if (
      checkedAt &&
      !Number.isNaN(checkedAt.getTime()) &&
      now.getTime() - checkedAt.getTime() < dueMs
    ) {
      continue; // why: checked recently enough; leave this grant's token quota alone
    }

    const access = await resolveAccess(row.accountId);
    if (!access) {
      logger.warn(
        '{actor} opted into all-spaces capture, but their WebEx grant is unusable; their webhook could not be checked and may rot',
        {
          component: 'webex/webhook-health',
          ...(await whoHas(row.accountId)),
          accountId: row.accountId,
        }
      );
      continue;
    }

    const reconciled = await ensureWebexWebhooks(makeClient(access.auth), {
      targetUrl: webexUserWebhookTargetUrl(baseUrl, row.accountId),
      secret,
    });
    // why: recorded whatever the outcome, a 429 included, so a failing check
    // backs off to the same per-tenant interval instead of retrying (and likely
    // failing again) on every future wake of the outer sweep.
    //
    // invariant: bookkeeping, not use: updated_at stays put (touch: false).
    await store.providerGrants.mergeMetadata(
      'webex',
      row.accountId,
      { webhookHealthCheckedAt: now.toISOString() },
      { touch: false }
    );

    if (!reconciled.ok) {
      logger.error(
        "{actor}'s all-spaces webhook could not be checked (WebEx answered {kind}); it is checked again in {minutes} minutes: {error}",
        {
          component: 'webex/webhook-health',
          ...(await whoHas(row.accountId)),
          accountId: row.accountId,
          minutes: Math.round(dueMs / 60_000),
          kind: reconciled.err.type,
          error:
            typeof reconciled.err.message === 'string' ? reconciled.err.message.slice(0, 300) : '',
        }
      );
      continue;
    }
    if (reconciled.val.changed) {
      const repairs = reconciled.val.registrations
        .filter((registration) => registration.action !== 'kept')
        .map(
          (registration) => `${registration.resource}/${registration.event} ${registration.action}`
        )
        .join(', ');
      logger.warn(
        "repaired {actor}'s all-spaces webhook ({repairs}); events were being lost until now",
        {
          component: 'webex/webhook-health',
          ...(await whoHas(row.accountId)),
          accountId: row.accountId,
          repairs,
        }
      );
    }
  }
  away.report('webex/webhook-health', 'their all-spaces WebEx webhook was not checked');
}
