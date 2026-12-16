/**
 * invariant: the trail holds a person changing what the platform is for
 * them: signing in or out, connecting or disconnecting a connector,
 * creating, changing or deleting an agent. Using the platform does not
 * belong. Tool calls, searches and page views are usage, not audit, and
 * adding them here would drown the trail an operator actually reads.
 *
 * why: recording is fire-and-forget, the same trade `usage-tracking.ts`
 * makes. An audit insert must never fail or slow the action it describes,
 * so the write is not awaited and a failure is logged rather than surfaced.
 * The cost, a lost row if the process dies mid-flight, is acceptable for a
 * trail; anything needing guaranteed capture belongs in the acting
 * transaction.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export type AuditAction =
  | 'user.signed_in'
  | 'user.signed_out'
  /** invariant: details: subject, counts. */
  | 'user.sessions_revoked'
  /** invariant: details: format (zip or profile) and counts. */
  | 'user.data_exported'
  /**
   * invariant: a person's export was fetched ahead of a tap (the share sheet
   * in a home-screen app): it reached their device, and they may or may not
   * have kept it. A `user.data_exported` with `via: 'share-sheet'` follows
   * when they did. details: format and counts.
   */
  | 'user.data_export_prepared'
  /** invariant: details: sources and counts. */
  | 'user.data_imported'
  | 'connector.connected'
  | 'connector.disconnected'
  | 'connector.audience_updated'
  | 'connector.configured'
  | 'agent.created'
  | 'agent.updated'
  | 'agent.enabled'
  | 'agent.disabled'
  | 'agent.deleted'
  /** invariant: details: scope, status or runIds, outcome. */
  | 'agent.runs_halted'
  | 'agent.shared'
  | 'agent.unshared'
  | 'agent.access_granted'
  | 'agent.access_revoked'
  /** invariant: details: subjects, groups. */
  | 'agent.audience_changed'
  | 'agent.copied'
  | 'settings.updated'
  /** invariant: details: modelId, provider, model, baseUrl, keyReplaced. */
  | 'llm_model.configured'
  | 'llm_model.deleted'
  /**
   * security: details name where chat attachment storage points (account,
   * container, endpoint), never the key.
   */
  | 'storage.configured'
  | 'sandboxes.configured'
  | 'sandboxes.image_prepared'
  /** invariant: details: issuer. */
  | 'oidc.provider_replaced'
  /** invariant: details: changed. */
  | 'token_limits.updated'
  | 'briefing_settings.updated'
  /** invariant: details: subject, exempt. */
  | 'token_limits.exemption_changed'
  /** invariant: details: subject, period, tokens, expiresAt. */
  | 'token_limits.boost_granted'
  | 'token_limits.boost_revoked'
  /** invariant: details: clientId, redirectTarget. */
  | 'oauth.consent_granted'
  /** invariant: details: clientId, redirectTarget. */
  | 'oauth.consent_denied'
  /** invariant: details: clientId, redirectUris. */
  | 'oauth.client_registered'
  | 'knowledge.reindex.started'
  | 'knowledge.reindex.paused'
  | 'knowledge.reindex.resumed'
  | 'sanitizer.script_saved'
  | 'sanitizer.script_deleted'
  | 'fileshare.created'
  | 'fileshare.updated'
  | 'fileshare.deleted'
  | 'fileshare.connected'
  | 'fileshare.disconnected'
  | 'mcp.server.created'
  | 'mcp.server.updated'
  | 'mcp.server.deleted'
  | 'mirth.instance.created'
  | 'mirth.instance.updated'
  | 'mirth.instance.deleted'
  /**
   * security: an admin saved an instance with transport security switched
   * off: certificate verification off, plaintext HTTP allowed, or both
   * (details: modes, baseUrl, environment). Only a non-production instance
   * on a private host gets this far (lib/insecure-transport.ts), and the
   * event is written on every save that keeps it on.
   */
  | 'mirth.instance.insecure_transport_enabled'
  | 'mirth.connected'
  | 'mirth.disconnected'
  | 'admanager.instance.created'
  | 'admanager.instance.updated'
  | 'admanager.instance.deleted'
  | 'admanager.instance.insecure_transport_enabled'
  | 'admanager.connected'
  | 'admanager.disconnected'
  /**
   * security: the OnBase or OnBase Administration connector was saved with
   * plaintext HTTP allowed. details: connector, modes, urls.
   */
  | 'onbase.insecure_transport_enabled'
  | 'encryption-key.enrolled'
  | 'encryption-key.rotated'
  | 'encryption-key.automation-revoked'
  | 'encryption-key.automation-renewed'
  | 'encryption-key.device-approved'
  | 'encryption-key.device-denied'
  | 'cli.sign-in-accepted'
  | 'cli.sign-in-denied'
  | 'encryption-key.shredded'
  /**
   * invariant: the organization's key (user-keys, organization-key.ts):
   * made by the first admin to sign in, given to a later admin through one
   * who holds it, and taken from a person who is no longer an admin.
   */
  | 'organization-key.created'
  | 'organization-key.joined'
  | 'organization-key.left'
  | 'organization-account.created'
  | 'organization-account.connected'
  | 'organization-account.changed'
  | 'organization-account.removed'
  | 'sandbox.secret.created'
  | 'sandbox.secret.unlocked'
  | 'sandbox.secret.locked'
  | 'sandbox.secret.revoked'
  | 'code.space.created'
  | 'code.space.cloned'
  | 'code.space.deleted'
  | 'code.env.replaced'
  | 'code.env.deleted'
  /** invariant: details: requestedBytes. */
  | 'code.size_requested'
  /** invariant: details: decision, requestedBytes. */
  | 'code.size_request_decided'
  | 'code.pipelines.enabled'
  | 'code.pipelines.disabled'
  /** invariant: details: which keys were added, changed, removed. */
  | 'code.pipelines.variables.replaced'
  /** invariant: details: which org, which types, how many components. */
  | 'code.salesforce.pulled'
  /**
   * security: pipeline variables or secrets saved from a space's
   * Environments page; names only, never a value.
   */
  | 'code.variables.saved'
  | 'code.pipelines.run'
  | 'code.pipelines.file.committed'
  /**
   * security: a GitHub repository's Actions switch, variables or workflow
   * file, changed from a code space's page or its chat. details: keys, never
   * values.
   */
  | 'code.actions.enabled'
  | 'code.actions.disabled'
  | 'code.actions.variables.replaced'
  | 'code.actions.file.committed'
  /** invariant: details: spaceId, chatId, number. */
  | 'code.pr.subscribed'
  | 'code.pr.unsubscribed'
  /** invariant: details: spaceId, chatId, number, headSha. */
  | 'code.pr.merged'
  | 'code.services.started'
  | 'code.services.stopped'
  | 'code.previews.started'
  | 'code.previews.stopped'
  | 'code.previews.opened'
  | 'code.files.uploaded'
  | 'code.files.transfer_started'
  | 'code.files.downloaded'
  | 'code.files.saved'
  | 'code.files.created'
  | 'code.files.folder-created'
  | 'code.files.deleted'
  | 'code.files.renamed'
  | 'code.notebook.run'
  | 'code.commit'
  | 'code.push'
  | 'code.branch_switch'
  /** invariant: details: branch, remote, worktree. */
  | 'code.branch_cleaned_up'
  | 'code.discard_changes'
  | 'ci.block_published'
  | 'ci.block_deleted'
  | 'ci.environments_saved'
  /**
   * security: an environment's health token issued (in place of any
   * before) or taken away; never the token.
   */
  | 'ci.health_token_issued'
  | 'ci.health_token_revoked'
  | 'ci.pipeline_saved'
  | 'ci.pipeline_written'
  | 'ci.pipeline_pull_request'
  | 'ci.promotion_opened'
  | 'ci.promotion_merged'
  | 'ci.target_saved'
  | 'ci.target_deleted'
  /**
   * security: a host's CI service account saved or forgotten; its secret is
   * never in the event.
   */
  | 'ci.account_saved'
  | 'ci.account_removed';

