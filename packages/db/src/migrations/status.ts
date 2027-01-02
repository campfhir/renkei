/**
 * Whether the database schema is as new as the code expecting it.
 *
 * Migrations are run as a deliberate, separate step — the migrate service sits
 * behind a compose profile so that starting the gateway never applies them as a
 * side effect. The gap that leaves is an operator pulling new images and
 * starting the app without running it: the app boots, serves traffic, and the
 * mismatch first shows up as an opaque 500 to whoever tries to register an MCP
 * client, with `column "client_secret_hash" of relation "oauth_clients" does not
 * exist` buried in the container log.
 *
 * So the app checks at startup and says so, and reports it on /api/health where
 * a deploy or a healthcheck can gate on it. It does not migrate anything, and it
 * does not refuse to boot: which pending migration matters depends on which code
 * paths are in use, and that judgement belongs to whoever is deploying.
 *
 * The expected set is a list in code rather than a read of the migrations
 * directory. Kysely's FileMigrationProvider imports every file in that folder at
 * runtime, which does not survive bundling — the files are not in the server
 * build, and `@/` aliases in them do not resolve outside it. A list cannot drift
 * unnoticed either: status.test.ts compares it against the directory.
 */

import { sql } from 'kysely';
import { getDatabase } from '../client';

/**
 * Every migration this build expects, in order.
 *
 * Add a migration, add it here. The test guards the pairing, so forgetting
 * fails the suite rather than silently reporting a schema as up to date.
 */
