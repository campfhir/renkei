/**
 * invariant: callers ask for domain records and never see SQL. The
 * interface is domain-shaped, not table-shaped: it says what a caller
 * needs. Business rules (the idle timeout, preference defaults, a tour's
 * reducer) stay with the callers; a store only keeps and returns what it
 * is given. Every list has a defined order (ties broken explicitly).
 *
 * invariant: every method has scenarios (domains/<name>/scenarios.ts). A
 * method without one fails the coverage test.
 *
 * invariant: every method rejects on a storage failure (a dropped
 * connection, a constraint), as Kysely does, with the SQLSTATE on `code`.
 */

import type { DOMAINS } from './domains';

/**
 * invariant: `remote` means no database here; every call is sent to a
 * process that has one (store/remote.ts).
 */
export type DataStoreKind = 'postgres' | 'remote';

type Repositories = {
  readonly [K in keyof typeof DOMAINS]: ReturnType<(typeof DOMAINS)[K]['postgres']>;
};

export type DataStore = Repositories & { readonly kind: DataStoreKind };

export type * from './domains/sessions';
export type * from './domains/identities';
export type * from './domains/user-preferences';
export type * from './domains/settings';
export type * from './domains/coach-marks';
export type * from './domains/photos';
export type * from './domains/notifications';
export type * from './domains/artifact-bulk-jobs';
export type * from './domains/jira-space-templates';
export type * from './domains/salesforce-grants';
export type * from './domains/batch-jobs';
export type * from './domains/batch-job-schedules';
export type * from './domains/audit-events';
export type * from './domains/event-log';
export type * from './domains/oidc-config';
export type * from './domains/llm-models';
export type * from './domains/schedule-calendars';
export type * from './domains/org-access';
export type * from './domains/usage';
export type * from './domains/agents';
export type * from './domains/agent-runs';
export type * from './domains/agent-usage';
export type * from './domains/agent-optimizations';
export type * from './domains/agent-drafts';
export type * from './domains/connector-configs';
export type * from './domains/provider-grants';
export type * from './domains/mcp-servers';
export type * from './domains/file-shares';
export type * from './domains/mirth-instances';
export type * from './domains/admanager-instances';
export type * from './domains/email-sanitizer';
export type * from './domains/mail-review';
export type * from './domains/resource-grants';
export type * from './domains/chats';
export type * from './domains/chat-threads';
export type * from './domains/spaces';
export type * from './domains/prompt-libraries';
export type * from './domains/projects';
export type * from './domains/user-memory';
export type * from './domains/chat-tasks';
export type * from './domains/chat-agents';
export type * from './domains/artifacts';
export type * from './domains/code-spaces';
export type * from './domains/code-templates';
export type * from './domains/ci-blocks';
export type * from './domains/ci-deployments';
export type * from './domains/ci-environments';
export type * from './domains/ci-health-checkins';
export type * from './domains/ci-pipelines';
export type * from './domains/ci-repo-keys';
export type * from './domains/ci-targets';
export type * from './domains/chat-models';
export type * from './domains/actionable-items';
export type * from './domains/first-run';
export type * from './domains/oauth-consents';
export type * from './domains/device-key-requests';
export type * from './domains/cli-sign-ins';
export type * from './domains/briefings';
export type * from './domains/code-machines';
export type * from './domains/personal-account';
export type * from './domains/activity-logs';
export type * from './domains/tool-usage';
export type * from './domains/knowledge-chunks';
export type * from './domains/pending-signins';
export type * from './domains/webhook-subscriptions';
export type * from './domains/upload-slots';
export type * from './domains/file-transfers';
export type * from './domains/uploads';
export type * from './domains/platform-settings';
export type * from './domains/user-keys';
export type * from './domains/queues';
export type * from './domains/run-tokens';
export type * from './domains/knowledge-reindex-runs';
export type * from './domains/oauth-tokens';
export type * from './domains/phi-access';
export type * from './domains/token-limits';
export type * from './domains/mail-bulk-jobs';
export type * from './domains/webex-sent-messages';
export type * from './domains/organization-accounts';
export type * from './domains/tool-surface';
export type * from './domains/content-watches';
export type * from './domains/sandbox-files';
export type * from './domains/sandbox-workspaces';
export type * from './domains/sandbox-secrets';
export type * from './domains/sandbox-services';
export type * from './domains/code-service-image-rules';
export type * from './domains/sandbox-env-secrets';
export type * from './domains/sandbox-crawls';
export type * from './domains/sandboxes';
export type * from './domains/sandbox-archives';
export type * from './domains/webex-dirty-windows';
export type * from './domains/resource-keys';
export type * from './domains/delegate-signing-keys';
export type * from './domains/delegate-access-events';
export type * from './domains/delegate-git-tickets';
export type * from './domains/fabric-operations';
export type * from './domains/ci-assistant-jobs';
export type * from './domains/sealed-envelopes';
export type * from './domains/legacy-envelopes';
export type * from './domains/advisory-locks';
export type * from './domains/agent-trigger-firings';
