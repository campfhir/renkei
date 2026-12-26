/**
 * The usage ledgers, aggregated: tokens by surface and model (chat_turns,
 * llm_calls, image_usage, document_usage), runs (agent_run_log), tool calls
 * (tool_calls) and voice (voice_usage), over a window of whole calendar
 * days in the viewer's zone. Org-wide when `owner` is null, or narrowed to
 * one person's own chats, agents and calls.
 *
 * What the store answers is sums and counts; labels, ranks and scores are
 * the caller's (apps/web/lib/usage).
 */

/**
 * A window of whole calendar days in the viewer's zone: `days` of them, the
 * last one `endOffsetDays` before today (`{ days: 1, endOffsetDays: 1 }` is
 * yesterday), today being the date `now` falls on there. A window that runs
 * up to today has an open end, so a row written a second after `now` still
 * counts.
 */
export interface UsageSpan {
  days: number;
  endOffsetDays: number;
}

export interface UsageWindow {
  span: UsageSpan;
  /** An IANA zone name the caller validated. */
  timeZone: string;
  /** The moment the window is read at: the caller's clock, not the database's. */
  now: Date;
}

/** Bucket keys in the viewer's zone: YYYY-MM-DD, or YYYY-MM-DDTHH for an hourly series. */
export type UsageGranularity = 'day' | 'hour';