export const EXPECTED_MIGRATIONS = [
  '001-init',
  '002-tenant-domains-and-grants',
  '003-sessions-and-audit',
  '004-add-role-map',
  '005-update-oidc-role-mapping',
  '006-bored-logs-schema',
  '007-oauth-clients',
  '008-token-refresh-locks',
  '009-sessions-and-token-identity',
  '010-provider-grants',
  '011-hash-refresh-tokens',
  '012-hash-client-secrets',
  '013-events',
  '014-provider-refresh-locks',
  '015-actionable-items',
  '016-connector-configs',
  '017-settings',
  '018-knowledge-chunks',
  '019-identities',
  '020-pending-oauth-provider',
  '021-pending-oauth-scopes',
  '022-grant-scope-provenance',
  '023-webhook-subscriptions',
  '024-actionable-items-archive',
  '025-email-sanitizer',
  '026-email-banner-patterns',
  '027-knowledge-source-at',
  '028-content-watches',
  '029-seed-classifier-rules',
  '030-embedding-queue',
  '031-knowledge-ref-prefix-index',
  '032-tool-calls',
  '033-llm-model-configs',
  '034-agents',
  '035-agent-runs',
  '036-agent-jobs-queue',
  '037-tool-call-error-summary',
  '038-audit-events',
  '039-email-cleaner-scripts',
  '040-agent-token-provenance',
  '041-actionable-items-owner-kind',
  '042-schedule-multi-rule',
  '043-schedule-calendars',
  '044-agent-memories',
  '045-agent-share-token',
  '046-mail-bulk-jobs',
  '047-upload-slots',
  '048-agent-trigger-firings',
  '049-agent-run-counters',
  '050-agent-run-failure-counters',
  '051-agent-run-step-iterations',
  '052-agent-guardrails',
  '053-approval-pauses',
  '054-cleaner-script-content-kinds',
  '055-banner-phrases-to-scripts',
  '056-cleaner-script-compiled',
  '057-webex-sent-messages',
  '058-agent-drafts',
  '059-agent-notifications',
  '060-user-preferences',
  '061-file-shares',
  '062-file-share-user-credentials',
  '063-pending-oauth-code-verifier',
  '064-agent-access-grants',
  '065-drop-agent-share-token',
  '066-agent-note-scope',
  '067-push-subscriptions',
  '069-agent-can-ask-questions',
  '070-actionable-items-attempt',
  '071-agent-run-step-tokens',
  '072-agent-run-counter-tokens',
  '073-agent-run-cancellation',
  '074-sandbox-files',
  '075-sandbox-files-batch-id',
  '076-batch-jobs',
  '077-batch-job-messages-queue',
  '078-batch-job-scheduling',
  '079-knowledge-search-text',
  '080-knowledge-keywords',
  '081-webex-dirty-windows',
  '082-knowledge-reindex-runs',
  '083-agent-run-log',
  '084-agent-optimizations',
  '085-llm-calls',
  '086-tool-calls-agent',
  '087-usage-ledger-backfill',
  '088-agent-notifications-meta',
  '089-batch-processed-files',
  '090-sandbox-secrets',
  '091-mcp-token-roles',
  '092-chat',
  '093-prompt-libraries',
  '094-chat-attachment-origin',
  '095-chat-user-memories',
  '096-run-token-tools',
  '097-llm-cache-tokens',
  '098-llm-calls-model',
  '099-agent-run-resume',
  '100-idp-groups',
  '101-sandbox-workspaces',
  '102-code-projects',
  '103-chat-summaries',
  '104-chat-turn-kind',
  '105-chat-turn-stage',
  '106-mirth-instances',
  '107-mirth-permissions',
  '108-knowledge-embedding-ann',
  '109-chat-tool-permissions',
  '110-voice-usage',
  '111-chat-auto-mode',
  '112-chat-subagent-runs',
  '113-chat-turn-subagent-usage-backfill',
  '114-coach-mark-progress',
  '115-code-project-templates',
  '116-actionable-items-full-history-index',
  '117-chat-presence',
  '118-chat-subagent-runs-model',
  '119-code-project-active-chat',
  '120-jira-admin-change-requests',
  '121-pipeline-templates',
  '122-code-project-services',
  '123-code-language-gaps',
  '124-jira-admin-space-templates',
  '125-call-timing',
  '126-admanager-instances',
  '127-pr-pipeline-subscriptions',
  '128-chat-widget-decisions',
  '129-chat-turn-resume',
  '130-chat-queued-sends',
  '131-sandbox-size-requests',
  '132-image-usage',
  '133-user-encryption-keys',
  '134-user-own-keys',
  '135-drop-mail-calendar-chunks',
  '136-delegate-git-tickets',
  '137-drop-todo-chunks',
  '138-held-keys-and-delegations',
  '141-phi-access-events',
  '144-delegate-access-and-device-asks',
  '145-delegate-signing-keys',
  '146-tenant-bootstrap-and-domain-verification',
  '147-refresh-token-rotation',
  '150-file-share-host-key',
  '151-oauth-consent-requests',
  '152-sandbox-feature-settings',
  '153-single-organization',
  '154-explicit-groups-claim',
  '155-instruction-agents',
  '156-sandbox-crawls',
  '157-chat-request-overhead',
  '158-chat-worktrees',
  '159-mcp-servers',
  '160-pending-signin-connector',
  '161-salesforce-admin-change-requests',
  '162-chat-auto-title',
  '163-artifacts',
  '164-artifact-digest',
  '165-chat-drafts',
  '166-admin-change-queue',
  '167-artifact-ocr',
  '168-document-usage',
  '169-sandbox-scope',
  '170-temporary-chats',
  '171-chat-tasks',
  '172-drop-email-ingest-jobs',
  '173-prompt-library-scope',
  '174-queue-job-indexes',
  '175-token-limits',
  '176-chat-project-model',
  '177-audit-events-append-only',
  '178-artifact-bulk-jobs',
  '179-sandbox-instances',
  '180-sandboxes',
  '181-sandbox-archives',
  '182-sandbox-subjects',
  '183-ci-blocks',
  '184-ci-targets',
  '185-ci-pipelines',
  '186-ci-deployments',
  '187-drop-pipeline-templates',
  '188-fabric-operations',
  '189-fabric-ci-blocks',
  '190-ci-assistant-jobs',
  '191-ci-environments',
  '192-ci-repo-keys',
  '193-ci-health-checkins',
  '194-ci-health-announced',
  '195-chat-agents',
  '196-locked-high-risk-tools',
  '197-chat-tool-permissions',
  '198-chat-project-tool-permissions',
  '199-agent-allowed-actions',
  '200-salesforce-ci-blocks',
  '201-pr-subscription-wakes',
  '202-sandbox-build',
  '203-background-activity',
  '204-salesforce-ci-blocks-cli',
  '205-mcp-server-connectors',
  '206-uploads',
  '207-file-transfers',
  '208-upload-slot-parts',
  '209-code-themes',
  '210-pr-subscription-expiry',
  '211-pr-subscription-branch',
  '212-notification-kind-width',
  '213-pr-event-stopped',
  '214-pr-event-closed',
  '215-run-token-connectors',
  '216-agent-connector-instances',
  '217-jsm-own-connector-key',
  '218-content-watch-readers',
  '219-local-code-projects',
  '220-code-machines',
  '221-cli-sign-ins',
  '222-briefings',
  '223-code-machine-sends-queue',
  '224-code-machine-files',
  '225-chat-turn-send-id',
  '226-oauth-code-spent-marker',
  '227-chat-members-and-teammates',
  '228-agent-run-title',
  '229-agent-share-kinds',
  '230-organization-key',
  '231-organization-accounts',
  '232-run-token-asked-by',
  '233-organization-bot-audience',
  '234-run-log-asked-by',
  '235-photos',
  '236-spaces',
  '237-space-sandbox-keys',
  '238-audit-spaces',
  '239-projects',
  '240-project-charter-and-sign-off',
  '241-project-sponsors',
  '242-project-bots',
  '243-project-bots-lead',
  '244-project-ask',
  '245-project-updates',
  '246-organization-sharepoint-accounts',
  '247-project-deliverable-tickets',
  '248-project-sharepoint',
  '249-project-file-moves',
  '250-project-file-details',
  '251-space-agent-code-grants',
  '252-llm-call-breakdown',
  '253-llm-call-chat',
  '254-app-themes',
  '255-ci-repositories',
  '256-pr-merge-watch',
  '257-briefing-done',
  '258-project-blocked-and-edited-updates',
  '259-project-risks-and-closing',
  '260-project-asks-decisions-followers',
  '261-project-milestone-color',
  '262-tool-script-runs',
  '263-reports',
  '264-artifact-versions',
  '265-artifact-comments',
  '266-artifact-sources',
  '267-knowledge-scope-key',
  '268-content-watch-drive-type',
  '269-chat-suggestions',
  '270-person-context',
  '271-teams',
  '272-team-shares',
  '273-team-summaries',
  '274-team-summary-notes',
  '275-chat-kind',
  '276-logins-and-sign-in-providers',
  '277-organization-sign-in-provider',
  '278-roles-and-permissions',
  '279-project-invites',
  '280-password-logins',
  '281-password-resets',
  '282-email-checks',
  '283-usernames-and-verified-email',
  '284-message-signing-keys',
  '285-sign-in-logos',
  '286-bot-audience-roles',
  '287-role-token-limits-and-account-roles',
  '288-deactivated-people-and-webhook-stops',
  '289-roles-are-given-in-renkei',
  '290-finer-permissions',
  '291-invites-carry-roles-and-access-requests',
];

export interface MigrationStatus {
  /** Expected by this build, absent from this database. */
  pending: string[];
  applied: number;
  /** Set when the check itself could not run — unknown, not up to date. */
  error?: string;
}

export async function getMigrationStatus(): Promise<MigrationStatus> {
  const dbResult = getDatabase();
  if (!dbResult.ok) {
    return { pending: [], applied: 0, error: 'Database unavailable' };
  }

  try {
    // Kysely's own ledger. A fresh database has no such table, which means
    // nothing has been applied rather than that the check failed.
    const rows = await sql<{ name: string }>`SELECT name FROM kysely_migration`.execute(
      dbResult.val
    );
    const applied = new Set(rows.rows.map((row) => row.name));

    return {
      pending: EXPECTED_MIGRATIONS.filter((name) => !applied.has(name)),
      applied: applied.size,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // 42P01: the ledger table does not exist. Nothing has ever been migrated.
    if (message.includes('kysely_migration')) {
      return { pending: [...EXPECTED_MIGRATIONS], applied: 0 };
    }

    return { pending: [], applied: 0, error: message };
  }
}

/** The one-line instruction an operator needs, kept next to the check. */
export const MIGRATION_COMMAND = 'docker compose -f docker-compose.yaml run --rm migrate';
