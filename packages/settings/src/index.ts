/**
 * why: RENKEI.md Decision #19. The environment holds only what is needed
 * before the database can answer: the connection, the root encryption
 * key, process wiring. Everything else is policy, and policy is data:
 * deployment-scoped values in `platform_settings`, org-scoped policy in
 * `settings`.
 */

import { configCacheTtlMs, getDataStore } from '@renkei/db';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { isTimeZone } from './zone-time';

/**
 * vendor: only the names @campfhir/bored-logs ranks by severity. It ranks
 * silent and critical the same, so only one is offered.
 *
 * invariant: ordered least to most verbose. `<select>` options are
 * rendered in this order and `LOG_LEVEL_RANK` assigns ranks by it.
 */
export const LOG_LEVELS = ['critical', 'error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** vendor: higher is more verbose; the numbers match bored-logs' own LOG_LEVELS map. */
export const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  critical: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 7,
};

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && LOG_LEVELS.some((level) => level === value);
}

/**
 * invariant: an agent never calls a tool that changes something (an Act
 * tool, readOnlyHint false) itself. It stages the calls as an action
 * batch, and a separate executor runs the batch once it is accepted. An
 * agent whose owner turned on "accept proposed actions automatically" has
 * its batches accepted without a person; this policy names the runs where
 * a person must accept anyway. Ordered least to most permissive, as the
 * admin select renders them.
 *
 * security: what each value lets through.
 * - 'externally_triggered' (the default): runs an event or webhook
 *   started. The content that reached the model came from outside (a
 *   mail, a chat message, an API caller), so nothing it says may write
 *   without a human in the loop. Runs a person started by hand, or a
 *   schedule, honor the agent's auto-accept.
 * - 'all': every run. Auto-accept is never honored.
 * - 'off': auto-accept is always honored. A batch holding one of a fixed
 *   high-risk set (send mail, merge a PR, delete or share a document,
 *   directory writes: @renkei/agents' act-approval.ts) still waits for a
 *   person regardless.
 */
export const ACT_APPROVAL_POLICIES = ['externally_triggered', 'all', 'off'] as const;
export type ActApprovalPolicy = (typeof ACT_APPROVAL_POLICIES)[number];

export function isActApprovalPolicy(value: unknown): value is ActApprovalPolicy {
  return typeof value === 'string' && ACT_APPROVAL_POLICIES.some((policy) => policy === value);
}

