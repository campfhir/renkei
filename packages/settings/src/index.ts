/**
 * @renkei/settings — platform and org configuration from the database.
 *
 * The principle (RENKEI.md Decision #19): the environment holds only what is
 * needed before the database can answer — the connection, the root
 * encryption key, process wiring. Everything else is policy, and policy is
 * data: deployment-scoped values in `platform_settings`, org-scoped policy
 * in `settings`, both read here through typed accessors with explicit
 * defaults and a short cache.
 */

import { configCacheTtlMs, getDataStore } from '@renkei/db';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { isTimeZone } from './zone-time';

/**
 * The write-time log levels an org may choose, restricted to the names
 * @campfhir/bored-logs ranks by severity (silent/critical are equally
 * severe, so only one is offered). Ordered least to most verbose — the
 * order `<select>` options are rendered in, and the order `LOG_LEVEL_RANK`
 * below assigns ranks by.
 */
export const LOG_LEVELS = ['critical', 'error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Severity rank — higher is more verbose — matching bored-logs' own LOG_LEVELS map. */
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
 * An agent never calls a tool that CHANGES something (an Act tool —
 * readOnlyHint false) itself: it stages the calls as an action batch, and
 * a separate executor runs the batch once it is accepted. An agent whose
 * owner turned on "accept proposed actions automatically" has its batches
 * accepted without a person — this policy names the runs where a person
 * must accept anyway. Ordered least to most permissive as the admin
 * select renders them.
 *
 * - 'externally_triggered' (the default): runs an event or webhook started
 *   — the content that reached the model came from outside (a mail, a chat
 *   message, an API caller), so nothing it says may write without a human
 *   in the loop. Runs a person started by hand, or a schedule, honor the
 *   agent's auto-accept.
 * - 'all': every run — auto-accept is never honored.
 * - 'off': auto-accept is always honored. A batch holding one of a fixed
 *   high-risk set (send mail, merge a PR, delete or share a document,
 *   directory writes — @renkei/agents' act-approval.ts) still waits for a
 *   person regardless.
 */
export const ACT_APPROVAL_POLICIES = ['externally_triggered', 'all', 'off'] as const;
export type ActApprovalPolicy = (typeof ACT_APPROVAL_POLICIES)[number];

export function isActApprovalPolicy(value: unknown): value is ActApprovalPolicy {
  return typeof value === 'string' && ACT_APPROVAL_POLICIES.some((policy) => policy === value);
}

/** Org-scoped policy (Decision #13: org-admins set defaults and limits). */
export interface OrgSettings {
  /** Org-wide read-only mode: no mutating capability is exposed. */
  readOnly: boolean;
  /**
   * Connector keys switched off org-wide — their tools stop being registered
   * for every user, immediately and without touching anyone's grant.
   *
   * Deliberately separate from the connector's `enabled` flag and from the
   * scope ceiling. Disabling a connector_config stops new CONNECTIONS and
   * narrowing the ceiling forces everyone to reconnect to get a capability
   * back; this only hides tools, so flipping it back on restores them with
   * no user action at all. That makes it the right control for "turn this
   * off for now".
   */
  disabledConnectors: string[];
  /**
   * Tool names switched off org-wide, one at a time: a connector's setup
   * page lists its tools and an admin unticks the ones nobody should be
   * offered. Enforced where disabledConnectors is — the capability
   * projection — so a tool named here never registers, for anyone,
   * whatever their grant carries.
   */
  disabledTools: string[];
  /**
   * Connector audiences: capability key → the ids of the roles a person
   * must hold (any one of them) to be offered that connector (stored as
   * `connector_roles`; `connector_audiences`, which named the identity
   * provider's groups, is no longer read). A key that
   * is absent, or maps to an empty list, means everyone. Enforced in the
   * capability projection — outside the audience, the connector's tools
   * never register — and mirrored by the connectors page, which does not
   * offer what the projection would refuse. Lives here rather than in a
   * table of its own so it rides the same cache, the same invalidation and
   * the same tool-surface version as disabledConnectors.
   */
  connectorAudiences: Record<string, string[]>;
  /**
   * The roles someone holds from their first sign-in, by the way they
   * signed in: `organization` for the organization's own provider, a
   * provider's name (`microsoft`, `google`, `github`) or `password`. A
   * way that is absent, or maps to an empty list, gives none: the person
   * can sign in and do nothing until an administrator gives them a role.
   * Someone arriving by an invite gets the invite's roles instead.
   */
  signInDefaultRoles: Record<string, string[]>;
  /**
   * RFC 7591 dynamic client registration on this org's OAuth server. Off
   * for an organization that never set it (migration 151 wrote the old
   * default, on, for every organization that existed before): an open
   * registration endpoint hands anyone a client_id to put in a link, so an
   * admin turns it on while people are connecting MCP clients.
   */
  enableDcr: boolean;
  /**
   * The sandbox worker's features, per organization (migration 152 moved
   * these out of the SANDBOX_*_ENABLED environment variables the web app
   * and the worker both used to read). Each is a policy switch an admin
   * flips on the Settings page; whether the worker CAN do the thing (a
   * Chromium, a Docker engine, a Python, network isolation) is what it
   * reports on /health, and a feature is served only when both hold.
   * All off until an admin turns them on — closed, never open.
   */
  /** The headless browser behind the sandbox_browser_* tools. */
  sandboxBrowserEnabled: boolean;
  /** Charts drawn from Mermaid text (sandbox_render_chart, chat_write_chart). */
  sandboxChartsEnabled: boolean;
  /** Code spaces: a repository cloned on the worker, commands run in it. */
  sandboxWorkspacesEnabled: boolean;
  /** Containers started beside a code space's checkout; needs workspaces. */
  sandboxServicesEnabled: boolean;
  /** A caller's Python run over their own staged files (sandbox_run_python). */
  sandboxScriptsEnabled: boolean;
  /**
   * Accept scripts running WITH the worker's network where the worker
   * cannot start one without; the tool then says so in every result.
   */
  sandboxScriptsAllowNetwork: boolean;
  maxJqlResults: number;
  /**
   * The direct attachment limit: the largest file held whole in memory, to
   * be read into a prompt, have its text extracted, or go to a connector.
   */
  maxAttachmentBytes: number;
  /**
   * The largest file the store takes at all, sent in parts and never held
   * whole (docs/streaming-uploads-design.md). Never below the direct
   * limit, which is also what it is until an operator raises it.
   */
  maxUploadBytes: number;
  /**
   * How many bytes of files one person may own, counting what their
   * open uploads have declared. Deleting a file gives its room back.
   * 0 means no limit.
   */
  storageQuotaBytes: number;
  /**
   * A chat upload of more files than this is a mass upload: the composer
   * warns first, the prompt carries a manifest instead of each file's text,
   * and scanned files are OCR'd in the background.
   */
  massUploadThreshold: number;
  rateLimitPerUserPerMinute: number;
  accessTokenTtlMinutes: number;
  authorizationCodeTtlSeconds: number;
  refreshTokenTtlDays: number;
  /**
   * How long a browser session may go unused before it is ended, in
   * minutes (apps/web/lib/session.ts). The absolute 30-day lifetime still
   * caps it. Twelve hours by default: a working day plus slack, so a
   * laptop left signed in overnight on a shared desk is not a signed-in
   * laptop in the morning.
   */
  sessionIdleTimeoutMinutes: number;
  /**
   * Best-effort removal of identifiers from MCP tool results before they reach
   * a model (@renkei/redaction). On by default: the shipped detectors are
   * precise enough to run untuned, and a protection nobody switches on
   * protects nobody.
   */
  redactionEnabled: boolean;
  /**
   * Which detectors run. Patient names and phone numbers are absent from the
   * default on purpose — names because the marker vocabulary varies by org,
   * phone because signature blocks are full of them.
   */
  redactionDetectors: string[];
  /**
   * Extra medical-record-number shapes, in the redaction package's pattern
   * language (`MR-#######`), NOT regular expressions — admin-supplied regex
   * runs in a shared process and can be made to backtrack for minutes. There
   * is no universal MRN format, so a site has to say what its own look like.
   */
  redactionMrnFormats: string[];
  /**
   * How long agent run records (agent_runs + their step attempts) are kept
   * before the retention sweep prunes them. Run detail includes content —
   * tool call previews, resolved instructions — so retention is an org
   * policy, not a platform constant.
   */
  agentRunRetentionDays: number;
  /**
   * How long an agent's notifications are kept before the sweep prunes
   * them. The ceiling on what a person can choose to keep, not a per-user
   * setting: notifications name what an employee's automations did and to
   * what, so how long that record lives is the org's call, the same reason
   * `agentRunRetentionDays` is here.
   *
   * There is no "keep forever" value on purpose. This feed is high-volume
   * ambient record, not the audit trail — that is `audit_events` and the
   * card archive, both of which are kept.
   */
  agentNotificationRetentionDays: number;
  /**
   * How long the usage ledgers are kept: the per-run log (agent_run_log —
   * status, timing, cost; on failure the step, the kind, a clipped
   * message) and the per-call token ledger (llm_calls). Longer than run
   * retention on purpose: they exist so a year of usage, and "which step
   * has this agent been failing on all quarter", stay answerable after
   * the runs themselves are pruned. Content-light (never arguments,
   * results, or transcripts), but still an org policy.
   */
  agentUsageRetentionDays: number;
  /**
   * Days to keep a chat (its messages and attachments) after its last
   * activity; 0 keeps everything — an explicit opt-in, not the default,
   * since chats carry user and connector content. Enforced by the agents
   * worker's sweep.
   */
  chatRetentionDays: number;
  /**
   * How far back the agent optimizer looks when it gathers evidence —
   * captured failures, per-step token spend, recent failed runs. Wider
   * sees more history; narrower reflects the agent as it is now after an
   * edit. The failed-run samples it reads are bounded by run retention
   * regardless.
   */
  agentOptimizerWindowDays: number;
  /**
   * When on, a chat turn or agent run whose tool set reaches a PHI
   * connector (Mirth, OnBase, file shares) must run on a model whose
   * configuration records `baaCovered` (admin → Agent models → Data
   * handling); otherwise the turn or run is refused with a message that
   * says which model and why. Off by default: an org without those
   * connectors has nothing to gate.
   */
  phiConnectorsRequireCoveredModel: boolean;
  /**
   * Whether a file that lands in Artifacts is sent to the organization's
   * default model for a digest — a summary and keywords, stored in the
   * clear beside the sealed text so the Artifacts search can find a file
   * by what it is about (apps/web/lib/chat/artifact-digest.ts). Off by
   * default: the search then matches file names only, and no file text
   * leaves for a model on its own. One model call per file. A file a
   * chat's model writes gets its digest from that model as it writes it,
   * switch or not.
   */
  artifactDigestEnabled: boolean;
  /**
   * How deep an agent-triggers-agent chain may go. The queue's attempt
   * budget bounds retries, not fan-out; this is the fan-out bound.
   */
  agentMaxChainDepth: number;
  /**
   * The hard ceiling on one agent run's ACTIVE time, in minutes: the time
   * the run spends with the model and its own tool calls. Time spent
   * waiting on a person (a staged action batch awaiting acceptance, a
   * question awaiting an answer) and executing an accepted batch does not
   * count — the clock stops while control is out of the agent's hands and
   * resumes when it is handed back. Checked before every model call and
   * every tool call; reaching it ends the run as a timeout.
   */
  agentRunTimeoutMinutes: number;
  /**
   * The hard ceiling on tool calls one agent run may make — every call the
   * agent makes to a real tool, and each action it stages (counted once,
   * when proposed). The platform's own built-ins (finishing, remembering,
   * date arithmetic, asking a person) are free. The agent spends the
   * budget however it judges best, retries included, and is told what is
   * left as it goes.
   * Default 150; the admin API bounds it at 1000.
   */
  agentRunToolCallBudget: number;
  /** Per-tenant ceiling on runs started per day — the runaway-trigger brake. */
  agentMaxRunsPerDay: number;
  /**
   * Hard upper bound on how long a staged action batch or a question may
   * wait for the owner before it is treated as declined / unanswered. The
   * agent may ask for a shorter wait; this org ceiling clamps it live at
   * pause time.
   */
  agentApprovalMaxWaitDays: number;
  /**
   * Which agent runs need a person to accept a staged action batch even
   * when the agent auto-accepts — see ActApprovalPolicy. Read live by the
   * engine when a batch is staged, so a change bites in-flight agents; a
   * high-risk tool (lockedHighRiskTools, or the owner's own list) waits for
   * a person whatever this says.
   */
  agentActStepsRequireApproval: ActApprovalPolicy;
  /**
   * Tools the organization holds as high risk for everyone, whatever a
   * person's own lists say: an agent batch holding one always waits for a
   * person, a code space's Auto mode still asks before one, and a chat
   * cannot be told to "always allow" one or allow it for the whole chat.
   * Seeded by migration 196 with the tools whose effect is hard to take
   * back or reaches other people (sending mail, merging, deleting or
   * sharing documents, directory writes); operators change it on Settings.
   * Names are tool names as the model calls them. Unset reads as none.
   */
  lockedHighRiskTools: string[];
  /**
   * How stale watched content (Jira projects, Confluence spaces, document
   * libraries) may get before the worker polls it again. Atlassian offers
   * plain OAuth apps no push, so this dial IS that content's freshness —
   * and its provider-API bill. The worker's sweep wakes every 5 minutes, so
   * values below 5 cannot poll any faster.
   */
  contentPollMinutes: number;
  /**
   * How often the worker re-checks each opted-in WebEx grant's webhook
   * registration (repair, not sync — WebEx pushes events; this only notices
   * when WebEx has quietly dropped or deactivated the registration). Unlike
   * content polling this is pure overhead when nothing has rotted: every
   * check is one `/webhooks` call per opted-in grant, so a tenant with many
   * opted-in users can trip WebEx's per-app rate limit at a short interval.
   * The worker's sweep wakes every 15 minutes, so values below 15 cannot
   * check any faster.
   */
  webexWebhookHealthMinutes: number;
  /**
   * How long this tenant's own bored-logs rows are kept before the
   * retention sweep purges them. 0 = keep forever — an explicit opt-in,
   * not the default: log rows carry request and response bodies (encrypted
   * at rest, but still content), so unbounded retention has to be chosen,
   * not inherited. The sweep deletes straight
   * through each row's `tenantId` attribute, so one org's dial only ever
   * purges that org's rows — it does not wait on, or get vetoed by,
   * anyone else's choice.
   */
  logRetentionDays: number;
  /**
   * The minimum severity written to the console and to the logs table,
   * process-wide. Unlike retention, a write-time level cannot be sliced
   * per tenant — every tenant's activity flows through the same adapters
   * in the same process — so the effective level applied at runtime is the
   * MOST VERBOSE level any tenant has asked for (`getEffectiveLogLevel` /
   * `watchLogLevel`, in `./log-level-sync`), the same "the more permissive
   * request wins" choice `logRetentionDays` makes when tenants disagree.
   * Applied within the sync's poll interval, not at the next deploy — this
   * is what makes the level "dynamic while running": changing it here
   * takes effect without restarting anything.
   */
  logLevel: LogLevel;
  /**
   * Whether the knowledge index asks the org's default LLM model for
   * search keywords when it ingests an item (packages/knowledge/src/
   * keywords.ts). Off by default: it is one model call per indexed item,
   * which for a mailbox backfill is the dominant cost of ingestion, so an
   * org opts in knowing that.
   */
  knowledgeKeywordEnrichment: boolean;
  /**
   * Whether the coach marks — the guided tours that walk people through
   * a page (apps/web/lib/coach-marks) — run at all in this org. On by
   * default. The escape hatch: a tour that misbehaves is an overlay in
   * front of every page it belongs on, and this takes every tour down at
   * once, for everyone, without a deploy. Off, nothing starts unasked,
   * the Tutorials page says so, and nobody can start one by hand either.
   */
  coachMarksEnabled: boolean;
  /** What the organization is called where the app names it: the sign-in and consent pages. */
  organizationName: string;
  /**
   * Items shorter than this many characters are not sent for keyword
   * extraction. A one-line chat message or a two-sentence mail has nothing
   * a model can add over its own words, and skipping it is the difference
   * between paying per document and paying per message.
   */
  knowledgeKeywordMinChars: number;
  /**
   * How recent a chat's turn-stream heartbeat (the SSE connection at
   * chats/[chatId]/turns/[turnId]/stream/route.ts, recorded by
   * @renkei/notifications' presence.ts) must be, in seconds, for a chat
   * reply to count as already watched live and skip its desktop
   * notification entirely — no feed row, no push. 0 turns the check off:
   * every reply notifies, the behavior before this existed.
   *
   * That connection is touched when it opens, on its own ~15s keep-alive,
   * and again the instant the reply finishes streaming — so a window a
   * little past 15s already covers someone who was genuinely watching;
   * this mostly exists as a typo guard and a per-org escape hatch, not a
   * value that needs careful tuning.
   */
  chatReplyPresenceWindowSeconds: number;
  /**
   * What one code-workspace checkout on the sandbox may grow to before
   * further work in it is refused, in bytes. Enforced by the sandbox
   * worker on each write, so a change applies to existing checkouts
   * within the cache window. A person may ask for more than this for one
   * space; an approved request (sandbox_size_requests) raises the limit
   * for that space only, never for the org.
   */
  sandboxWorkspaceMaxBytes: number;
  /** RLIMIT_AS for one sandbox_run_python run, in bytes. */
  sandboxScriptMemoryBytes: number;
  /** Each code-space service container's memory ceiling, in bytes. */
  sandboxServiceMemoryBytes: number;
  /** Each code-space service container's process ceiling. */
  sandboxServicePids: number;
  /**
   * How long an evicted sandbox's archive is kept when nobody comes back
   * for it (docs/sandbox-orchestrator-design.md); the orchestrator drops
   * older ones.
   */
  sandboxArchiveRetentionDays: number;
  /** Verbose per-operation logging from the sandbox worker's workspace code: a diagnostic. */
  sandboxWorkspacesDebug: boolean;
  /**
   * The PRODUCT_NAME the AD Manager worker identifies this deployment as on
   * the legacy /RestAPI/* endpoints (unlock, reset-password, create, group
   * membership), which authenticate by AuthToken + PRODUCT_NAME.
   */
  admanagerProductName: string;
  /**
   * What the model is told when it writes the one summary of a person's
   * teams that their chats and bots carry (@renkei/agents/team-context).
   * '' is the built-in wording.
   */
  teamContextPrompt: string;
  /**
   * The host name code-space previews are served on, e.g.
   * `preview.example.com`: a separate origin from the app's, so a preview's
   * own HTML and script never run where the app's session is. The
   * operator's reverse proxy forwards that host to the app's
   * `/api/code/preview-host/` prefix. Empty serves previews on the app's
   * own origin, as before the setting existed.
   */
  codePreviewHost: string;
  /**
   * The most tokens one person may spend in a week, their agents' runs
   * included (the token ledger, llm_calls: input plus output); 0 sets no
   * weekly limit. Past it no new chat turn or agent run starts for them
   * until the week resets — what is already running finishes. An operator
   * can exempt a person or grant a boost (./token-limits.ts).
   */
  tokenLimitWeekly: number;
  /** The same per calendar month, which resets on the 1st at 00:00 in `tokenLimitTimeZone`; 0 sets none. */
  tokenLimitMonthly: number;
  /** The day the week resets on: 0 Sunday … 6 Saturday. Monday by default. */
  tokenLimitWeekResetDay: number;
  /** The time of day the week resets at, in minutes after midnight in `tokenLimitTimeZone`. */
  tokenLimitWeekResetMinute: number;
  /**
   * The IANA time zone the resets are told in ("America/New_York"): the
   * week's day and time, and the month's 1st at 00:00. UTC by default. A
   * zone with daylight saving keeps the reset at the same wall-clock time.
   */
  tokenLimitTimeZone: string;
  /**
   * Per-person limits on single models, by model id (llm_model_configs):
   * for the expensive ones. Each is on top of the limits above — a turn or
   * run on such a model needs room under both — and 0 sets none.
   */
  modelTokenLimits: Record<string, ModelTokenLimit>;
  /**
   * Whether anyone gets a Home briefing. Off, none is written for anybody
   * and Home is the chat box, whatever a person's own preference says.
   */
  briefingEnabled: boolean;
  /** The model briefings are read and written with, by roster id; '' is the organization's default. */
  briefingModelId: string;
  /**
   * What the organization decided about a connector's part in briefings,
   * by connector key: whether it is read at all, and what to look for in
   * it instead of the built-in words. A connector with no entry is read,
   * with the built-in words.
   */
  briefingConnectors: Record<string, BriefingConnectorRule>;
}

/** The organization's say over one connector in briefings. */
export interface BriefingConnectorRule {
  /** False: nobody's briefing reads this connector. */
  allowed: boolean;
  /** What to look for in it, in the organization's words; null for the built-in ones. */
  lookFor: string | null;
}

/** The longest "what to look for" an organization may write for a connector. */
export const BRIEFING_LOOK_FOR_MAX_CHARS = 2000;

/**
 * A stored map of connector rules. An entry that is not an object is
 * dropped, and one that says nothing (read it, with the built-in words)
 * is the same as no entry.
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

/** A model's own weekly and monthly limit per person; 0 sets none. */
export interface ModelTokenLimit {
  weekly: number;
  monthly: number;
}

/** A stored map of model limits; entries that are not two whole, non-negative numbers are dropped. */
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

/** The defaults formerly hardcoded in the environment schema. */
export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  readOnly: false,
  disabledConnectors: [],
  disabledTools: [],
  connectorAudiences: {},
  signInDefaultRoles: {},
  enableDcr: false,
  sandboxBrowserEnabled: false,
  sandboxChartsEnabled: false,
  sandboxWorkspacesEnabled: false,
  sandboxServicesEnabled: false,
  sandboxScriptsEnabled: false,
  sandboxScriptsAllowNetwork: false,
  maxJqlResults: 100,
  maxAttachmentBytes: 20_971_520, // 20MB
  maxUploadBytes: 20_971_520, // the direct limit, until raised
  storageQuotaBytes: 107_374_182_400, // 100GB a person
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
  // Above the worker's 15-minute sweep floor: the previous fixed 15-minute
  // cadence was tripping WebEx's rate limit on orgs with many opted-in
  // users, one `/webhooks` call per grant every pass.
  webexWebhookHealthMinutes: 60,
  logRetentionDays: 90,
  logLevel: 'info',
  knowledgeKeywordEnrichment: false,
  coachMarksEnabled: true,
  organizationName: 'Renkei',
  knowledgeKeywordMinChars: 500,
  chatReplyPresenceWindowSeconds: 30,
  sandboxWorkspaceMaxBytes: 8 * 1_073_741_824, // 8GB
  sandboxScriptMemoryBytes: 2 * 1_073_741_824, // 2GB
  sandboxServiceMemoryBytes: 1_073_741_824, // 1GB
  sandboxServicePids: 512,
  sandboxArchiveRetentionDays: 90,
  sandboxWorkspacesDebug: false,
  admanagerProductName: 'Renkei',
  teamContextPrompt: '',
  codePreviewHost: '',
  tokenLimitWeekly: 0,
  tokenLimitMonthly: 0,
  tokenLimitWeekResetDay: 1,
  tokenLimitWeekResetMinute: 0,
  tokenLimitTimeZone: 'UTC',
  modelTokenLimits: {},
  briefingEnabled: true,
  briefingModelId: '',
  briefingConnectors: {},
};

/** How long a read of the org's settings is served from memory. */
export const DEFAULT_SETTINGS_CACHE_TTL_MS = 60_000;

/**
 * The settings cache's lifetime: a minute, unless RENKEI_CONFIG_CACHE_TTL_MS
 * names another (the browser suite sets 0; see configCacheTtlMs).
 */
export function settingsCacheTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  return configCacheTtlMs(DEFAULT_SETTINGS_CACHE_TTL_MS, env);
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

let orgCache: CacheEntry<OrgSettings> | null = null;

/** A stored string, trimmed; anything else (or an empty string) is the default. */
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

/** The first non-scalar setting, so it needs its own guard rather than coerce. */
function coerceStringList(current: unknown, fallback: string[]): string[] {
  if (!Array.isArray(current)) return fallback;
  return current.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
}

/**
 * A map of string lists; keys whose value is not a list are dropped, and
 * an empty list is kept (it is a meaningful "everyone" for audiences).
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
 * The org's settings, defaults filled in for anything unset. Cached briefly;
 * a change takes effect within the TTL (or immediately after a setter, which
 * invalidates).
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
    connectorAudiences: coerceStringListRecord(stored.get('connector_roles'), d.connectorAudiences),
    signInDefaultRoles: coerceStringListRecord(
      stored.get('sign_in_default_roles'),
      d.signInDefaultRoles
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
    // A new key rather than a reused one: the old `redaction_mrn_patterns`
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
    teamContextPrompt: coerceString(stored.get('team_context_prompt'), d.teamContextPrompt),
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
    briefingModelId: coerceString(stored.get('briefing_model_id'), d.briefingModelId),
    briefingConnectors: coerceBriefingConnectors(
      stored.get('briefing_connectors'),
      d.briefingConnectors
    ),
  };

  orgCache = { value: settings, expiresAt: Date.now() + settingsCacheTtlMs() };
  return ok(settings);
}

/**
 * The domain keys and storage paths were derived under while this
 * deployment was multi-tenant: the organization's id then, kept as the
 * `legacy_key_domain` setting by the migration that removed tenants. A
 * deployment born single-organization has no such row and uses a fixed
 * word. Read once per process: it never changes while the process runs.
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

/** Test hook. */
export function resetKeyDomain(): void {
  keyDomain = null;
}

/** Upsert a subset of org settings; unspecified fields keep their value. */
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
    ['connector_roles', updates.connectorAudiences],
    ['sign_in_default_roles', updates.signInDefaultRoles],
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
    ['team_context_prompt', updates.teamContextPrompt],
    ['code_preview_host', updates.codePreviewHost],
    ['token_limit_weekly', updates.tokenLimitWeekly],
    ['token_limit_monthly', updates.tokenLimitMonthly],
    ['token_limit_week_reset_day', updates.tokenLimitWeekResetDay],
    ['token_limit_week_reset_minute', updates.tokenLimitWeekResetMinute],
    ['token_limit_time_zone', updates.tokenLimitTimeZone],
    ['model_token_limits', updates.modelTokenLimits],
    ['briefing_enabled', updates.briefingEnabled],
    ['briefing_model_id', updates.briefingModelId],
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
 * The most a (tenant, subject)'s code-workspace checkout may grow to: the
 * org's limit, or the subject's largest approved size request when that is
 * larger. An approval only ever raises that one workspace's limit — lowering the
 * org limit below an earlier approval does not take the approval away.
 * Falls back to the org limit if the request table cannot be read, so a
 * database blip never turns into a refusal to write.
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
 * The deployment's public base URL from PUBLIC_BASE_URL, or null when unset —
 * outside production, web callers then fall back to the request's own
 * origin (see web's getOrigin); a production web boot refuses to start
 * without it (publicBaseUrlRefusal).
 *
 * Deliberately NOT a platform_settings row, and an exception to Decision #19's
 * policy-is-data rule: this value gates the OIDC redirect_uri, so it must be
 * correct before anyone can authenticate — a setting only reachable behind
 * sign-in cannot configure sign-in. It previously lived in the database, which
 * meant hand-seeding by SQL and silent reversion to localhost whenever the
 * database was rebuilt.
 */
export function getPublicBaseUrl(): string | null {
  const fromEnv = process.env.PUBLIC_BASE_URL?.trim();
  return fromEnv ? fromEnv.replace(/\/+$/, '') : null;
}

/**
 * Why a production web boot must stop for want of a declared origin, or null.
 * Without PUBLIC_BASE_URL the origin is read off request headers, which any
 * client can set; it gates the OIDC redirect_uri, the MCP issuer and every
 * connector callback, so production does not guess it.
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

/** Test hook. */
export function invalidateSettingsCache(): void {
  orgCache = null;
}

export { getEffectiveLogLevel, watchLogLevel } from './log-level-sync';
export * from './token-limits';
export { isTimeZone } from './zone-time';
