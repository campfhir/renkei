/**
 * vendor: Bitbucket sends nothing to Renkei until a webhook says to. One on
 * a workspace covers every repository in it, now and later, and can only be
 * made through the API (Bitbucket's own pages offer repository webhooks
 * only).
 *
 * security: the webhook is made by the workspace's Bitbucket service account
 * (accounts.ts; there is one for each workspace), never by a person's
 * connection: the people who connect Bitbucket are not workspace
 * administrators and their connections are not to carry the webhook
 * permission. For the same reason an account that signs in with the
 * connector's own OAuth consumer is refused: the permission would have to
 * be given to the consumer everyone connects through.
 *
 * vendor: the account needs credentials of its own with the Webhooks
 * permission, the read permissions of the events asked for (repositories
 * and pull requests), and an owner's standing on the workspace.
 *
 * security: the webhook is created with a secret of the workspace's own,
 * kept with its account, so Bitbucket signs that workspace's deliveries and
 * the receiving route verifies each against its workspace's secret
 * (lib/bitbucket-webhook.ts).
 */

import { isRecord, isString } from '@renkei/guards';
import { BITBUCKET_ACTED_EVENTS, BITBUCKET_WEBHOOK_EVENTS } from '@/lib/bitbucket-webhook';
import type { BitbucketAccount } from './accounts';
import { bitbucketAccountCall } from './runners';

const HOOK_DESCRIPTION = 'Renkei: pull request pipelines and reviews';

/**
 * invariant: `registered` has a live webhook to this deployment sending
 * every event Renkei queues; `outdated` has one that is switched off or
 * misses an event; `missing` has none; `unreadable` could not be looked at,
 * and `reason` says why.
 */
export type WorkspaceWebhookStatus = 'registered' | 'outdated' | 'missing' | 'unreadable';

export interface WorkspaceWebhook {
  workspace: string;
  status: WorkspaceWebhookStatus;
  reason?: string;
  /** invariant: the address the webhook delivers to: this deployment's receiving route. */
  url: string;
  /** invariant: in the order the registration asks Bitbucket for them. */
  events: WebhookEvent[];
  /**
   * invariant: the webhook to here as Bitbucket has it; absent when there is none, or it
   * could not be read.
   */
  hook?: { active: boolean; events: string[] };
}

export interface WebhookEvent {
  key: string;
  /** invariant: whether a delivery of it is acted on, or only recorded in Events for now. */
  acted: boolean;
  /**
   * invariant: Bitbucket's words for the event; empty when its list of events could not be read.
   */
  description: string;
}

export const OWN_CREDENTIALS_NEEDED =
  'The service account signs in with the Bitbucket connector’s OAuth consumer. Registering a webhook would mean giving that consumer the Webhooks permission, and with it everyone who connects; give the account an OAuth consumer or a token of its own instead.';