/** why: Decision #13, org-admins set defaults and limits. */
export interface OrgSettings {
  /** invariant: when true, no mutating capability is exposed, org-wide. */
  readOnly: boolean;
  /**
   * invariant: the tools of a connector key listed here stop being
   * registered for every user, immediately and without touching anyone's
   * grant.
   *
   * why: separate from the connector's `enabled` flag and from the scope
   * ceiling. Disabling a connector_config stops new connections, and
   * narrowing the ceiling forces everyone to reconnect to get a capability
   * back. This only hides tools, so flipping it back on restores them with
   * no user action at all: the control for "turn this off for now".
   */
  disabledConnectors: string[];
  /**
   * invariant: enforced where disabledConnectors is, in the capability
   * projection, so a tool named here never registers, for anyone,
   * whatever their grant carries.
   */
  disabledTools: string[];
  /**
   * invariant: capability key → the IdP group values a person must carry
   * (any one of them) to be offered that connector. A key that is absent,
   * or maps to an empty list, means everyone. Enforced in the capability
   * projection (outside the audience, the connector's tools never
   * register) and mirrored by the connectors page, which does not offer
   * what the projection would refuse.
   *
   * why: here rather than in a table of its own so it rides the same
   * cache, the same invalidation and the same tool-surface version as
   * disabledConnectors.
   */
  connectorAudiences: Record<string, string[]>;
  /**
   * security: RFC 7591 dynamic client registration. An open registration
   * endpoint hands anyone a client_id to put in a link, so it is off for
   * an organization that never set it, and an admin turns it on while
   * people are connecting MCP clients.
   *
   * why: migration 151 wrote the old default, on, for every organization
   * that existed before.
   */
  enableDcr: boolean;
  /**
   * invariant: each sandbox*Enabled below is a policy switch. Whether the
   * worker can do the thing (a Chromium, a Docker engine, a Python,
   * network isolation) is what it reports on /health, and a feature is
   * served only when both hold.
   *
   * security: all off until an admin turns them on. Closed, never open.
   *
   * why: migration 152 moved these out of the SANDBOX_*_ENABLED
   * environment variables the web app and the worker both used to read.
   */
  /** invariant: the headless browser behind the sandbox_browser_* tools. */
  sandboxBrowserEnabled: boolean;
  /** invariant: charts drawn from Mermaid text (sandbox_render_chart, chat_write_chart). */
  sandboxChartsEnabled: boolean;
  /** invariant: code spaces, a repository cloned on the worker and commands run in it. */
  sandboxWorkspacesEnabled: boolean;
  /** invariant: containers started beside a code space's checkout; needs workspaces. */
  sandboxServicesEnabled: boolean;
  /** invariant: a caller's Python run over their own staged files (sandbox_run_python). */
  sandboxScriptsEnabled: boolean;
  /**
   * security: accepts scripts running with the worker's network where the
   * worker cannot start one without; the tool then says so in every
   * result.
   */
  sandboxScriptsAllowNetwork: boolean;
  maxJqlResults: number;
  /**
   * invariant: the direct attachment limit, the largest file held whole in
   * memory to be read into a prompt, have its text extracted, or go to a
   * connector.
   */
  maxAttachmentBytes: number;
  /**
   * invariant: the largest file the store takes at all, sent in parts and
   * never held whole (docs/streaming-uploads-design.md). Never below the
   * direct limit, which is also what it is until an operator raises it.
   */
  maxUploadBytes: number;
  /**
   * invariant: bytes of files one person may own, counting what their
   * open uploads have declared. Deleting a file gives its room back.
   * 0 means no limit.
   */
  storageQuotaBytes: number;
  /**
   * invariant: a chat upload of more files than this is a mass upload. The
   * composer warns first, the prompt carries a manifest instead of each
   * file's text, and scanned files are OCR'd in the background.
   */
  massUploadThreshold: number;
  rateLimitPerUserPerMinute: number;
  accessTokenTtlMinutes: number;
  authorizationCodeTtlSeconds: number;
  refreshTokenTtlDays: number;
  /**
   * invariant: how long a browser session may go unused before it is
   * ended (apps/web/lib/session.ts). The absolute 30-day lifetime still
   * caps it.
   *
   * why: twelve hours by default, a working day plus slack, so a laptop
   * left signed in overnight on a shared desk is not a signed-in laptop in
   * the morning.
   */
  sessionIdleTimeoutMinutes: number;
  /**
   * invariant: best-effort removal of identifiers from MCP tool results
   * before they reach a model (@renkei/redaction).
   *
   * why: on by default. The shipped detectors are precise enough to run
   * untuned, and a protection nobody switches on protects nobody.
   */
  redactionEnabled: boolean;
  /**
   * why: patient names and phone numbers are absent from the default on
   * purpose, names because the marker vocabulary varies by org, phone
   * because signature blocks are full of them.
   */
  redactionDetectors: string[];
  /**
   * security: extra medical-record-number shapes in the redaction
   * package's pattern language (`MR-#######`), not regular expressions.
   * Admin-supplied regex runs in a shared process and can be made to
   * backtrack for minutes.
   *
   * why: there is no universal MRN format, so a site has to say what its
   * own look like.
   */
  redactionMrnFormats: string[];
  /**
   * why: run records (agent_runs and their step attempts) include content,
   * tool call previews and resolved instructions, so how long the
   * retention sweep keeps them is an org policy, not a platform constant.
   */
  agentRunRetentionDays: number;
  /**
   * why: the ceiling on what a person can choose to keep, not a per-user
   * setting. Notifications name what an employee's automations did and to
   * what, so how long that record lives is the org's call, the same reason
   * `agentRunRetentionDays` is here.
   *
   * invariant: there is no "keep forever" value, on purpose. This feed is
   * high-volume ambient record, not the audit trail. That is
   * `audit_events` and the card archive, both of which are kept.
   */
  agentNotificationRetentionDays: number;
  /**
   * invariant: covers the usage ledgers, the per-run log (agent_run_log:
   * status, timing, cost; on failure the step, the kind, a clipped
   * message) and the per-call token ledger (llm_calls). Content-light
   * (never arguments, results, or transcripts), but still an org policy.
   *
   * why: longer than run retention on purpose. The ledgers exist so a year
   * of usage, and "which step has this agent been failing on all quarter",
   * stay answerable after the runs themselves are pruned.
   */
  agentUsageRetentionDays: number;
  /**
   * invariant: days a chat (its messages and attachments) is kept after
   * its last activity, enforced by the agents worker's sweep. 0 keeps
   * everything.
   *
   * why: 0 is an explicit opt-in, not the default, since chats carry user
   * and connector content.
   */
  chatRetentionDays: number;
  /**
   * invariant: how far back the agent optimizer looks for evidence
   * (captured failures, per-step token spend, recent failed runs). Wider
   * sees more history; narrower reflects the agent as it is now after an
   * edit. The failed-run samples it reads are bounded by run retention
   * regardless.
   */
  agentOptimizerWindowDays: number;
  /**
   * security: when on, a chat turn or agent run whose tool set reaches a
   * PHI connector (Mirth, OnBase, file shares) must run on a model whose
   * configuration records `baaCovered` (admin → Agent models → Data
   * handling); otherwise the turn or run is refused with a message that
   * says which model and why.
   *
   * why: off by default, since an org without those connectors has
   * nothing to gate.
   */
  phiConnectorsRequireCoveredModel: boolean;
  /**
   * security: when on, a file that lands in Artifacts is sent to the
   * organization's default model for a digest, a summary and keywords
   * stored in the clear beside the sealed text so the Artifacts search can
   * find a file by what it is about (apps/web/lib/chat/artifact-digest.ts).
   * Off by default: the search then matches file names only, and no file
   * text leaves for a model on its own.
   *
   * invariant: one model call per file. A file a chat's model writes gets
   * its digest from that model as it writes it, switch or not.
   */
  artifactDigestEnabled: boolean;
  /**
   * why: the queue's attempt budget bounds retries, not fan-out. This
   * bounds how deep an agent-triggers-agent chain may go.
   */
  agentMaxChainDepth: number;
  /**
   * invariant: the hard ceiling on one agent run's active time, the time
   * the run spends with the model and its own tool calls. Time spent
   * waiting on a person (a staged action batch awaiting acceptance, a
   * question awaiting an answer) and executing an accepted batch does not
   * count: the clock stops while control is out of the agent's hands and
   * resumes when it is handed back. Checked before every model call and
   * every tool call; reaching it ends the run as a timeout.
   */
  agentRunTimeoutMinutes: number;
  /**
   * invariant: counts every call the agent makes to a real tool, and each
   * action it stages (once, when proposed). The platform's own built-ins
   * (finishing, remembering, date arithmetic, asking a person) are free.
   * The agent spends the budget however it judges best, retries included,
   * and is told what is left as it goes. The admin API bounds it at 1000.
   */
  agentRunToolCallBudget: number;
  /** why: the runaway-trigger brake, a ceiling on runs started per day. */
  agentMaxRunsPerDay: number;
  /**
   * invariant: the upper bound on how long a staged action batch or a
   * question may wait for the owner before it is treated as declined or
   * unanswered. The agent may ask for a shorter wait; this ceiling clamps
   * it live at pause time.
   */
  agentApprovalMaxWaitDays: number;
  /**
   * invariant: read live by the engine when a batch is staged, so a change
   * bites in-flight agents. A high-risk tool (lockedHighRiskTools, or the
   * owner's own list) waits for a person whatever this says.
   */
  agentActStepsRequireApproval: ActApprovalPolicy;
  /**
   * security: tools held as high risk for everyone, whatever a person's
   * own lists say. An agent batch holding one always waits for a person, a
   * code space's Auto mode still asks before one, and a chat cannot be
   * told to "always allow" one or allow it for the whole chat.
   *
   * invariant: names are tool names as the model calls them. Unset reads
   * as none. Migration 196 seeds it with the tools whose effect is hard to
   * take back or reaches other people (sending mail, merging, deleting or
   * sharing documents, directory writes).
   */
  lockedHighRiskTools: string[];
  /**
   * vendor: Atlassian offers plain OAuth apps no push, so this dial is the
   * freshness of watched content (Jira projects, Confluence spaces,
   * document libraries) and its provider-API bill.
   *
   * invariant: the worker's sweep wakes every 5 minutes, so values below 5
   * cannot poll any faster.
   */
  contentPollMinutes: number;
  /**
   * vendor: WebEx pushes events, but can quietly drop or deactivate a
   * webhook registration. This is how often the worker re-checks each
   * opted-in grant's registration: repair, not sync. Every check is one
   * `/webhooks` call per opted-in grant, so many opted-in users can trip
   * WebEx's per-app rate limit at a short interval.
   *
   * invariant: the worker's sweep wakes every 15 minutes, so values below
   * 15 cannot check any faster.
   */
  webexWebhookHealthMinutes: number;
  /**
   * invariant: days the bored-logs rows are kept before the retention
   * sweep purges them. 0 keeps them forever.
   *
   * why: 0 is an explicit opt-in, not the default. Log rows carry request
   * and response bodies (encrypted at rest, but still content), so
   * unbounded retention has to be chosen, not inherited.
   */
  logRetentionDays: number;
  /**
   * invariant: the minimum severity written to the console and to the
   * logs table, process-wide. Applied within the sync's poll interval
   * (`watchLogLevel`, in `./log-level-sync`), not at the next deploy, so a
   * change takes effect without restarting anything.
   */
  logLevel: LogLevel;
  /**
   * why: off by default. Asking the org's default model for search
   * keywords (packages/knowledge/src/keywords.ts) is one model call per
   * indexed item, which for a mailbox backfill is the dominant cost of
   * ingestion, so an org opts in knowing that.
   */
  knowledgeKeywordEnrichment: boolean;
  /**
   * why: the escape hatch for the coach marks, the guided tours that walk
   * people through a page (apps/web/lib/coach-marks). A tour that
   * misbehaves is an overlay in front of every page it belongs on, and
   * this takes every tour down at once, for everyone, without a deploy.
   *
   * invariant: off, nothing starts unasked, the Tutorials page says so,
   * and nobody can start one by hand either.
   */
  coachMarksEnabled: boolean;
  /** invariant: shown where the app names the organization, the sign-in and consent pages. */
  organizationName: string;
  /**
   * why: a one-line chat message or a two-sentence mail has nothing a
   * model can add over its own words, and not sending items shorter than
   * this for keyword extraction is the difference between paying per
   * document and paying per message.
   */
  knowledgeKeywordMinChars: number;
  /**
   * invariant: how recent a chat's turn-stream heartbeat (the SSE
   * connection at chats/[chatId]/turns/[turnId]/stream/route.ts, recorded
   * by @renkei/notifications' presence.ts) must be for a chat reply to
   * count as already watched live and skip its desktop notification
   * entirely: no feed row, no push. 0 turns the check off and every reply
   * notifies, the behavior before this existed.
   *
   * why: that connection is touched when it opens, on its own ~15s
   * keep-alive, and again the instant the reply finishes streaming, so a
   * window a little past 15s already covers someone who was watching. This
   * is mostly a typo guard and a per-org escape hatch, not a value that
   * needs careful tuning.
   */
  chatReplyPresenceWindowSeconds: number;
  /**
   * invariant: what one code-workspace checkout on the sandbox may grow to
   * before further work in it is refused. Enforced by the sandbox worker
   * on each write, so a change applies to existing checkouts within the
   * cache window. A person may ask for more than this for one space; an
   * approved request (sandbox_size_requests) raises the limit for that
   * space only, never for the org.
   */
  sandboxWorkspaceMaxBytes: number;
  /** invariant: RLIMIT_AS for one sandbox_run_python run. */
  sandboxScriptMemoryBytes: number;
  /** invariant: a ceiling for each code-space service container, not for all together. */
  sandboxServiceMemoryBytes: number;
  /** invariant: a process ceiling for each code-space service container. */
  sandboxServicePids: number;
  /**
   * invariant: how long an evicted sandbox's archive is kept when nobody
   * comes back for it (docs/sandbox-orchestrator-design.md); the
   * orchestrator drops older ones.
   */
  sandboxArchiveRetentionDays: number;
  /** invariant: a diagnostic, verbose per-operation logging from the sandbox worker's workspace code. */
  sandboxWorkspacesDebug: boolean;
  /**
   * vendor: AD Manager's legacy /RestAPI/* endpoints (unlock,
   * reset-password, create, group membership) authenticate by AuthToken +
   * PRODUCT_NAME. This is the PRODUCT_NAME the worker sends.
   */
  admanagerProductName: string;
  /**
   * security: the host name code-space previews are served on, a separate
   * origin from the app's, so a preview's own HTML and script never run
   * where the app's session is. Empty serves previews on the app's own
   * origin, as before the setting existed.
   *
   * invariant: the operator's reverse proxy forwards that host to the
   * app's `/api/code/preview-host/` prefix.
   *
   * example: `preview.example.com`
   */
  codePreviewHost: string;
  /**
   * invariant: the most tokens one person may spend in a week, their
   * agents' runs included (the token ledger, llm_calls: input plus
   * output); 0 sets no weekly limit. Past it no new chat turn or agent run
   * starts for them until the week resets; what is already running
   * finishes. An operator can exempt a person or grant a boost
   * (./token-limits.ts).
   */
  tokenLimitWeekly: number;
  /** invariant: per calendar month, which resets on the 1st at 00:00 in `tokenLimitTimeZone`; 0 sets none. */
  tokenLimitMonthly: number;
  /** invariant: 0 Sunday … 6 Saturday. */
  tokenLimitWeekResetDay: number;
  /** invariant: minutes after midnight in `tokenLimitTimeZone`. */
  tokenLimitWeekResetMinute: number;
  /**
   * invariant: the IANA time zone the resets are told in
   * ("America/New_York"): the week's day and time, and the month's 1st at
   * 00:00. A zone with daylight saving keeps the reset at the same
   * wall-clock time.
   */
  tokenLimitTimeZone: string;
  /**
   * invariant: per-person limits on single models, by model id
   * (llm_model_configs), for the expensive ones. Each is on top of the
   * limits above: a turn or run on such a model needs room under both.
   * 0 sets none.
   */
  modelTokenLimits: Record<string, ModelTokenLimit>;
  /**
   * invariant: off, no Home briefing is written for anybody and Home is
   * the chat box, whatever a person's own preference says.
   */
  briefingEnabled: boolean;
  /**
   * invariant: keyed by connector key. A connector with no entry is read,
   * with the built-in words.
   */
  briefingConnectors: Record<string, BriefingConnectorRule>;
}

