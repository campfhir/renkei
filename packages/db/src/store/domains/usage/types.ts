/**
 * invariant: every read covers a window of whole calendar days in the viewer's
 * zone, org-wide when `owner` is null, or narrowed to one person's own chats,
 * agents and calls. The ledgers are tokens by surface and model (chat_turns,
 * llm_calls, image_usage, document_usage), runs (agent_run_log), tool calls
 * (tool_calls) and voice (voice_usage).
 *
 * What the store answers is sums and counts; labels, ranks and scores are the
 * caller's (apps/web/lib/usage).
 */

/**
 * invariant: `days` whole calendar days in the viewer's zone, the last one
 * `endOffsetDays` before today, today being the date `now` falls on there. A
 * window that runs up to today has an open end, so a row written a second after
 * `now` still counts.
 *
 * example: `{ days: 1, endOffsetDays: 1 }` is yesterday.
 */
export interface UsageSpan {
  days: number;
  endOffsetDays: number;
}

export interface UsageWindow {
  span: UsageSpan;
  /** invariant: an IANA zone name the caller validated. */
  timeZone: string;
  /** invariant: the moment the window is read at: the caller's clock, not the database's. */
  now: Date;
}

/**
 * invariant: bucket keys are in the viewer's zone: YYYY-MM-DD, or YYYY-MM-DDTHH
 * for an hourly series.
 */
export type UsageGranularity = 'day' | 'hour';

export interface SurfaceTokens {
  input: number;
  output: number;
}

export interface OrgTokenTotals {
  chat: SurfaceTokens;
  spaces: SurfaceTokens;
  codeSpaces: SurfaceTokens;
  agents: SurfaceTokens;
  images: SurfaceTokens;
  documents: SurfaceTokens;
}

export interface OrgActivityTotals {
  runs: number;
  failures: number;
  toolCalls: number;
  toolErrors: number;
  /** invariant: distinct subjects with a model call in the window; 0 when scoped to one person. */
  activeUsers: number;
  /** invariant: everyone with an identity row; 0 when scoped. */
  totalUsers: number;
}

export interface OrgDay {
  day: string;
  chatInputTokens: number;
  chatOutputTokens: number;
  spaceInputTokens: number;
  spaceOutputTokens: number;
  codeSpaceInputTokens: number;
  codeSpaceOutputTokens: number;
  agentInputTokens: number;
  agentOutputTokens: number;
  imageInputTokens: number;
  imageOutputTokens: number;
  images: number;
  imageBytes: number;
  documentInputTokens: number;
  documentOutputTokens: number;
  runs: number;
  failures: number;
  toolCalls: number;
  toolErrors: number;
}

export interface SubjectSpend {
  subject: string;
  chatTokens: number;
  agentTokens: number;
}

export interface TopAgentRow {
  agentId: string;
  name: string;
  enabled: boolean;
  inputTokens: number;
  outputTokens: number;
  runs: number;
}

export interface SucceededAgentRuns {
  agentId: string;
  name: string;
  succeededRuns: number;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
}

export interface OrgToolRow {
  tool: string;
  connector: string | null;
  calls: number;
  errors: number;
}

export interface ModelTokenRow {
  provider: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  calls: number;
}

export interface VoiceKindTotals {
  subject?: string;
  kind: string;
  calls: number;
  characters: number;
  audioMs: number;
}

export interface ImageTotals {
  images: number;
  bytes: number;
  inputTokens: number;
  outputTokens: number;
}

export interface DocumentKindTotals {
  kind: string;
  count: number;
  pages: number;
  inputTokens: number;
  outputTokens: number;
}

export interface NewDocumentUsage {
  subject: string;
  artifactId: string | null;
  kind: string;
  pages: number;
  inputTokens: number;
  outputTokens: number;
}

export interface NewImageUsage {
  subject: string;
  surface: string;
  provider: string;
  model: string;
  imageBytes: number;
  width: number | null;
  height: number | null;
  inputTokens: number;
  outputTokens: number;
}

export interface NewVoiceUsage {
  subject: string;
  kind: string;
  characters: number;
  audioMs: number;
  provider: string;
  voice: string | null;
  locale: string | null;
}

export interface NewLlmCallUsage {
  subject: string;
  agentId: string | null;
  runId: string | null;
  /** invariant: a uuid, or null (the ledger's step column is typed uuid). */
  stepId: string | null;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  llmModelId: string | null;
  provider: string | null;
  model: string | null;
  durationMs: number | null;
}

export interface UtilizationTotals {
  inputTokens: number;
  outputTokens: number;
  chatInputTokens: number;
  chatOutputTokens: number;
  runs: number;
  failures: number;
  toolCalls: number;
  toolErrors: number;
}

export interface BotAskerRow {
  /** invariant: the person who asked; null when a bot or nobody did. */
  askedBySubject: string | null;
  /** invariant: the bot that handed the tasks on; null when a person or nobody did. */
  askedByAgentId: string | null;
  /**
   * invariant: what started the tasks nobody asked for (`event`, `schedule`,
   * `api`, …); null otherwise.
   */
  triggerKind: string | null;
  tasks: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  /** invariant: when the newest of them started (ISO). */
  lastAt: string;
}

