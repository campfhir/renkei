/**
 * vendor: subscriptions expire aggressively and by design, and every
 * resource type has its own ceiling (mail about 10,070 minutes, calendar
 * and To Do about 4,230).
 *
 * why: a uniform lifetime under the lowest ceiling keeps renewal identical
 * across resources. A per-resource table would drift against Microsoft's
 * documentation.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AuthedFetch } from '@renkei/delegate-client';
import { graphRequest } from './client';
import { isRecord } from '@renkei/guards';

/** why: about 2.9 days, under every resource's ceiling. */
export const GRAPH_SUBSCRIPTION_MINUTES = 4200;

export interface CreateSubscriptionOptions {
  /** example: "/me/mailFolders('inbox')/messages" */
  resource: string;
  /** example: 'created,updated,deleted' */
  changeType: string;
  /** vendor: Graph POSTs change notifications here, and it must answer the validation handshake. */
  notificationUrl: string;
  /** vendor: Graph POSTs lifecycle events here (reauthorizationRequired, missed, removed). */
  lifecycleNotificationUrl: string;
  /** security: Graph echoes this back on every notification, which is how receipt is authenticated. */
  clientState: string;
  expirationMinutes?: number;
}

export interface GraphSubscription {
  id: string;
  resource: string;
  expirationDateTime: string;
  clientState?: string;
  /**
   * invariant: reconciliation depends on this. One Entra app registration
   * is commonly shared by several deployments, so "not in my table" is not
   * grounds to delete a subscription: it might be another environment's.
   * The notificationUrl is what says whose it is.
   */
  notificationUrl?: string;
}

function expirationFromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

export async function createGraphSubscription(
  auth: AuthedFetch,
  opts: CreateSubscriptionOptions
): Promise<Result<{ id: string; expiresAt: Date }, 'GRAPH_API_ERROR'>> {
  const result = await graphRequest(auth, '/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      resource: opts.resource,
      changeType: opts.changeType,
      notificationUrl: opts.notificationUrl,
      lifecycleNotificationUrl: opts.lifecycleNotificationUrl,
      clientState: opts.clientState,
      expirationDateTime: expirationFromNow(opts.expirationMinutes ?? GRAPH_SUBSCRIPTION_MINUTES),
    }),
  });
  if (!result.ok) return result;

  const body = result.val;
  if (
    !isRecord(body) ||
    typeof body.id !== 'string' ||
    typeof body.expirationDateTime !== 'string'
  ) {
    return err('GRAPH_API_ERROR' as const, {
      message: 'subscription response missing id or expirationDateTime',
    });
  }
  return ok({ id: body.id, expiresAt: new Date(body.expirationDateTime) });
}

export async function renewGraphSubscription(
  auth: AuthedFetch,
  subscriptionId: string,
  expirationMinutes?: number
): Promise<Result<{ expiresAt: Date }, 'GRAPH_API_ERROR'>> {
  const result = await graphRequest(auth, `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      expirationDateTime: expirationFromNow(expirationMinutes ?? GRAPH_SUBSCRIPTION_MINUTES),
    }),
  });
  if (!result.ok) return result;

  const body = result.val;
  if (!isRecord(body) || typeof body.expirationDateTime !== 'string') {
    return err('GRAPH_API_ERROR' as const, {
      message: 'subscription renewal response missing expirationDateTime',
    });
  }
  return ok({ expiresAt: new Date(body.expirationDateTime) });
}

export async function deleteGraphSubscription(
  auth: AuthedFetch,
  subscriptionId: string
): Promise<Result<void, 'GRAPH_API_ERROR'>> {
  const result = await graphRequest(auth, `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
    method: 'DELETE',
  });
  // vendor: a 404 means the subscription is already gone. Graph reaps
  // expired ones itself, so "not found" is the desired end state.
  if (!result.ok) {
    if (result.err.cause === 404) return ok();
    return result;
  }
  return ok();
}

export async function listGraphSubscriptions(
  auth: AuthedFetch
): Promise<Result<GraphSubscription[], 'GRAPH_API_ERROR'>> {
  const result = await graphRequest(auth, '/subscriptions');
  if (!result.ok) return result;

  const body = result.val;
  const items = isRecord(body) ? body.value : null;
  if (!Array.isArray(items)) {
    return err('GRAPH_API_ERROR' as const, { message: 'subscriptions response missing value[]' });
  }

  const subscriptions: GraphSubscription[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string') continue;
    subscriptions.push({
      id: item.id,
      resource: typeof item.resource === 'string' ? item.resource : '',
      expirationDateTime:
        typeof item.expirationDateTime === 'string' ? item.expirationDateTime : '',
      ...(typeof item.clientState === 'string' ? { clientState: item.clientState } : {}),
      ...(typeof item.notificationUrl === 'string'
        ? { notificationUrl: item.notificationUrl }
        : {}),
    });
  }
  return ok(subscriptions);
}