export interface BriefingConnectorRule {
  /** invariant: false means nobody's briefing reads this connector. */
  allowed: boolean;
  /** invariant: the organization's own words for what to look for; null means the built-in ones. */
  lookFor: string | null;
}

export const BRIEFING_LOOK_FOR_MAX_CHARS = 2000;

/**
 * invariant: an entry that says nothing (read it, with the built-in
 * words) is the same as no entry, and is dropped like one that is not an
 * object.
 */
export function coerceBriefingConnectors(
  current: unknown,
  fallback: Record<string, BriefingConnectorRule>
): Record<string, BriefingConnectorRule> {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return fallback;
  const out: Record<string, BriefingConnectorRule> = {};
  for (const [connector, value] of Object.entries(current)) {
    if (typeof value !== 'object' || value === null) continue;
    const allowed = !('allowed' in value) || value.allowed !== false;
    const written = 'lookFor' in value && typeof value.lookFor === 'string' ? value.lookFor : '';
    const lookFor = written.trim().slice(0, BRIEFING_LOOK_FOR_MAX_CHARS) || null;
    if (allowed && lookFor === null) continue;
    out[connector] = { allowed, lookFor };
  }
  return out;
}

/** invariant: tokens per person; 0 sets no limit. */
export interface ModelTokenLimit {
  weekly: number;
  monthly: number;
}