export function bitbucketWebhookUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/api/webhooks/bitbucket`;
}

/** why: without its query or trailing slash it is the same address, however it was written. */
function withoutQuery(url: string): string {
  return url.split('?')[0].replace(/\/+$/, '');
}

export function hookToHere(
  hooks: unknown[],
  url: string
): { uid: string; complete: boolean; active: boolean; events: string[] } | null {
  const hook = hooks
    .filter(isRecord)
    .find((candidate) => withoutQuery(String(candidate.url ?? '')) === withoutQuery(url));
  if (!hook) return null;
  const events = (Array.isArray(hook.events) ? hook.events : []).filter(isString);
  const active = hook.active === true;
  return {
    uid: typeof hook.uuid === 'string' ? hook.uuid : '',
    complete: active && BITBUCKET_WEBHOOK_EVENTS.every((key) => events.includes(key)),
    active,
    events,
  };
}

function hooksPath(workspace: string, uid?: string): string {
  const base = `/workspaces/${encodeURIComponent(workspace)}/hooks`;
  return uid ? `${base}/${encodeURIComponent(uid)}` : base;
}

function refusal(account: BitbucketAccount, status: number): string {
  const workspace = account.workspace;
  if (status === 401)
    return 'Bitbucket did not accept the service account’s credentials; check them and save again.';
  if (status === 403)
    return `Bitbucket would not let the service account manage workspace ${workspace}’s webhooks: it needs the Webhooks permission with read access to repositories and pull requests, and only a workspace owner can add a webhook to a workspace.`;
  if (status === 404)
    return `Bitbucket found no workspace ${workspace}: check the name, and that the account can see it.`;
  return `Bitbucket answered ${status} when asked about workspace ${workspace}’s webhooks.`;
}

type Hooks = { ok: true; hooks: unknown[] } | { ok: false; error: string };

async function listHooks(account: BitbucketAccount): Promise<Hooks> {
  if (account.auth === 'connector') return { ok: false, error: OWN_CREDENTIALS_NEEDED };
  const listed = await bitbucketAccountCall(account, `${hooksPath(account.workspace)}?pagelen=100`);
  if (!listed.ok) return listed;
  if (listed.status !== 200) return { ok: false, error: refusal(account, listed.status) };
  const values =
    isRecord(listed.body) && Array.isArray(listed.body.values) ? listed.body.values : [];
  return { ok: true, hooks: values };
}

/**
 * why: these are only words for the registration's dialog, so the map is
 * empty when `GET /hook_events/workspace` cannot be read.
 */
async function eventDescriptions(account: BitbucketAccount): Promise<Map<string, string>> {
  const described = new Map<string, string>();
  const listed = await bitbucketAccountCall(account, '/hook_events/workspace?pagelen=100');
  if (!listed.ok || listed.status !== 200 || !isRecord(listed.body)) return described;
  const values = Array.isArray(listed.body.values) ? listed.body.values : [];
  for (const value of values.filter(isRecord)) {
    if (isString(value.event) && isString(value.description))
      described.set(value.event, value.description);
  }
  return described;
}

export function webhookEvents(described: Map<string, string> = new Map()): WebhookEvent[] {
  const acted = new Set<string>(BITBUCKET_ACTED_EVENTS);
  return BITBUCKET_WEBHOOK_EVENTS.map((key) => ({
    key,
    acted: acted.has(key),
    description: described.get(key) ?? '',
  }));
}

export async function readWorkspaceWebhook(
  account: BitbucketAccount,
  origin: string
): Promise<WorkspaceWebhook> {
  const { workspace } = account;
  const url = bitbucketWebhookUrl(origin);
  const listed = await listHooks(account);
  if (!listed.ok) {
    return { workspace, status: 'unreadable', reason: listed.error, url, events: webhookEvents() };
  }
  const events = webhookEvents(await eventDescriptions(account));
  const found = hookToHere(listed.hooks, url);
  if (!found) return { workspace, status: 'missing', url, events };
  return {
    workspace,
    status: found.complete ? 'registered' : 'outdated',
    url,
    events,
    hook: { active: found.active, events: found.events },
  };
}

/** vendor: Bitbucket never shows a stored secret, so it is written each time. */
export async function registerWorkspaceWebhook(
  account: BitbucketAccount,
  origin: string,
  secret: string
): Promise<{ ok: true; created: boolean } | { ok: false; error: string }> {
  const listed = await listHooks(account);
  if (!listed.ok) return listed;
  const url = bitbucketWebhookUrl(origin);
  const uid = hookToHere(listed.hooks, url)?.uid || undefined;
  const written = await bitbucketAccountCall(account, hooksPath(account.workspace, uid), {
    method: uid ? 'PUT' : 'POST',
    json: {
      description: HOOK_DESCRIPTION,
      url,
      active: true,
      secret,
      events: [...BITBUCKET_WEBHOOK_EVENTS],
    },
  });
  if (!written.ok) return written;
  if (written.status !== 200 && written.status !== 201) {
    // vendor: Bitbucket says why it turned a webhook down (an address it cannot reach, say).
    const said = isRecord(written.body) && isRecord(written.body.error) ? written.body.error : {};
    const why = typeof said.message === 'string' && written.status === 400 ? said.message : '';
    return {
      ok: false,
      error: why ? `Bitbucket refused the webhook: ${why}` : refusal(account, written.status),
    };
  }
  return { ok: true, created: !uid };
}
