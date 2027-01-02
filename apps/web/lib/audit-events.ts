/**
 * Recording platform actions to the tenant audit trail (migration 038).
 *
 * What belongs here: a person changing what the platform IS for them —
 * signing in or out, connecting or disconnecting a connector, creating,
 * changing or deleting an agent. What does not: using the platform. Tool
 * calls, searches and page views are usage, not audit, and adding them here
 * would drown the trail an operator actually reads.
 *
 * Recording is fire-and-forget, the same trade `usage-tracking.ts` makes: an
 * audit insert must never fail or slow the action it describes, so the write
 * is not awaited and a failure is logged rather than surfaced. The cost — a
 * lost row if the process dies mid-flight — is acceptable for a trail;
 * anything needing guaranteed capture belongs in the acting transaction.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export type AuditAction =
  | 'user.signed_in'
  | 'user.signed_out'
  /** A person set an authenticator app or a passkey up as their second step (details: kind). */
  | 'user.second_step_added'
  /** An operator ended every session and MCP token of a person (details: subject, counts). */
  | 'user.sessions_revoked'
  /** An administrator deactivated a person (details: subject, and what ended). */
  | 'user.deactivated'
  /** An administrator put a deactivated person back (details: subject). */
  | 'user.reactivated'
  /** An administrator stopped a person's webhooks (details: subject, counts). */
  | 'user.webhooks_stopped'
  /** A person downloaded their own data (details: format — zip or profile — and counts). */
  | 'user.data_exported'
  /**
   * A person's export was fetched ahead of a tap (the share sheet in a
   * home-screen app): it reached their device, and they may or may not have
   * kept it. A `user.data_exported` with `via: 'share-sheet'` follows when
   * they did (details: format and counts).
   */
  | 'user.data_export_prepared'
  /** A person imported chats or memories from another assistant (details: sources and counts). */
  | 'user.data_imported'
  | 'connector.connected'
  | 'connector.disconnected'
  | 'connector.audience_updated'
  /** An org-wide connector's credentials or settings were saved by an admin. */
  | 'connector.configured'
  | 'agent.created'
  | 'agent.updated'
  | 'agent.enabled'
  | 'agent.disabled'
  | 'agent.deleted'
  /** An operator halted runs from the org-wide queue (details: scope, status or runIds, outcome). */
  | 'agent.runs_halted'
  | 'agent.shared'
  | 'agent.unshared'
  | 'agent.access_granted'
  | 'agent.access_revoked'
  /** An admin said who one of the organization's bots is open to (details: subjects, groups). */
  | 'agent.audience_changed'
  | 'agent.copied'
  | 'settings.updated'
  /** An administrator changed a person's roles, or marked them external or not (details: subject, roles, external). */
  | 'access.changed'
  /** An administrator made, changed or removed a role (details: role, permissions). */
  | 'role.saved'
  | 'role.removed'
  /** A project manager invited someone from outside, or an invite was ended or taken up (details: project, email, role). */
  /** A person linked or removed one of their own logins, changed their password, or removed a second step (details: provider or kind). */
  | 'login.linked'
  | 'login.removed'
  | 'password.changed'
  | 'second_step.removed'
  /** An administrator cleared a person's second step so they can set one up again (details: subject). */
  | 'second_step.reset'
  /** A person's email was proven theirs (details: by a mailed code, or by an administrator). */
  | 'email.verified'
  /** An administrator made a link with which a person chooses a new password (details: subject). */
  | 'password.reset_link'
  | 'invite.created'
  | 'invite.revoked'
  | 'invite.accepted'
  /** An operator saved an LLM model config (details: modelId, provider, model, baseUrl, keyReplaced). */
  | 'llm_model.configured'
  | 'llm_model.deleted'
  /** An operator pointed chat attachment storage somewhere (details: account, container, endpoint — never the key). */
  | 'storage.configured'
  | 'sandboxes.configured'
  | 'sandboxes.image_prepared'
  /** An operator replaced the identity provider (details: issuer). */
  | 'oidc.provider_replaced'
  /** An operator changed the token limits: the weekly or monthly limit, the weekly reset, a model's limit (details: changed). */
  | 'token_limits.updated'
  | 'briefing_settings.updated'
  /** An operator exempted a person from the token limits, or put them back under them (details: subject, exempt). */
  | 'token_limits.exemption_changed'
  /** An operator granted a person extra tokens for the week or month in progress (details: subject, period, tokens, expiresAt). */
  | 'token_limits.boost_granted'
  | 'token_limits.boost_revoked'
  /** A person allowed an MCP client to act as them (details: clientId, redirectTarget). */
  | 'oauth.consent_granted'
  /** A person refused an MCP client on the consent page (details: clientId, redirectTarget). */
  | 'oauth.consent_denied'
  /** A client registered itself through dynamic client registration (details: clientId, redirectUris). */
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
   * An admin saved an instance with transport security switched off —
   * certificate verification off and/or plaintext HTTP allowed (details:
   * modes, baseUrl, environment). Only a non-production instance on a
   * private host gets this far (lib/insecure-transport.ts); the event is
   * written on every save that keeps it on.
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
  /** The OnBase or OnBase Administration connector was saved with plaintext HTTP allowed (details: connector, modes, urls). */
  | 'onbase.insecure_transport_enabled'
  /**
   * A person's encryption key (docs/delegate-key-design.md): enrolled on
   * their first sign-in, replaced by rotation, their agents' delegation
   * revoked, another device approved to hold it.
   */
  | 'encryption-key.enrolled'
  | 'encryption-key.rotated'
  | 'encryption-key.automation-revoked'
  /** The automation delegations were replaced (a sign-in, a renewal, a window change). */
  | 'encryption-key.automation-renewed'
  | 'encryption-key.device-approved'
  | 'encryption-key.device-denied'
  | 'cli.sign-in-accepted'
  | 'cli.sign-in-denied'
  | 'encryption-key.shredded'
  /** The person said their key was lost and started over with a new one (api/keys/lost). */
  | 'encryption-key.lost'
  /**
   * The organization's key (user-keys, organization-key.ts): made by the
   * first admin to sign in, given to a later admin through one who holds
   * it, and taken from a person who is no longer an admin.
   */
  | 'organization-key.created'
  | 'organization-key.joined'
  | 'organization-key.left'
  /**
   * The organization's connector accounts (lib/organization-accounts): a
   * service account added, signed in, changed (its ceiling, or who may
   * use it) or taken away.
   */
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
  /** A person asked for a larger checkout on a code space (details: requestedBytes). */
  | 'code.size_requested'
  /** A person reported a problem to the administrators; an administrator removed reports (details: count). */
  | 'report.filed'
  | 'report.removed'
  /** An admin approved or denied that ask (details: decision, requestedBytes). */
  | 'code.size_request_decided'
  /** A repository's Pipelines switch or variables, changed from a code space's page. */
  | 'code.pipelines.enabled'
  | 'code.pipelines.disabled'
  /** A variable set replaced from its text box: which keys were added, changed, removed. */
  | 'code.pipelines.variables.replaced'
  /** Metadata pulled from a Salesforce org into a code space's checkout, from its chat: which org, which types, how many components. */
  | 'code.salesforce.pulled'
  /** Pipeline variables or secrets saved from a space's Environments page; names only, never a value. */
  | 'code.variables.saved'
  /** A pipeline run started from a branch's Runs tab on a code space's Environments page. */
  | 'code.pipelines.run'
  /** A bitbucket-pipelines.yml committed from the page, from a template or edited. */
  | 'code.pipelines.file.committed'
  /** A GitHub repository's Actions switch, variables or workflow file, changed from a code space's page or its chat (details: keys, never values). */
  | 'code.actions.enabled'
  | 'code.actions.disabled'
  | 'code.actions.variables.replaced'
  | 'code.actions.file.committed'
  /** A chat subscribed to, or stopped watching, a pull request's pipelines and reviews (details: spaceId, chatId, number). */
  | 'code.pr.subscribed'
  | 'code.pr.unsubscribed'
  /** A pull request merged from a chat, past the merge gate (details: spaceId, chatId, number, headSha). */
  | 'code.pr.merged'
  /** A service container started or stopped from a code space's Services page. */
  | 'code.services.started'
  | 'code.services.stopped'
  /** A preview (the space's own server, served through the app) started or stopped from a code space's routes. */
  | 'code.previews.started'
  | 'code.previews.stopped'
  | 'code.previews.opened'
  | 'code.files.uploaded'
  /** A stored file started on its way into a checkout in the background (lib/transfers). */
  | 'code.files.transfer_started'
  /** A file or folder of a checkout, or the whole checkout, downloaded as the person's offline copy. */
  | 'code.files.downloaded'
  /** A file saved from the code pane into the checkout, uncommitted. */
  | 'code.files.saved'
  /** An empty file created from the tree's "New file", uncommitted. */
  | 'code.files.created'
  /** An empty folder created from the tree's "New file" — a trailing "/". */
  | 'code.files.folder-created'
  /** A file or folder removed from the checkout's working tree. */
  | 'code.files.deleted'
  /** A file or folder renamed or moved within the checkout's working tree. */
  | 'code.files.renamed'
  /** A kernel started on the sandbox for a notebook, to run its cells from the code pane. */
  | 'code.notebook.run'
  | 'code.commit'
  | 'code.push'
  | 'code.branch_switch'
  /** A chat cleaned up one of its own branches: on the remote, here, and its worktree with its own (details: branch, remote, worktree). */
  | 'code.branch_cleaned_up'
  /** Every uncommitted change on the checkout discarded (git reset --hard + clean -fd). */
  | 'code.discard_changes'
  /** A CI building block's draft published as its next version (Organization → Building blocks). */
  | 'ci.block_published'
  | 'ci.block_deleted'
  /** A CI target added or changed (Organization → Targets). */
  /** A code space's environments or their branches changed (its Environments page). */
  | 'ci.environments_saved'
  /** An environment's health token issued (in place of any before) or taken away; never the token. */
  | 'ci.health_token_issued'
  | 'ci.health_token_revoked'
  | 'ci.pipeline_saved'
  /** A chat wrote a branch's built pipeline file into its checkout, uncommitted. */
  | 'ci.pipeline_written'
  | 'ci.pipeline_pull_request'
  | 'ci.promotion_opened'
  | 'ci.promotion_merged'
  | 'ci.target_saved'
  | 'ci.target_deleted'
  /** A host's CI service account saved or forgotten; its secret is never in the event. */
  | 'ci.account_saved'
  | 'ci.account_removed';

export interface AuditEventInput {
  /** OIDC subject of who did it. */
  actorSubject: string | null;
  action: AuditAction;
  /** 'connector' | 'agent' — what kind of thing was acted on. */
  targetKind?: string;
  /** The thing itself: a grant provider key, an agent's name. */
  targetLabel?: string;
  /** Small structured extras (e.g. { byAdmin: true, subject }); never content. */
  details?: Record<string, unknown>;
}

export function recordAuditEvent(event: AuditEventInput): void {
  // Resolving the store or starting the write can throw synchronously (no
  // database configured); either way it is the same logged shrug.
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