export function coerceModelTokenLimits(
  current: unknown,
  fallback: Record<string, ModelTokenLimit>
): Record<string, ModelTokenLimit> {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return fallback;
  const whole = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
  const out: Record<string, ModelTokenLimit> = {};
  for (const [modelId, value] of Object.entries(current)) {
    if (typeof value !== 'object' || value === null) continue;
    const weekly = whole('weekly' in value ? value.weekly : 0);
    const monthly = whole('monthly' in value ? value.monthly : 0);
    if (weekly === null || monthly === null) continue;
    if (weekly === 0 && monthly === 0) continue;
    out[modelId] = { weekly, monthly };
  }
  return out;
}

/** why: these are the defaults formerly hardcoded in the environment schema. */
export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  readOnly: false,
  disabledConnectors: [],
  disabledTools: [],
  connectorAudiences: {},
  enableDcr: false,
  sandboxBrowserEnabled: false,
  sandboxChartsEnabled: false,
  sandboxWorkspacesEnabled: false,
  sandboxServicesEnabled: false,
  sandboxScriptsEnabled: false,
  sandboxScriptsAllowNetwork: false,
  maxJqlResults: 100,
  maxAttachmentBytes: 20_971_520,
  maxUploadBytes: 20_971_520,
  storageQuotaBytes: 107_374_182_400,
  massUploadThreshold: 10,
  rateLimitPerUserPerMinute: 60,
  accessTokenTtlMinutes: 60,
  authorizationCodeTtlSeconds: 60,
  refreshTokenTtlDays: 7,
  sessionIdleTimeoutMinutes: 720,
  redactionEnabled: true,
  redactionDetectors: ['ssn', 'card', 'mrn', 'dob'],
  redactionMrnFormats: [],
  agentRunRetentionDays: 30,
  agentNotificationRetentionDays: 14,
  agentUsageRetentionDays: 365,
  chatRetentionDays: 365,
  agentOptimizerWindowDays: 30,
  phiConnectorsRequireCoveredModel: false,
  artifactDigestEnabled: false,
  agentMaxChainDepth: 3,
  agentRunTimeoutMinutes: 30,
  agentRunToolCallBudget: 150,
  agentMaxRunsPerDay: 200,
  agentApprovalMaxWaitDays: 14,
  agentActStepsRequireApproval: 'externally_triggered',
  lockedHighRiskTools: [],
  contentPollMinutes: 15,
  // why: above the worker's 15-minute sweep floor. The previous fixed
  // 15-minute cadence was tripping WebEx's rate limit on orgs with many
  // opted-in users, one `/webhooks` call per grant every pass.
  webexWebhookHealthMinutes: 60,
  logRetentionDays: 90,
  logLevel: 'info',
  knowledgeKeywordEnrichment: false,
  coachMarksEnabled: true,
  organizationName: 'Renkei',
  knowledgeKeywordMinChars: 500,
  chatReplyPresenceWindowSeconds: 30,
  sandboxWorkspaceMaxBytes: 8 * 1_073_741_824,
  sandboxScriptMemoryBytes: 2 * 1_073_741_824,
  sandboxServiceMemoryBytes: 1_073_741_824,
  sandboxServicePids: 512,
  sandboxArchiveRetentionDays: 90,
  sandboxWorkspacesDebug: false,
  admanagerProductName: 'Renkei',
  codePreviewHost: '',
  tokenLimitWeekly: 0,
  tokenLimitMonthly: 0,
  tokenLimitWeekResetDay: 1,
  tokenLimitWeekResetMinute: 0,
  tokenLimitTimeZone: 'UTC',
  modelTokenLimits: {},
  briefingEnabled: true,
  briefingConnectors: {},
};

