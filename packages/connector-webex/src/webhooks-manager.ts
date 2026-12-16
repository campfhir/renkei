/**
 * why: Renkei holds the token, so Renkei, not an operator with curl, is
 * the right party to register its own webhooks and notice when they rot.
 * This is the "connectors silently rot" observability concern from
 * RENKEI.md made concrete for WebEx.
 *
 * vendor: webhooks can be deleted out from under us, and WebEx flips
 * persistently failing ones to `inactive`, after which events silently
 * stop.
 *
 * invariant: inspect is read-only. ensure is idempotent, and a healthy
 * tenant reconciles to "kept".
 *
 * invariant: a webhook counts as healthy only if its status is active and
 * its secret (when WebEx echoes it) matches the tenant's stored webhook
 * secret. A webhook signing with a stale secret delivers events Renkei
 * rejects with 401s, which is exactly the silent-rot failure.
 */

import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { WebexClient, WebexWebhook } from './client';

/** why: only the slice of the client this module needs, which is what tests stub. */
export type WebexWebhooksClient = Pick<
  WebexClient,
  'listWebhooks' | 'createWebhook' | 'deleteWebhook'
>;

export interface RequiredWebhook {
  resource: string;
  event: string;
  name: string;
}

/**
 * vendor: a messages webhook with no roomId filter, on the user's own
 * OAuth token, covers every space they are in, including ones they join
 * later. It is the one registration the user-token model needs.
 */
export const USER_SPACES_WEBHOOKS: readonly RequiredWebhook[] = [
  { resource: 'messages', event: 'created', name: 'Renkei all spaces' },
];

/**
 * security: scans from the end, because the one-line regex (`/\/+$/`)
 * backtracks quadratically on a run of slashes that is not at the very
 * end, and this value comes from configuration.
 */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

export function webexUserWebhookTargetUrl(publicBaseUrl: string, accountId: string): string {
  return `${stripTrailingSlashes(publicBaseUrl)}/api/webhooks/webex/user/${encodeURIComponent(accountId)}`;
}

export type WebhookHealthState = 'ok' | 'missing' | 'inactive' | 'secret-mismatch' | 'duplicate';

export interface WebhookHealth {
  resource: string;
  event: string;
  state: WebhookHealthState;
  webhookId: string | null;
  /** invariant: WebEx's own status string, when a matching webhook exists. */
  status: string | null;
}

export interface WebhookInspection {
  healthy: boolean;
  registrations: WebhookHealth[];
}

export type WebhookRepairAction = 'kept' | 'created' | 'recreated' | 'deduplicated';

export interface WebhookRepair {
  resource: string;
  event: string;
  action: WebhookRepairAction;
  webhookId: string;
}

export interface WebhookReconciliation {
  /** invariant: true when anything had to be created, recreated, or cleaned up. */
  changed: boolean;
  registrations: WebhookRepair[];
}

function matches(hook: WebexWebhook, targetUrl: string, required: RequiredWebhook): boolean {
  return (
    hook.targetUrl === targetUrl &&
    hook.resource === required.resource &&
    hook.event === required.event
  );
}

function isHealthy(hook: WebexWebhook, secret: string): boolean {
  // why: a null echoed secret is indistinguishable from a matching one; only a
  // definite mismatch condemns the webhook.
  return hook.status === 'active' && (hook.secret === null || hook.secret === secret);
}

/**
 * security: `secret` is the tenant's stored webhook secret, used only for
 * comparison. It never appears in the report.
 */
export async function inspectWebexWebhooks(
  client: WebexWebhooksClient,
  targetUrl: string,
  secret: string,
  required: readonly RequiredWebhook[] = USER_SPACES_WEBHOOKS
): Promise<Result<WebhookInspection, 'WEBEX_API_ERROR'>> {
  const listed = await client.listWebhooks();
  if (!listed.ok) return listed;

  const registrations = required.map((requiredHook): WebhookHealth => {
    const found = listed.val.filter((hook) => matches(hook, targetUrl, requiredHook));
    const base = { resource: requiredHook.resource, event: requiredHook.event };
    if (found.length === 0) {
      return { ...base, state: 'missing', webhookId: null, status: null };
    }
    const healthy = found.find((hook) => isHealthy(hook, secret));
    if (!healthy) {
      const first = found[0]!;
      const state = first.status === 'active' ? 'secret-mismatch' : 'inactive';
      return { ...base, state, webhookId: first.id, status: first.status };
    }
    if (found.length > 1) {
      return { ...base, state: 'duplicate', webhookId: healthy.id, status: healthy.status };
    }
    return { ...base, state: 'ok', webhookId: healthy.id, status: healthy.status };
  });

  return ok({
    healthy: registrations.every((registration) => registration.state === 'ok'),
    registrations,
  });
}

/**
 * why: any failure along the way surfaces as WEBEX_API_ERROR so the caller
 * retries the whole sweep. Every step is idempotent, so running again
 * after a partial repair is safe.
 */
export async function ensureWebexWebhooks(
  client: WebexWebhooksClient,
  options: { targetUrl: string; secret: string; required?: readonly RequiredWebhook[] }
): Promise<Result<WebhookReconciliation, 'WEBEX_API_ERROR'>> {
  const listed = await client.listWebhooks();
  if (!listed.ok) return listed;

  const registrations: WebhookRepair[] = [];
  for (const required of options.required ?? USER_SPACES_WEBHOOKS) {
    const found = listed.val.filter((hook) => matches(hook, options.targetUrl, required));
    const healthy = found.find((hook) => isHealthy(hook, options.secret));
    const base = { resource: required.resource, event: required.event };

    if (healthy) {
      const strays = found.filter((hook) => hook.id !== healthy.id);
      for (const stray of strays) {
        const deleted = await client.deleteWebhook(stray.id);
        if (!deleted.ok) return deleted;
      }
      registrations.push({
        ...base,
        action: strays.length > 0 ? 'deduplicated' : 'kept',
        webhookId: healthy.id,
      });
      continue;
    }

    for (const hook of found) {
      const deleted = await client.deleteWebhook(hook.id);
      if (!deleted.ok) return deleted;
    }
    const created = await client.createWebhook({
      name: required.name,
      targetUrl: options.targetUrl,
      resource: required.resource,
      event: required.event,
      secret: options.secret,
    });
    if (!created.ok) return created;
    registrations.push({
      ...base,
      action: found.length > 0 ? 'recreated' : 'created',
      webhookId: created.val.id,
    });
  }

  return ok({
    changed: registrations.some((registration) => registration.action !== 'kept'),
    registrations,
  });
}

/**
 * invariant: the opt-out path. Idempotent: nothing to delete reconciles to
 * deleted 0.
 */
export async function deleteWebexWebhooksFor(
  client: WebexWebhooksClient,
  targetUrl: string
): Promise<Result<{ deleted: number }, 'WEBEX_API_ERROR'>> {
  const listed = await client.listWebhooks();
  if (!listed.ok) return listed;
  let deleted = 0;
  for (const hook of listed.val) {
    if (hook.targetUrl !== targetUrl) continue;
    const removed = await client.deleteWebhook(hook.id);
    if (!removed.ok) return removed;
    deleted += 1;
  }
  return ok({ deleted });
}
