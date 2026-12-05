/**
 * The workspace webhook pull request watches hear through. Bitbucket
 * sends nothing to Renkei until a webhook says to; one on a workspace
 * covers every repository in it, now and later, so an administrator
 * registers it once from the Bitbucket connector's page
 * (api/admin/connectors/atlassian-bitbucket/webhooks) instead of
 * someone adding one to each repository by hand.
 *
 * Both calls go out under the administrator's own Bitbucket connection,
 * which must carry the `webhook` scope and belong to an administrator of
 * the workspace: Bitbucket refuses the rest. The webhook is created with
 * the connector's webhook secret, so Bitbucket signs each delivery and
 * the receiving route verifies it (lib/bitbucket-webhook.ts).
 */

import type { BitbucketAuth } from '@/lib/mcp-tools/bitbucket/bitbucket-auth';
import { bbJson, str, values } from '@/lib/mcp-tools/bitbucket/client';
import { listUserWorkspaces } from '@/lib/mcp-tools/bitbucket/workspaces';
import { BITBUCKET_WEBHOOK_EVENTS } from '@/lib/bitbucket-webhook';

const SCOPES = ['webhook'] as const;
const HOOK_DESCRIPTION = 'Renkei: pull request pipelines and reviews';

/**
 * Where a workspace stands: `registered` has a live webhook to this
 * deployment sending every event Renkei queues; `outdated` has one that
 * is switched off or misses an event; `missing` has none; `not-admin`
 * and `unreadable` could not be looked at (the person does not
 * administer it, or Bitbucket refused the read — `reason` says why).
 */
export type WorkspaceHookStatus =
  'registered' | 'outdated' | 'missing' | 'not-admin' | 'unreadable';

export interface WorkspaceHook {
  slug: string;
  name: string;
  status: WorkspaceHookStatus;
  reason?: string;
}

/** The address a webhook delivers to. */
export function bitbucketWebhookUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/api/webhooks/bitbucket`;
}

/** A URL without its query: a webhook added by hand may carry `?secret=`. */
function withoutQuery(url: string): string {
  return url.split('?')[0].replace(/\/+$/, '');
}

/** The webhook among a workspace's that delivers to this deployment, and whether it is complete. */
export function hookToHere(
  hooks: Record<string, unknown>[],
  url: string
): { uid: string; complete: boolean } | null {
  const hook = hooks.find((candidate) => withoutQuery(str(candidate.url)) === withoutQuery(url));
  if (!hook) return null;
  const events = Array.isArray(hook.events) ? hook.events : [];
  return {
    uid: str(hook.uuid),
    complete: hook.active === true && BITBUCKET_WEBHOOK_EVENTS.every((key) => events.includes(key)),
  };
}

/** A workspace's webhooks, or one of them. */
function hooksPath(workspace: string, uid?: string): string {
  const base = `/workspaces/${encodeURIComponent(workspace)}/hooks`;
  return uid ? `${base}/${encodeURIComponent(uid)}` : base;
}

/** Every workspace the person belongs to, and where its webhook stands. */
export async function listWorkspaceHooks(
  auth: BitbucketAuth,
  origin: string
): Promise<{ ok: true; workspaces: WorkspaceHook[] } | { ok: false; error: string }> {
  const listed = await listUserWorkspaces(auth, ['account']);
  if (!listed.ok) return listed;
  const url = bitbucketWebhookUrl(origin);
  const workspaces = await Promise.all(
    listed.workspaces.map(
      async ({ slug, name, administrator, permission }): Promise<WorkspaceHook> => {
        // The membership listing says who administers; the fallback names a permission.
        const admin = permission ? permission === 'owner' : administrator === true;
        if (!admin) return { slug, name, status: 'not-admin' };
        const hooks = await bbJson(auth, SCOPES, `${hooksPath(slug)}?pagelen=100`);
        if (!hooks.ok) return { slug, name, status: 'unreadable', reason: hooks.error };
        const found = hookToHere(values(hooks.body), url);
        return {
          slug,
          name,
          status: !found ? 'missing' : found.complete ? 'registered' : 'outdated',
        };
      }
    )
  );
  return { ok: true, workspaces };
}

/**
 * Register the workspace's webhook to this deployment, or bring the one
 * it has up to date: the address, the events, switched on, and the
 * secret (Bitbucket never shows a stored one, so it is written each time).
 */
export async function registerWorkspaceHook(
  auth: BitbucketAuth,
  workspace: string,
  origin: string,
  secret: string
): Promise<{ ok: true; created: boolean } | { ok: false; error: string }> {
  const url = bitbucketWebhookUrl(origin);
  const hooks = await bbJson(auth, SCOPES, `${hooksPath(workspace)}?pagelen=100`);
  if (!hooks.ok) return hooks;
  const found = hookToHere(values(hooks.body), url);
  const written = await bbJson(auth, SCOPES, hooksPath(workspace, found?.uid || undefined), {
    method: found?.uid ? 'PUT' : 'POST',
    json: {
      description: HOOK_DESCRIPTION,
      url,
      active: true,
      secret,
      events: [...BITBUCKET_WEBHOOK_EVENTS],
    },
    // The body carries the webhook secret.
    withholdBody: true,
  });
  if (!written.ok) return written;
  return { ok: true, created: !found?.uid };
}