export const DEFAULT_SETTINGS_CACHE_TTL_MS = 60_000;

/**
 * invariant: a minute, unless RENKEI_CONFIG_CACHE_TTL_MS names another
 * (the browser suite sets 0; see configCacheTtlMs).
 */
export function settingsCacheTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  return configCacheTtlMs(DEFAULT_SETTINGS_CACHE_TTL_MS, env);
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

let orgCache: CacheEntry<OrgSettings> | null = null;

function coerceString(current: unknown, fallback: string): string {
  return typeof current === 'string' && current.trim() ? current.trim() : fallback;
}

function coerce(current: unknown, fallback: boolean | number): boolean | number {
  if (typeof fallback === 'boolean') return typeof current === 'boolean' ? current : fallback;
  return typeof current === 'number' && Number.isFinite(current) ? current : fallback;
}

function coerceLogLevel(current: unknown, fallback: LogLevel): LogLevel {
  return isLogLevel(current) ? current : fallback;
}

function coerceActApprovalPolicy(current: unknown, fallback: ActApprovalPolicy): ActApprovalPolicy {
  return isActApprovalPolicy(current) ? current : fallback;
}

/** why: a list is not a scalar, so it needs its own guard rather than coerce. */
function coerceStringList(current: unknown, fallback: string[]): string[] {
  if (!Array.isArray(current)) return fallback;
  return current.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
}

/**
 * invariant: an empty list is kept (it is a meaningful "everyone" for
 * audiences); only keys whose value is not a list are dropped.
 */
export function coerceStringListRecord(
  current: unknown,
  fallback: Record<string, string[]>
): Record<string, string[]> {
  if (typeof current !== 'object' || current === null || Array.isArray(current)) return fallback;
  const out: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(current)) {
    if (Array.isArray(value)) out[key] = coerceStringList(value, []);
  }
  return out;
}

/**
 * invariant: cached briefly. A change takes effect within the TTL, or
 * immediately in this process after a setter, which invalidates.
 */