export interface UtilizationDay {
  day: string;
  inputTokens: number;
  outputTokens: number;
  runs: number;
  failures: number;
  toolCalls: number;
  toolErrors: number;
}

export interface AgentUtilizationRow {
  agentId: string;
  name: string;
  enabled: boolean;
  runs: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  lastFailureAt: string | null;
  lastFailureStep: string | null;
  lastFailureKind: string | null;
}

export interface FailureSignature {
  agentId: string;
  agentName: string;
  stepName: string | null;
  errorKind: string | null;
  outcomeCode: string | null;
  count: number;
  lastAt: string;
  lastError: string | null;
}

export interface UsageStore {
  /**
   * invariant: the surfaces are a space-less chat, a chat space, a code space,
   * agents, images and documents.
   */
  surfaceTokens(window: UsageWindow, owner: string | null): Promise<OrgTokenTotals>;
  activityTotals(window: UsageWindow, owner: string | null): Promise<OrgActivityTotals>;
  /** invariant: one entry per bucket with any activity, ascending by key. */
  dailySeries(
    window: UsageWindow,
    owner: string | null,
    granularity: UsageGranularity
  ): Promise<OrgDay[]>;
  /** invariant: everyone who spent anything in the window, ordered by subject. */
  spendBySubject(window: UsageWindow): Promise<SubjectSpend[]>;
  /** invariant: largest token spend first (ties by agent id). */
  topAgentsByTokens(
    window: UsageWindow,
    owner: string | null,
    limit: number
  ): Promise<TopAgentRow[]>;
  /** invariant: ordered by agent id. */
  succeededAgentRuns(
    window: UsageWindow,
    owner: string | null,
    minSucceededRuns: number
  ): Promise<SucceededAgentRuns[]>;
  /** invariant: most calls first (ties by tool, then connector). */
  topTools(window: UsageWindow, owner: string | null, limit: number): Promise<OrgToolRow[]>;
  /** invariant: most tokens first (ties by provider, then model; nulls last). */
  tokensByModel(window: UsageWindow, owner: string | null, limit: number): Promise<ModelTokenRow[]>;
  /** invariant: ordered by kind. */
  voiceByKind(window: UsageWindow, owner: string | null): Promise<VoiceKindTotals[]>;
  /** invariant: ordered by subject, then kind. */
  voiceBySubject(window: UsageWindow): Promise<Required<VoiceKindTotals>[]>;
  imageTotals(window: UsageWindow, owner: string | null): Promise<ImageTotals>;
  /** invariant: ordered by subject. */
  imageBySubject(window: UsageWindow): Promise<(ImageTotals & { subject: string })[]>;
  /** invariant: ordered by kind. */
  documentByKind(window: UsageWindow, owner: string | null): Promise<DocumentKindTotals[]>;
  recordDocument(usage: NewDocumentUsage): Promise<void>;

  recordImage(usage: NewImageUsage): Promise<void>;

  recordVoice(usage: NewVoiceUsage): Promise<void>;

  recordLlmCall(call: NewLlmCallUsage): Promise<void>;
  /** invariant: totals span the three ledgers, whoever the bot worked for. */
  botTotals(agentId: string, window: UsageWindow): Promise<UtilizationTotals>;
  /** invariant: ascending by bucket key. */
  botSeries(
    agentId: string,
    window: UsageWindow,
    granularity: UsageGranularity
  ): Promise<UtilizationDay[]>;
  /** invariant: most calls first (ties by tool, then connector). */
  botTopTools(agentId: string, window: UsageWindow, limit: number): Promise<OrgToolRow[]>;
  /** invariant: most tokens first (ties by provider, then model; nulls last). */
  botTokensByModel(agentId: string, window: UsageWindow, limit: number): Promise<ModelTokenRow[]>;
  /**
   * invariant: a row per person who asked, per bot that handed it a task, and
   * per kind of start nobody asked for (a watch, the clock, another system).
   * Most tasks first; ties by person, then bot, then kind (nulls last).
   */
  botAskers(agentId: string, window: UsageWindow): Promise<BotAskerRow[]>;
  /** invariant: totals span the three ledgers. */
  personTotals(subject: string, window: UsageWindow): Promise<UtilizationTotals>;
  /** invariant: ascending by bucket key. */
  personSeries(
    subject: string,
    window: UsageWindow,
    granularity: UsageGranularity
  ): Promise<UtilizationDay[]>;
  /** invariant: every agent the person owns, by name (ties by id). */
  personAgents(subject: string, window: UsageWindow): Promise<AgentUtilizationRow[]>;
  /**
   * invariant: only enabled agents. Most frequent first, then most recent
   * (further ties by agent, step, kind and outcome).
   */
  failureSignatures(
    subject: string,
    window: UsageWindow,
    limit: number
  ): Promise<FailureSignature[]>;
}