export interface SurfaceTokens {
  /** Everything the model read, cached or not. */
  input: number;
  output: number;
  /**
   * Of `input`: served from the provider's cache, and written to it. From
   * the token ledger, so 0 for calls recorded before it kept the chat.
   */
  cacheRead: number;
  cacheWrite: number;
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
  /** Distinct subjects with a model call in the window; 0 when scoped to one person. */
  activeUsers: number;
  /** Everyone with an identity row; 0 when scoped. */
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

/** One person's spend: their own chats' tokens, and their agents'. */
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

/** An agent's succeeded runs in the window, with what they spent and did. */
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

/** Who made a tool call: a person in a chat, or one of their bots. */
export type ToolCaller = 'all' | 'people' | 'bots';

/** A tool's calls over a window, with how many of them bots made; the rest were people's. */
export interface ToolCallerRow extends OrgToolRow {
  botCalls: number;
  botErrors: number;
}

export interface ModelTokenRow {
  provider: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  /** Of `inputTokens`: served from the provider's cache, and written to it. */
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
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

/** One picture an image model drew (image_usage), as the caller bounded it. */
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

/** One call to the speech service (voice_usage), as the caller bounded it. */
export interface NewVoiceUsage {
  subject: string;
  kind: string;
  characters: number;
  audioMs: number;
  provider: string;
  voice: string | null;
  locale: string | null;
}

/**
 * A call's tokens by what they were (migration 252). The input buckets add
 * up to the call's input tokens and the output buckets to its output
 * tokens; how they are worked out is @renkei/agent-llm's usage-breakdown.ts.
 */
export interface LlmCallBreakdown {
  input: {
    platform: number;
    toolDefinitions: number;
    instructions: number;
    memory: number;
    files: number;
    summary: number;
    userMessages: number;
    toolResults: number;
    replies: number;
  };
  output: { response: number; thinking: number; toolCalls: number };
}

/** The token ledger over a window, by what the tokens were. */
export interface TokenBreakdownTotals extends LlmCallBreakdown {
  /** Every token in the window, broken down or not. */
  inputTokens: number;
  outputTokens: number;
  /** Of `inputTokens`: served from the provider's cache, and written to it. */
  cacheReadInputTokens: number;
  cacheWriteInputTokens: number;
  /**
   * Of the totals: the calls that carry no breakdown (written before it was
   * kept, or by a caller that keeps none), by what each was made for. They
   * are in no bucket above. In order of purpose.
   */
  unsplit: UnsplitCalls[];
}

/** Tokens of the calls made for one purpose, counted whole. */
export interface UnsplitCalls {
  purpose: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Who the platform's own upkeep is recorded as (a bot's description, its
 * memory folded, a document's keywords): nobody asked for it, so it is on
 * no person's usage, only the organization's.
 */
export const ORGANIZATION_BACKGROUND_SUBJECT = 'org:background';

/** One row of the token ledger (llm_calls), as a caller records it. */
export interface NewLlmCallUsage {
  subject: string;
  agentId: string | null;
  /** The chat the call was made in; null outside one. */
  chatId?: string | null;
  runId: string | null;
  /** A uuid, or null (the ledger's step column is typed uuid). */
  stepId: string | null;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  /** Null when the caller did not break the call down. */
  breakdown?: LlmCallBreakdown | null;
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

/** One source of a bot's tasks over a window (usage.botAskers). */
export interface BotAskerRow {
  /** The person who asked; null when a bot or nobody did. */
  askedBySubject: string | null;
  /** The bot that handed the tasks on; null when a person or nobody did. */
  askedByAgentId: string | null;
  /** What started the tasks nobody asked for (`event`, `schedule`, `api`, …); null otherwise. */
  triggerKind: string | null;
  tasks: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  /** When the newest of them started (ISO). */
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
  /** Tokens by surface: a space-less chat, a chat space, a code space, agents, images, documents. */
  surfaceTokens(window: UsageWindow, owner: string | null): Promise<OrgTokenTotals>;
  activityTotals(window: UsageWindow, owner: string | null): Promise<OrgActivityTotals>;
  /** One entry per bucket with any activity, ascending by key. */
  dailySeries(
    window: UsageWindow,
    owner: string | null,
    granularity: UsageGranularity
  ): Promise<OrgDay[]>;
  /** Everyone who spent anything in the window, by subject. */
  spendBySubject(window: UsageWindow): Promise<SubjectSpend[]>;
  /** Agents by token spend, largest first (ties by agent id), with their run counts. */
  topAgentsByTokens(
    window: UsageWindow,
    owner: string | null,
    limit: number
  ): Promise<TopAgentRow[]>;
  /** Agents with at least `minSucceededRuns` succeeded runs, by agent id. */
  succeededAgentRuns(
    window: UsageWindow,
    owner: string | null,
    minSucceededRuns: number
  ): Promise<SucceededAgentRuns[]>;
  /** Tools by call count, most first (ties by tool, then connector). */
  topTools(window: UsageWindow, owner: string | null, limit: number): Promise<OrgToolRow[]>;
  /**
   * Tools by call count with the bots' share of each, most first (ties by
   * tool, then connector). `caller` keeps only people's calls or only
   * bots', and ranks by those.
   */
  toolsByCaller(
    window: UsageWindow,
    owner: string | null,
    limit: number,
    caller: ToolCaller
  ): Promise<ToolCallerRow[]>;
  /** Models by tokens, largest first (ties by provider, then model; nulls last). */
  tokensByModel(window: UsageWindow, owner: string | null, limit: number): Promise<ModelTokenRow[]>;
  /**
   * The whole token ledger (chats, bots and every other call alike) by what
   * the tokens were, with the cached share, and the calls that were not broken down by purpose.
   */
  tokenBreakdown(window: UsageWindow, owner: string | null): Promise<TokenBreakdownTotals>;
  /** Voice use by kind, by kind. */
  voiceByKind(window: UsageWindow, owner: string | null): Promise<VoiceKindTotals[]>;
  /** Voice use by subject and kind, by subject then kind. */
  voiceBySubject(window: UsageWindow): Promise<Required<VoiceKindTotals>[]>;
  imageTotals(window: UsageWindow, owner: string | null): Promise<ImageTotals>;
  /** Image use by subject, by subject. */
  imageBySubject(window: UsageWindow): Promise<(ImageTotals & { subject: string })[]>;
  /** Document work by kind, by kind. */
  documentByKind(window: UsageWindow, owner: string | null): Promise<DocumentKindTotals[]>;
  recordDocument(usage: NewDocumentUsage): Promise<void>;
  /** One picture drawn, now. */
  recordImage(usage: NewImageUsage): Promise<void>;
  /** One speech-service call, now. */
  recordVoice(usage: NewVoiceUsage): Promise<void>;
  /** Add one row to the token ledger (llm_calls), dated now. */
  recordLlmCall(call: NewLlmCallUsage): Promise<void>;
  /** One bot's totals across the three ledgers, whoever it worked for. */
  botTotals(agentId: string, window: UsageWindow): Promise<UtilizationTotals>;
  /** One bot's series, ascending by bucket key. */
  botSeries(
    agentId: string,
    window: UsageWindow,
    granularity: UsageGranularity
  ): Promise<UtilizationDay[]>;
  /** The tools one bot called, most calls first (ties by tool, then connector). */
  botTopTools(agentId: string, window: UsageWindow, limit: number): Promise<OrgToolRow[]>;
  /** The models one bot called, largest first (ties by provider, then model; nulls last). */
  botTokensByModel(agentId: string, window: UsageWindow, limit: number): Promise<ModelTokenRow[]>;
  /**
   * Who gave one bot its tasks in the window: a row per person who asked,
   * per bot that handed it one, and per kind of start nobody asked for
   * (a watch, the clock, another system). Most tasks first; ties by
   * person, then bot, then kind (nulls last).
   */
  botAskers(agentId: string, window: UsageWindow): Promise<BotAskerRow[]>;
  /** One person's totals across the three ledgers. */
  personTotals(subject: string, window: UsageWindow): Promise<UtilizationTotals>;
  /** One person's series, ascending by bucket key. */
  personSeries(
    subject: string,
    window: UsageWindow,
    granularity: UsageGranularity
  ): Promise<UtilizationDay[]>;
  /** Every agent the person owns, by name (ties by id), with its share of the window. */
  personAgents(subject: string, window: UsageWindow): Promise<AgentUtilizationRow[]>;
  /**
   * The person's recurring failures on enabled agents, most frequent first,
   * then most recent (further ties by agent, step, kind and outcome).
   */
  failureSignatures(
    subject: string,
    window: UsageWindow,
    limit: number
  ): Promise<FailureSignature[]>;
}