export async function getOrgSettings(): Promise<Result<OrgSettings, 'DB_ERROR'>> {
  if (orgCache && orgCache.expiresAt > Date.now()) return ok(orgCache.value);

  const rowsResult = await wrapAsync(() => getDataStore().settings.all(), 'DB_ERROR' as const);
  if (!rowsResult.ok) return rowsResult;

  const stored = rowsResult.val;
  const d = DEFAULT_ORG_SETTINGS;
  const settings: OrgSettings = {
    readOnly: Boolean(coerce(stored.get('read_only'), d.readOnly)),
    disabledConnectors: coerceStringList(stored.get('disabled_connectors'), d.disabledConnectors),
    disabledTools: coerceStringList(stored.get('disabled_tools'), d.disabledTools),
    connectorAudiences: coerceStringListRecord(
      stored.get('connector_audiences'),
      d.connectorAudiences
    ),
    enableDcr: Boolean(coerce(stored.get('enable_dcr'), d.enableDcr)),
    sandboxBrowserEnabled: Boolean(
      coerce(stored.get('sandbox_browser_enabled'), d.sandboxBrowserEnabled)
    ),
    sandboxChartsEnabled: Boolean(
      coerce(stored.get('sandbox_charts_enabled'), d.sandboxChartsEnabled)
    ),
    sandboxWorkspacesEnabled: Boolean(
      coerce(stored.get('sandbox_workspaces_enabled'), d.sandboxWorkspacesEnabled)
    ),
    sandboxServicesEnabled: Boolean(
      coerce(stored.get('sandbox_services_enabled'), d.sandboxServicesEnabled)
    ),
    sandboxScriptsEnabled: Boolean(
      coerce(stored.get('sandbox_scripts_enabled'), d.sandboxScriptsEnabled)
    ),
    sandboxScriptsAllowNetwork: Boolean(
      coerce(stored.get('sandbox_scripts_allow_network'), d.sandboxScriptsAllowNetwork)
    ),
    maxJqlResults: Number(coerce(stored.get('max_jql_results'), d.maxJqlResults)),
    maxAttachmentBytes: Number(coerce(stored.get('max_attachment_bytes'), d.maxAttachmentBytes)),
    maxUploadBytes: Math.max(
      Number(coerce(stored.get('max_attachment_bytes'), d.maxAttachmentBytes)),
      Number(coerce(stored.get('max_upload_bytes'), d.maxUploadBytes))
    ),
    storageQuotaBytes: Number(coerce(stored.get('storage_quota_bytes'), d.storageQuotaBytes)),
    massUploadThreshold: Number(coerce(stored.get('mass_upload_threshold'), d.massUploadThreshold)),
    rateLimitPerUserPerMinute: Number(
      coerce(stored.get('rate_limit_per_user_per_minute'), d.rateLimitPerUserPerMinute)
    ),
    accessTokenTtlMinutes: Number(
      coerce(stored.get('access_token_ttl_minutes'), d.accessTokenTtlMinutes)
    ),
    authorizationCodeTtlSeconds: Number(
      coerce(stored.get('authorization_code_ttl_seconds'), d.authorizationCodeTtlSeconds)
    ),
    refreshTokenTtlDays: Number(
      coerce(stored.get('refresh_token_ttl_days'), d.refreshTokenTtlDays)
    ),
    sessionIdleTimeoutMinutes: Number(
      coerce(stored.get('session_idle_timeout_minutes'), d.sessionIdleTimeoutMinutes)
    ),
    redactionEnabled: Boolean(coerce(stored.get('redaction_enabled'), d.redactionEnabled)),
    redactionDetectors: coerceStringList(stored.get('redaction_detectors'), d.redactionDetectors),
    // why: a new key rather than a reused one. The old `redaction_mrn_patterns`
    // held regular expressions, and silently reinterpreting those as patterns
    // in a different language would change what they match.
    redactionMrnFormats: coerceStringList(
      stored.get('redaction_mrn_formats'),
      d.redactionMrnFormats
    ),
    agentNotificationRetentionDays: Number(
      coerce(stored.get('agent_notification_retention_days'), d.agentNotificationRetentionDays)
    ),
    agentRunRetentionDays: Number(
      coerce(stored.get('agent_run_retention_days'), d.agentRunRetentionDays)
    ),
    agentUsageRetentionDays: Number(
      coerce(stored.get('agent_usage_retention_days'), d.agentUsageRetentionDays)
    ),
    chatRetentionDays: Number(coerce(stored.get('chat_retention_days'), d.chatRetentionDays)),
    agentOptimizerWindowDays: Number(
      coerce(stored.get('agent_optimizer_window_days'), d.agentOptimizerWindowDays)
    ),
    phiConnectorsRequireCoveredModel: Boolean(
      coerce(stored.get('phi_connectors_require_covered_model'), d.phiConnectorsRequireCoveredModel)
    ),
    artifactDigestEnabled: Boolean(
      coerce(stored.get('artifact_digest_enabled'), d.artifactDigestEnabled)
    ),
    agentMaxChainDepth: Number(coerce(stored.get('agent_max_chain_depth'), d.agentMaxChainDepth)),
    agentRunTimeoutMinutes: Number(
      coerce(stored.get('agent_run_timeout_minutes'), d.agentRunTimeoutMinutes)
    ),
    agentRunToolCallBudget: Number(
      coerce(stored.get('agent_run_tool_call_budget'), d.agentRunToolCallBudget)
    ),
    agentMaxRunsPerDay: Number(coerce(stored.get('agent_max_runs_per_day'), d.agentMaxRunsPerDay)),
    agentApprovalMaxWaitDays: Number(
      coerce(stored.get('agent_approval_max_wait_days'), d.agentApprovalMaxWaitDays)
    ),
    agentActStepsRequireApproval: coerceActApprovalPolicy(
      stored.get('agent_act_steps_require_approval'),
      d.agentActStepsRequireApproval
    ),
    lockedHighRiskTools: coerceStringList(
      stored.get('locked_high_risk_tools'),
      d.lockedHighRiskTools
    ),
    contentPollMinutes: Number(coerce(stored.get('content_poll_minutes'), d.contentPollMinutes)),
    webexWebhookHealthMinutes: Number(
      coerce(stored.get('webex_webhook_health_minutes'), d.webexWebhookHealthMinutes)
    ),
    logRetentionDays: Number(coerce(stored.get('log_retention_days'), d.logRetentionDays)),
    logLevel: coerceLogLevel(stored.get('log_level'), d.logLevel),
    knowledgeKeywordEnrichment: Boolean(
      coerce(stored.get('knowledge_keyword_enrichment'), d.knowledgeKeywordEnrichment)
    ),
    coachMarksEnabled: Boolean(coerce(stored.get('coach_marks_enabled'), d.coachMarksEnabled)),
    organizationName: coerceString(stored.get('organization_name'), d.organizationName),
    knowledgeKeywordMinChars: Number(
      coerce(stored.get('knowledge_keyword_min_chars'), d.knowledgeKeywordMinChars)
    ),
    chatReplyPresenceWindowSeconds: Number(
      coerce(stored.get('chat_reply_presence_window_seconds'), d.chatReplyPresenceWindowSeconds)
    ),
    sandboxWorkspaceMaxBytes: Number(
      coerce(stored.get('sandbox_workspace_max_bytes'), d.sandboxWorkspaceMaxBytes)
    ),
    sandboxScriptMemoryBytes: Number(
      coerce(stored.get('sandbox_script_memory_bytes'), d.sandboxScriptMemoryBytes)
    ),
    sandboxServiceMemoryBytes: Number(
      coerce(stored.get('sandbox_service_memory_bytes'), d.sandboxServiceMemoryBytes)
    ),
    sandboxServicePids: Number(coerce(stored.get('sandbox_service_pids'), d.sandboxServicePids)),
    sandboxArchiveRetentionDays: Number(
      coerce(stored.get('sandbox_archive_retention_days'), d.sandboxArchiveRetentionDays)
    ),
    sandboxWorkspacesDebug: Boolean(
      coerce(stored.get('sandbox_workspaces_debug'), d.sandboxWorkspacesDebug)
    ),
    admanagerProductName: coerceString(
      stored.get('admanager_product_name'),
      d.admanagerProductName
    ),
    codePreviewHost: coerceString(stored.get('code_preview_host'), d.codePreviewHost).toLowerCase(),
    tokenLimitWeekly: Number(coerce(stored.get('token_limit_weekly'), d.tokenLimitWeekly)),
    tokenLimitMonthly: Number(coerce(stored.get('token_limit_monthly'), d.tokenLimitMonthly)),
    tokenLimitWeekResetDay: Number(
      coerce(stored.get('token_limit_week_reset_day'), d.tokenLimitWeekResetDay)
    ),
    tokenLimitWeekResetMinute: Number(
      coerce(stored.get('token_limit_week_reset_minute'), d.tokenLimitWeekResetMinute)
    ),
    tokenLimitTimeZone: isTimeZone(stored.get('token_limit_time_zone'))
      ? String(stored.get('token_limit_time_zone'))
      : d.tokenLimitTimeZone,
    modelTokenLimits: coerceModelTokenLimits(stored.get('model_token_limits'), d.modelTokenLimits),
    briefingEnabled: Boolean(coerce(stored.get('briefing_enabled'), d.briefingEnabled)),
    briefingConnectors: coerceBriefingConnectors(
      stored.get('briefing_connectors'),
      d.briefingConnectors
    ),
  };

  orgCache = { value: settings, expiresAt: Date.now() + settingsCacheTtlMs() };
  return ok(settings);
}