export interface AuditEventInput {
  /** invariant: an OIDC subject. */
  actorSubject: string | null;
  action: AuditAction;

  targetKind?: string;
  /** example: a grant provider key, an agent's name. */
  targetLabel?: string;
  /** security: small structured extras (e.g. { byAdmin: true, subject }); never content. */
  details?: Record<string, unknown>;
}

export function recordAuditEvent(event: AuditEventInput): void {
  // why: resolving the store or starting the write can throw synchronously
  // (no database configured); either way it is the same logged shrug.
  void Promise.resolve()
    .then(() =>
      getDataStore().auditEvents.record({
        id: randomUUID(),
        actorSubject: event.actorSubject,
        action: event.action,
        targetKind: event.targetKind ?? null,
        targetLabel: event.targetLabel?.slice(0, 200) ?? null,
        details: event.details ?? null,
      })
    )
    .catch(async (error: unknown) => {
      const actor = event.actorSubject ? await whoIs(event.actorSubject) : null;
      logger.warn(
        'the audit event {action}{byWhom}{onTarget} was not recorded; the audit trail is missing it: {error}',
        {
          component: 'audit',
          ...(actor ?? {}),
          byWhom: actor ? ` by ${actor.actor}` : '',
          action: event.action,
          onTarget: event.targetLabel
            ? ` on ${event.targetKind ?? 'the'} "${event.targetLabel}"`
            : '',
          ...(event.targetKind ? { targetKind: event.targetKind } : {}),
          ...(event.targetLabel ? { targetLabel: event.targetLabel } : {}),
          error: error instanceof Error ? error.message : String(error),
        }
      );
    });
}