/**
 * why: keys and storage paths were derived under a domain while this
 * deployment was multi-tenant: the organization's id then, kept as the
 * `legacy_key_domain` setting by the migration that removed tenants. A
 * deployment born single-organization has no such row and uses a fixed
 * word.
 *
 * invariant: read once per process. It never changes while the process
 * runs.
 */
const FRESH_KEY_DOMAIN = 'renkei';
let keyDomain: string | null = null;

export async function getKeyDomain(): Promise<string> {
  if (keyDomain !== null) return keyDomain;
  const stored = await wrapAsync(
    () => getDataStore().settings.get('legacy_key_domain'),
    'DB_ERROR' as const
  );
  if (!stored.ok) return FRESH_KEY_DOMAIN;
  keyDomain = typeof stored.val === 'string' && stored.val ? stored.val : FRESH_KEY_DOMAIN;
  return keyDomain;
}

/** invariant: for tests only. */
export function resetKeyDomain(): void {
  keyDomain = null;
}

/** invariant: unspecified fields keep their value. */
export async function setOrgSettings(
  updates: Partial<OrgSettings>
): Promise<Result<void, 'DB_ERROR'>> {
  const pairs: Array<
    [
      string,
      (
        | boolean
        | number
        | string
        | string[]
        | Record<string, string[]>
        | Record<string, ModelTokenLimit>
        | Record<string, BriefingConnectorRule>
        | undefined
      ),
    ]
  > = [
    ['read_only', updates.readOnly],
    ['disabled_connectors', updates.disabledConnectors],
    ['disabled_tools', updates.disabledTools],
    ['connector_audiences', updates.connectorAudiences],
    ['enable_dcr', updates.enableDcr],
    ['sandbox_browser_enabled', updates.sandboxBrowserEnabled],
    ['sandbox_charts_enabled', updates.sandboxChartsEnabled],
    ['sandbox_workspaces_enabled', updates.sandboxWorkspacesEnabled],
    ['sandbox_services_enabled', updates.sandboxServicesEnabled],
    ['sandbox_scripts_enabled', updates.sandboxScriptsEnabled],
    ['sandbox_scripts_allow_network', updates.sandboxScriptsAllowNetwork],
    ['max_jql_results', updates.maxJqlResults],
    ['max_attachment_bytes', updates.maxAttachmentBytes],
    ['max_upload_bytes', updates.maxUploadBytes],
    ['storage_quota_bytes', updates.storageQuotaBytes],
    ['mass_upload_threshold', updates.massUploadThreshold],
    ['rate_limit_per_user_per_minute', updates.rateLimitPerUserPerMinute],
    ['access_token_ttl_minutes', updates.accessTokenTtlMinutes],
    ['authorization_code_ttl_seconds', updates.authorizationCodeTtlSeconds],
    ['refresh_token_ttl_days', updates.refreshTokenTtlDays],
    ['session_idle_timeout_minutes', updates.sessionIdleTimeoutMinutes],
    ['redaction_enabled', updates.redactionEnabled],
    ['redaction_detectors', updates.redactionDetectors],
    ['redaction_mrn_formats', updates.redactionMrnFormats],
    ['agent_run_retention_days', updates.agentRunRetentionDays],
    ['agent_notification_retention_days', updates.agentNotificationRetentionDays],
    ['agent_usage_retention_days', updates.agentUsageRetentionDays],
    ['chat_retention_days', updates.chatRetentionDays],
    ['agent_optimizer_window_days', updates.agentOptimizerWindowDays],
    ['phi_connectors_require_covered_model', updates.phiConnectorsRequireCoveredModel],
    ['artifact_digest_enabled', updates.artifactDigestEnabled],
    ['agent_max_chain_depth', updates.agentMaxChainDepth],
    ['agent_run_timeout_minutes', updates.agentRunTimeoutMinutes],
    ['agent_run_tool_call_budget', updates.agentRunToolCallBudget],
    ['agent_max_runs_per_day', updates.agentMaxRunsPerDay],
    ['agent_approval_max_wait_days', updates.agentApprovalMaxWaitDays],
    ['agent_act_steps_require_approval', updates.agentActStepsRequireApproval],
    ['locked_high_risk_tools', updates.lockedHighRiskTools],
    ['content_poll_minutes', updates.contentPollMinutes],
    ['webex_webhook_health_minutes', updates.webexWebhookHealthMinutes],
    ['log_retention_days', updates.logRetentionDays],
    ['log_level', updates.logLevel],
    ['knowledge_keyword_enrichment', updates.knowledgeKeywordEnrichment],
    ['coach_marks_enabled', updates.coachMarksEnabled],
    ['organization_name', updates.organizationName],
    ['knowledge_keyword_min_chars', updates.knowledgeKeywordMinChars],
    ['chat_reply_presence_window_seconds', updates.chatReplyPresenceWindowSeconds],
    ['sandbox_workspace_max_bytes', updates.sandboxWorkspaceMaxBytes],
    ['sandbox_script_memory_bytes', updates.sandboxScriptMemoryBytes],
    ['sandbox_service_memory_bytes', updates.sandboxServiceMemoryBytes],
    ['sandbox_service_pids', updates.sandboxServicePids],
    ['sandbox_archive_retention_days', updates.sandboxArchiveRetentionDays],
    ['sandbox_workspaces_debug', updates.sandboxWorkspacesDebug],
    ['admanager_product_name', updates.admanagerProductName],
    ['code_preview_host', updates.codePreviewHost],
    ['token_limit_weekly', updates.tokenLimitWeekly],
    ['token_limit_monthly', updates.tokenLimitMonthly],
    ['token_limit_week_reset_day', updates.tokenLimitWeekResetDay],
    ['token_limit_week_reset_minute', updates.tokenLimitWeekResetMinute],
    ['token_limit_time_zone', updates.tokenLimitTimeZone],
    ['model_token_limits', updates.modelTokenLimits],
    ['briefing_enabled', updates.briefingEnabled],
    ['briefing_connectors', updates.briefingConnectors],
  ];

  for (const [key, value] of pairs) {
    if (value === undefined) continue;
    const result = await wrapAsync(
      () => getDataStore().settings.set(key, value),
      'DB_ERROR' as const
    );
    if (!result.ok) return result;
  }

  orgCache = null;
  return ok();
}

/**
 * invariant: an approval only ever raises the limit. Lowering the org
 * limit below an earlier approval does not take the approval away.
 *
 * why: falls back to the org limit if the request table cannot be read, so
 * a database blip never turns into a refusal to write.
 */
export async function getWorkspaceLimitBytes(subject: string): Promise<Result<number, 'DB_ERROR'>> {
  const org = await getOrgSettings();
  if (!org.ok) return org;
  const rows = await wrapAsync(
    () => getDataStore().codeSpaces.approvedSizes(subject),
    'DB_ERROR' as const
  );
  if (!rows.ok) return ok(org.val.sandboxWorkspaceMaxBytes);
  const approved = rows.val;
  return ok(Math.max(org.val.sandboxWorkspaceMaxBytes, ...approved));
}

/**
 * invariant: null when PUBLIC_BASE_URL is unset. Outside production, web
 * callers then fall back to the request's own origin (see web's
 * getOrigin); a production web boot refuses to start without it
 * (publicBaseUrlRefusal).
 *
 * why: not a platform_settings row, an exception to Decision #19's
 * policy-is-data rule. This value gates the OIDC redirect_uri, so it must
 * be correct before anyone can authenticate: a setting only reachable
 * behind sign-in cannot configure sign-in. It previously lived in the
 * database, which meant hand-seeding by SQL and silent reversion to
 * localhost whenever the database was rebuilt.
 */
export function getPublicBaseUrl(): string | null {
  const fromEnv = process.env.PUBLIC_BASE_URL?.trim();
  return fromEnv ? fromEnv.replace(/\/+$/, '') : null;
}

/**
 * security: without PUBLIC_BASE_URL the origin is read off request
 * headers, which any client can set. It gates the OIDC redirect_uri, the
 * MCP issuer and every connector callback, so production does not guess
 * it.
 */
export function publicBaseUrlRefusal(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV !== 'production') return null;
  const value = env.PUBLIC_BASE_URL?.trim();
  if (!value) {
    return 'PUBLIC_BASE_URL is not set: production needs the https address people reach this app at (it is the address registered with the identity provider and every connector)';
  }
  if (!/^https?:\/\/[^/\s]+/i.test(value)) {
    return `PUBLIC_BASE_URL must be an absolute http(s) URL, got "${value}"`;
  }
  return null;
}

/** invariant: for tests only. */
export function invalidateSettingsCache(): void {
  orgCache = null;
}

export { getEffectiveLogLevel, watchLogLevel } from './log-level-sync';
export * from './token-limits';
export { isTimeZone } from './zone-time';
