/**
 * The run executor: claims a `{ runId }` job and lets the agent work.
 *
 * An agent is instructions and tools (@renkei/agents' definition.ts). A
 * run is ONE conversation: the system prompt carries the frame, the
 * owner's guardrails, the instructions, knowledge and memory; the opening
 * message carries this run's input; then the model calls tools, reads
 * results, retries when something does not work, and ends with
 * finish_run. There is no plan for the engine to walk — what it enforces
 * is the boundary around the agent's autonomy:
 *
 *  - ACTIVE TIME: the org's agentRunTimeoutMinutes, counted only while
 *    the agent holds control (`agent_runs.active_ms`). A wait on a person
 *    — a staged batch awaiting acceptance, a question awaiting an answer —
 *    and the batch's own execution stop the clock; it resumes when the
 *    run is handed back.
 *  - TOOL CALLS: the org's agentRunToolCallBudget, counted from the turn
 *    rows (every real tool call, and each staged action), never from an
 *    in-memory counter that could drift. Built-ins are free.
 *  - NO DIRECT WRITES: the agent's own MCP token is minted with its READ
 *    tools only. Every tool that changes something is staged with
 *    stage_actions into an `agent_action_batches` row, accepted by a
 *    person (or by auto-accept, where the org allows it), and run by the
 *    separate executor (actions.ts) under a token of its own; the agent
 *    reads each outcome when control comes back.
 *
 * The database is the engine's memory. Each model turn is an
 * agent_run_steps row (step_id 'turn', attempt = turn number) written
 * BEFORE the model is called, updated as each tool result lands, and
 * sealed under the owner's automation key (turn-detail.ts). A redelivered
 * job — a crash, a deploy, a wake after a pause — rebuilds the
 * conversation from the rows and carries on from exactly where it was;
 * `unique(run_id, step_id, iteration, attempt)` makes a second executor of
 * the same run fail loudly instead of acting twice.
 */

import { aboutPersonForPrompt } from '@renkei/agents/person-context';
import { teamsForPrompt } from '@renkei/agents/team-context';
import { randomUUID } from 'node:crypto';
import { agentAttrs, agentAttrsFor, getDataStore, type AgentFields } from '@renkei/db';
import type { AgentRunExecutionRecord, Json } from '@renkei/db';
import {
  APPROVAL_DEFAULT_TIMEOUT_HOURS,
  BUILTIN_VARIABLES,
  actApprovalReason,
  askerMayChange,
  askerStanding,
  outsideFor,
  ownerDecidesFor,
  readOnlyAskerText,
  type AskerStanding,
  otherAsker,
  deciderOf,
  isOrganizationBot,
  keepsItsOwnNotes,
  personAskedFor,
  spenderOf,
  batchReportForAgent,
  friendlyToolName,
  isExternallyTriggered,
  mergeOpenedDetail,
  parseAgentDefinition,
  askedQuestionsOf,
  answersForAgent,
  RUN_COMPACTION_SYSTEM,
  RUN_KEEP_RECENT_TURNS,
  RUN_SUMMARY_MAX_CHARS,
  foldBatches,
  foldRequestText,
  summaryOpening,
  parseStagedActions,
  allowedActionsForRun,
  projectOfRun,
  toolsForRun,
  parseStoredActions,
  parseStoredResults,
  resolveTime,
  weekdayOf,
  sealedDetailOf,
  splitDetailForSealing,
  cleanTaskTitle,
  TIME_UNITS,
  type ActionBatchStatus,
  type AgentDefinition,
  type FormNode,
  type ResolveTimeRequest,
  type StagedAction,
  type TimeUnit,
} from '@renkei/agents';
import {
  ASK_PERSON_DEF,
  ASK_PERSON_TOOL,
  FINISH_RUN_DEF,
  FINISH_RUN_TOOL,
  REMEMBER_DEF,
  REMEMBER_TOOL,
  MAX_CONCURRENT_SUB_AGENTS,
  MAX_SUB_AGENT_TOOL_CALLS,
  MAX_SUB_AGENTS_PER_RUN,
  MAX_SUB_AGENT_TURNS,
  SPAWN_AGENT_DEF,
  SPAWN_AGENT_TOOL,
  EXECUTE_TOOLS_TOOL,
  HAND_TO_TEAMMATE_DEF,
  HAND_TO_TEAMMATE_TOOL,
  HANDED_OVER_TEXT,
  MAX_HANDOFFS_PER_RUN,
  handOffArgsOf,
  teammatesText,
  SUB_AGENT_REPORT_CHARS,
  RESOLVE_TIME_DEF,
  RESOLVE_TIME_TOOL,
  CHAT_STARTED_TEXT,
  RUN_RESULT_CHARS,
  STAGE_ACTIONS_TOOL,
  TOOL_RESULT_CHARS,
  budgetIsLow,
  budgetLine,
  scriptReminder,
  buildRunOpening,
  buildStageActionsDef,
  resumeMessage,
  runSystemSections,
  spawnArgsOf,
  subAgentSystemPrompt,
  untrustedBlock,
  type RunLimits,
} from '@renkei/agents/run-prompts';
import {
  resolveAgentLlm,
  ESTIMATE_CHARS_PER_TOKEN,
  blockChars,
  breakdownOf,
  joinSections,
  contextWindowOfLlm,
  fitMessages,
  messagesChars,
  overCompactionThreshold,
  transcriptBudgetChars,
  maskCredentialHeaders,
  phiCoveredModelRefusal,
  wireRequestCauseOf,
  type LlmContentBlock,
  type LlmMessage,
  type LlmToolDef,
  type LlmUsage,
  type PromptSection,
  type ResolvedLlm,
  type TokenBreakdown,
} from '@renkei/agent-llm';
import { getOrgSettings, getPublicBaseUrl } from '@renkei/settings';
import { toolKindOf } from '@renkei/tool-outcomes';
import {
  NOTIFIER_TOOLS,
  notifierFor,
  notificationDeliverer,
  writeNotificationRow,
  type Notifier,
} from './notifications';
import { getNotificationPrefs, getZonedBriefingPrefs } from '@renkei/user-prefs';
import { zoneElsewhere, zonedParts } from '@renkei/settings/zone-time';
import { delegateClient } from '@renkei/delegate-client';
import type { QueueProducer } from '@renkei/queue';
import type { McpClient, McpToolInfo, McpToolResult } from './mcp-client';
import { MessageReleased } from '@renkei/worker-loop';
import { AgentMcpClient } from './mcp-client';
import {
  TOOL_SCRIPT_MAX_RESUMES,
  openScriptRun,
  sandboxConfig,
  sandboxToolScriptsServed,
  sbRunToolScript,
  type ScriptSeal,
} from '@renkei/sandbox-client';
import { TOOL_SCRIPT_MAX_SAVED_BYTES, type ScriptStepRecord } from '@renkei/connector-sandbox';
import { BOT_EXECUTE_TOOLS_DEF, runBotScript } from './tool-script';
import { mintRunToken, revokeRunToken } from './token';
import {
  appendAgentMemory,
  readAgentMemory,
  renderAgentMemory,
  renderAgentKnowledgeNotes,
} from '@renkei/agents/memory';
import { recordAgentRunOutcome, recordLlmCall } from '@renkei/agents/runs';
import { logger, secure } from './logger';
import { AWAITING_TEAMMATE, handToTeammate, loadRunTeam, type RunTeam } from './teammates';
import { isRecord } from '@renkei/guards';

/** The step_id every turn row carries: a run has turns, not steps. */
export const TURN_STEP_ID = 'turn';
/**
 * The per-field cap on what a turn row keeps for the timeline: previews of
 * tool arguments and results. A display bound only — what the model reads
 * is bounded by TOOL_RESULT_CHARS.
 */
const PREVIEW_CHARS = 2_000;
/** A sub-agent's system prompt and tool list, generously: its budget's fixed part. */
const SUB_AGENT_FIXED_CHARS = 60_000;
const TOKEN_SLACK_SECONDS = 15 * 60;
/** Parents walked to find a chained run's root trigger — past any org's chain depth. */
const MAX_CHAIN_WALK = 10;
/** Model turns in a row that call no tool before the run is ended as stuck. */
const MAX_IDLE_TURNS = 3;
/**
 * How long a bot waits for the teammate it asked to answer it. Under the
 * hour after which the approval sweep re-drives a waiting run that has no
 * card, so a wait on a teammate ends by its own deadline first.
 */
const TEAMMATE_WAIT_MS = 50 * 60_000;
/** The statuses a teammate's run ends in. */
const TEAMMATE_ENDED = ['succeeded', 'failed', 'stopped', 'canceled'];

/** What a turn opens with after a reply that called no tool. */
const IDLE_NUDGE =
  'Use your tools to make progress, stage the changes that are needed, or call finish_run if you are done.';
/** The knowledge tool a run is given whenever its agent keeps notes. */
const KNOWLEDGE_TOOL = 'agent_knowledge_list';

export interface FinalizedRun {
  runId: string;
  agentId: string;
  ownerSubject: string;
  /**
   * 'stopped' = the agent found nothing to do — not a failure.
   * 'canceled' = someone asked it to stop; always carries `quiet: true`.
   */
  status: 'succeeded' | 'failed' | 'stopped' | 'canceled';
  errorKind: string | null;
  error: string | null;
  /** What the run hands a chained agent: its summary and result. */
  vars: Record<string, string>;
  /**
   * A deliberate silent stop: no notification, no chaining — "not
   * relevant, do nothing" ends invisibly everywhere except run history.
   */
  quiet: boolean;
}

export interface EngineDeps {
  /** Base URL the worker reaches the web app on (RENKEI_WEB_INTERNAL_URL). */
  webBaseUrl: string;
  /** Where accepted batches go for the action executor (actions.ts). */
  actionsProducer: QueueProducer;
  /**
   * Where a run one bot hands a teammate is queued (teammates.ts). Left
   * out, the actions producer: in the worker they are the one agents queue.
   */
  runProducer?: QueueProducer;
  createMcpClient?: (
    token: string,
    webBaseUrl: string,
    /** The run the client acts for — stamped on each call for the PHI access trail. */
    runId?: string
  ) => McpClient;
  mintToken?: typeof mintRunToken;
  revokeToken?: typeof revokeRunToken;
  resolveLlm?: typeof resolveAgentLlm;
  /** Called once per terminal run — chaining and the failure event. */
  onFinalized?: (run: FinalizedRun) => Promise<void>;
  /**
   * Whether this process is shutting down. Polled at every checkpoint —
   * before a model call and before a tool call — and true ends the run's
   * execution here, to be resumed elsewhere: see ExecutorStopping.
   */
  stopRequested?: () => boolean;
  /**
   * Whether a bot is offered execute_tools (tool-script.ts): the sandbox
   * worker is configured for this process and runs tool scripts. Left
   * out, asked of the sandbox.
   */
  toolScriptsServed?: () => Promise<boolean>;
  /** Runs a bot's tool script; the sandbox's, or a fake in tests. */
  runToolScript?: typeof sbRunToolScript;
  /** The clock, for tests. */
  now?: () => number;
}

/** The run as the executor holds it for one delivery. */
type RunRow = AgentRunExecutionRecord;

/** One tool call as the timeline shows it. */
interface ToolCallRecord {
  tool: string;
  argsPreview: string;
  resultPreview: string;
  /** The full length of the result text, so a reader can tell what the preview cut. */
  resultChars?: number;
  isError: boolean;
  durationMs: number;
  /** Whether the call read or changed something, as the gateway stamped it. */
  kind?: 'read' | 'act';
  /** A built-in, answered in-process and not billed. */
  free?: boolean;
  /** stage_actions: how many actions it proposed (each billed once). */
  staged?: number;
  /** execute_tools: the steps the program named, as each stands. */
  steps?: { name: string; state: string; calls: number; error?: string }[];
  /** execute_tools: the program is still going; this record is replaced when it ends. */
  running?: boolean;
  /**
   * The tool_use this answers. The turn's sealed `results` hold the full
   * result under the same id, so the run page shows all of it rather than
   * the preview. Absent on a sub-agent's calls, whose results are not kept.
   */
  toolUseId?: string;
}

/** One model call, as the timeline reads it. */
interface ModelCallRecord {
  durationMs: number;
  stopReason: string;
  inputTokens: number;
  outputTokens: number;
}

interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  /** What the tokens were, for the ledger alone; a turn's kept totals carry none. */
  breakdown?: TokenBreakdown;
}

type ToolUseBlock = Extract<LlmContentBlock, { type: 'tool_use' }>;
type ToolResultBlock = Extract<LlmContentBlock, { type: 'tool_result' }>;

/** What a turn is parked on. */
type Pause =
  | { kind: 'actions'; toolUseId: string; batchId: string }
  | {
      kind: 'question';
      toolUseId: string;
      message: string;
      form: FormNode[];
      timeoutHours?: number;
    }
  /** Waiting for the teammate's run `runId` to end; its result is the call's answer. */
  | { kind: 'handoff'; toolUseId: string; runId: string; teammate: string };

/** A turn row's detail, opened. */
interface TurnDetail {
  opening?: string;
  assistant?: LlmContentBlock[];
  results?: ToolResultBlock[];
  /** The tool_use the executor was inside when it last wrote — its outcome is unknown. */
  inFlight?: string;
  pause?: Pause;
  finish?: 'done' | 'nothing_to_do' | 'failed';
  llmSummary?: string;
  result?: string;
  quiet?: boolean;
  toolCalls?: ToolCallRecord[];
  modelCalls?: ModelCallRecord[];
  usage?: UsageTotals;
  /**
   * Made on this turn when the conversation outgrew the model: the turns
   * up to `through` folded into `summary` (run-compaction.ts). Every later
   * call is sent the run's opening, the summary, then the turns after.
   */
  compaction?: { summary: string; through: number };
}

interface TurnRow {
  id: string;
  attempt: number;
  status: string;
  created_at: Date;
  tool_call_count: number;
  detail: TurnDetail;
}

/** The calls of a turn the bot made itself: a helper bot's are recorded without the tool_use they answer. */
function ownCalls(detail: Pick<TurnDetail, 'toolCalls'>): ToolCallRecord[] {
  return (detail.toolCalls ?? []).filter((call) => call.toolUseId !== undefined);
}

class RunAbort extends Error {
  constructor(
    public readonly kind: string,
    message: string
  ) {
    super(message);
  }
}

/** The queue retries this one: nothing about the run is wrong. */
class TransientFailure extends Error {}

/**
 * Thrown at a checkpoint when this process has been told to stop: the run
 * stays `running`, its turn row as last written, and the job goes back to
 * the queue untouched (worker-loop's MessageReleased) for the next
 * executor to continue from the same point.
 */
class ExecutorStopping extends Error {}

/** How often a running tool script looks at whether its run was stopped under it. */
const SCRIPT_STOP_POLL_MS = 10_000;
/** How often a working program's steps are written for the timeline. */
const SCRIPT_STEPS_EVERY_MS = 3_000;
/** Steps of one program the timeline keeps. */
const SCRIPT_STEPS_SHOWN = 100;

/** A cancel click landed while the run was working. */
class RunCanceled extends Error {}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [truncated]` : text;
}

/**
 * The clip a tool result gets on its way to the model. The marker states
 * the loss, so a model knows the list it is reading is partial and can
 * page or filter.
 */
function clipForModel(text: string): string {
  if (text.length <= TOOL_RESULT_CHARS) return text;
  const dropped = text.length - TOOL_RESULT_CHARS;
  return `${text.slice(0, TOOL_RESULT_CHARS)}\n… [truncated: ${dropped} more characters were cut to fit; the result is incomplete — narrow the query or page the results to see the rest]`;
}

/**
 * A sub-agent's report goes to its parent whole; only one past the model
 * result limit is cut, and the cut is stated so the parent can tell.
 */
function clipSubAgentReport(text: string): string {
  if (text.length <= SUB_AGENT_REPORT_CHARS) return text;
  const dropped = text.length - SUB_AGENT_REPORT_CHARS;
  return `${text.slice(0, SUB_AGENT_REPORT_CHARS)}\n… [REPORT TRUNCATED: ${dropped} more characters were cut because the report was unusually long; what follows the cut is lost — give the helper bot a narrower task if you need it]`;
}

function argsOf(input: unknown): Record<string, unknown> {
  return isRecord(input) ? input : {};
}

function emptyUsage(): UsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: null,
    cacheWriteInputTokens: null,
  };
}

function addUsage(totals: UsageTotals, usage: LlmUsage | UsageTotals): void {
  totals.inputTokens += usage.inputTokens;
  totals.outputTokens += usage.outputTokens;
  if (typeof usage.cacheReadInputTokens === 'number') {
    totals.cacheReadInputTokens = (totals.cacheReadInputTokens ?? 0) + usage.cacheReadInputTokens;
  }
  if (typeof usage.cacheWriteInputTokens === 'number') {
    totals.cacheWriteInputTokens =
      (totals.cacheWriteInputTokens ?? 0) + usage.cacheWriteInputTokens;
  }
}

function textOf(result: McpToolResult): string {
  return result.content
    .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n');
}

/**
 * Documents a tool attached for the model to SEE — carried in the MCP
 * result's `_meta.renkeiDocuments`. Sent with the turn they arrive in;
 * not persisted (their extracted text rode the tool result), so a
 * conversation rebuilt after a pause reads the text alone.
 */
const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const ATTACHMENT_MAX_BLOCKS = 3;
const ATTACHMENT_MAX_BASE64_CHARS = 14_000_000;

type AttachmentBlock = Extract<LlmContentBlock, { type: 'document' | 'image' }>;

function attachmentBlocksOfMeta(meta: Record<string, unknown>): AttachmentBlock[] {
  const raw = meta.renkeiDocuments;
  if (!Array.isArray(raw)) return [];
  const blocks: AttachmentBlock[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const { mediaType, dataBase64, title } = entry;
    if (typeof mediaType !== 'string' || typeof dataBase64 !== 'string' || !dataBase64) continue;
    if (mediaType === 'application/pdf') {
      blocks.push({
        type: 'document',
        mediaType,
        dataBase64,
        ...(typeof title === 'string' && title ? { title } : {}),
      });
    } else if (IMAGE_MEDIA_TYPES.has(mediaType)) {
      blocks.push({ type: 'image', mediaType, dataBase64 });
    }
  }
  return blocks;
}

/**
 * Set to `true` to log the VERBATIM provider request body on a model error
 * (encrypted at rest through secure()). Off, the line carries only the
 * content-free summary — field names, sizes, roles, the URL.
 */
const WIRE_DEBUG_ENV = 'AGENT_LLM_DEBUG_WIRE';

function wireDebugOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[WIRE_DEBUG_ENV]?.trim().toLowerCase() === 'true';
}

/** The request fields for a model-error log line (see WIRE_DEBUG_ENV). */
export function requestLogFieldOf(
  cause: unknown,
  env: NodeJS.ProcessEnv = process.env
): Record<string, unknown> {
  const parsed = wireRequestCauseOf(cause);
  if (!parsed) return {};
  return {
    url: parsed.url,
    requestSummary: parsed.summary,
    ...(wireDebugOn(env)
      ? {
          headers: maskCredentialHeaders(parsed.headers, secure),
          request: secure(JSON.stringify(parsed.request)),
        }
      : {}),
  };
}

function resolveTimeArgsOf(input: unknown): ResolveTimeRequest {
  const args = argsOf(input);
  const snap = (value: unknown): 'hour' | 'day' | 'week' | 'month' | undefined =>
    value === 'hour' || value === 'day' || value === 'week' || value === 'month'
      ? value
      : undefined;
  const unit: TimeUnit | undefined = TIME_UNITS.find((known) => known === args.unit);
  const startOf = snap(args.startOf);
  const endOf = snap(args.endOf);
  return {
    timezone: typeof args.timezone === 'string' ? args.timezone : '',
    ...(typeof args.anchor === 'string' ? { anchor: args.anchor } : {}),
    ...(typeof args.amount === 'number' ? { amount: args.amount } : {}),
    ...(unit ? { unit } : {}),
    ...(typeof args.atTime === 'string' ? { atTime: args.atTime } : {}),
    ...(startOf ? { startOf } : {}),
    ...(endOf ? { endOf } : {}),
  };
}

/**
 * Trailing tool-call markup a model sometimes leaves inside a string
 * argument (`</result>\n</invoke>`). Only closing tags at the very end
 * are stripped — markup mid-text is untouched.
 */
const TOOL_RESIDUE = /(?:\s*<\/[a-z_][\w:-]*>)+\s*$/i;

function stripToolResidue(text: string): string {
  return text.replace(TOOL_RESIDUE, '').trim();
}

function finishArgsOf(input: unknown): {
  outcome: 'done' | 'nothing_to_do' | 'failed';
  summary: string;
  result: string | null;
  quiet: boolean;
  /** What the agent calls this task, tidied; kept only when the task has no name yet. */
  title: string | null;
} | null {
  const args = argsOf(input);
  const outcome = args.outcome;
  if (outcome !== 'done' && outcome !== 'nothing_to_do' && outcome !== 'failed') return null;
  const summary = typeof args.summary === 'string' ? stripToolResidue(args.summary) : '';
  if (!summary) return null;
  return {
    outcome,
    summary,
    result:
      typeof args.result === 'string' && args.result.trim()
        ? clip(stripToolResidue(args.result), RUN_RESULT_CHARS)
        : null,
    quiet: outcome === 'nothing_to_do' && args.quiet === true,
    title: typeof args.title === 'string' ? cleanTaskTitle(stripToolResidue(args.title)) : null,
  };
}

/**
 * ask_person's arguments. Only `message` is required — a malformed `form`
 * degrades to a message-only question rather than refusing the call.
 */
function rememberArgsOf(input: unknown): { note: string } | null {
  const args = argsOf(input);
  const note = typeof args.note === 'string' ? stripToolResidue(args.note).trim() : '';
  return note ? { note } : null;
}

/** A card's `result.answers` — the form reply keyed by field name. */
function answersOf(result: unknown): Record<string, unknown> {
  const answers = isRecord(result) ? result.answers : undefined;
  return isRecord(answers) ? answers : {};
}

function commentOf(result: unknown): string | null {
  const comment = isRecord(result) ? result.comment : undefined;
  return typeof comment === 'string' && comment.trim() ? comment.trim() : null;
}

/** A stored detail → the turn's shape (fields that do not read are dropped). */
function turnDetailOf(value: unknown): TurnDetail {
  if (!isRecord(value)) return {};
  // The detail is the engine's own write, read back; the guards below are
  // for the fields whose shape later code branches on.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- engine-written JSON
  const detail = value as TurnDetail;
  return {
    ...detail,
    assistant: Array.isArray(detail.assistant) ? detail.assistant : undefined,
    results: Array.isArray(detail.results) ? detail.results : undefined,
    toolCalls: Array.isArray(detail.toolCalls) ? detail.toolCalls : undefined,
    modelCalls: Array.isArray(detail.modelCalls) ? detail.modelCalls : undefined,
    compaction:
      isRecord(detail.compaction) &&
      typeof detail.compaction.summary === 'string' &&
      typeof detail.compaction.through === 'number'
        ? { summary: detail.compaction.summary, through: detail.compaction.through }
        : undefined,
  };
}

/** The latest fold any turn made, or null when the run was never compacted. */
function latestCompaction(turns: readonly TurnRow[]): { summary: string; through: number } | null {
  let latest: { summary: string; through: number } | null = null;
  for (const turn of turns) {
    const fold = turn.detail.compaction;
    if (fold && (!latest || fold.through > latest.through)) latest = fold;
  }
  return latest;
}

/** Characters of one stored turn as the provider reads it. */
function turnChars(turn: TurnRow): number {
  const blocks = [...(turn.detail.assistant ?? []), ...(turn.detail.results ?? [])];
  return (
    (turn.detail.opening?.length ?? 0) + blocks.reduce((sum, block) => sum + blockChars(block), 0)
  );
}

/**
 * Tokens the next request will carry — the same reading chat's
 * estimateRequestTokens takes. The latest model call's usage is a
 * measurement of everything it read plus what it wrote, so only what came
 * after it (its tool results, any later turn) is estimated. A call made
 * before the newest fold measured a conversation that no longer exists,
 * so then — and before any call at all — the whole request is estimated
 * from its characters.
 */
export function estimateRunRequestTokens(turns: readonly TurnRow[], requestChars: number): number {
  // The turn the newest fold was made on: calls before it predate the fold.
  let foldAt: { through: number; attempt: number } | null = null;
  for (const turn of turns) {
    const fold = turn.detail.compaction;
    if (fold && fold.through > (foldAt?.through ?? 0)) {
      foldAt = { through: fold.through, attempt: turn.attempt };
    }
  }
  const ordered = [...turns].sort((a, b) => a.attempt - b.attempt);
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const turn = ordered[index];
    const call = turn.detail.modelCalls?.at(-1);
    if (!call) continue;
    if (foldAt && turn.attempt < foldAt.attempt) break;
    const since =
      (turn.detail.results ?? []).reduce((sum, block) => sum + blockChars(block), 0) +
      ordered.slice(index + 1).reduce((sum, later) => sum + turnChars(later), 0);
    return call.inputTokens + call.outputTokens + since / ESTIMATE_CHARS_PER_TOKEN;
  }
  return requestChars / ESTIMATE_CHARS_PER_TOKEN;
}

function toolUsesOf(blocks: LlmContentBlock[] | undefined): ToolUseBlock[] {
  return (blocks ?? []).filter((block): block is ToolUseBlock => block.type === 'tool_use');
}

export function createAgentRunHandler(deps: EngineDeps) {
  const store = () => getDataStore();
  const createClient =
    deps.createMcpClient ??
    ((token: string, base: string, runId?: string) =>
      new AgentMcpClient(`${base.replace(/\/+$/, '')}/api/mcp/mcp`, token, {
        ...(runId ? { runId } : {}),
      }));
  const mint = deps.mintToken ?? mintRunToken;
  const revoke = deps.revokeToken ?? revokeRunToken;
  const resolveLlm = deps.resolveLlm ?? resolveAgentLlm;
  const now = deps.now ?? (() => Date.now());

  async function handleRun(message: { payload: Json }): Promise<void> {
    const payload = isRecord(message.payload) ? message.payload : {};
    if (typeof payload.runId !== 'string') {
      // A malformed pointer can never become valid; log and complete.
      logger.error('an agent job arrived naming no run; it was dropped', {
        component: 'worker-agents/engine',
      });
      return;
    }
    const runId = payload.runId;

    const run = await store().agentRuns.findForExecution(runId);
    if (!run) {
      logger.warn('an agent job named run {runId}, which no longer exists; it was dropped', {
        component: 'worker-agents/engine',
        runId,
      });
      return;
    }
    // Idempotent redelivery: a terminal run is simply acknowledged.
    if (['succeeded', 'failed', 'canceled', 'stopped'].includes(run.status)) return;

    try {
      await executeRun(run);
    } catch (error) {
      if (error instanceof TransientFailure) {
        // Said with the owner's subject, so it shows in their own Activity:
        // the queue's own failure line names only the job, and "queued" on
        // the run says nothing of why it has not moved.
        logger.warn(
          'run {runId} of agent "{agent}" of {owner} could not go on and will be tried again: {error}',
          {
            component: 'worker-agents/engine',
            ...(await agentAttrs(run.agentId)),
            runId,
            error: error.message,
          }
        );
        throw error; // → queue backoff
      }
      if (error instanceof ExecutorStopping) {
        logger.info(
          'run {runId} of agent "{agent}" of {owner} was handed back to the queue: this executor is stopping',
          {
            component: 'worker-agents/engine',
            ...(await agentAttrs(run.agentId)),
            runId,
          }
        );
        throw new MessageReleased('the bots worker is stopping');
      }
      logger.error(
        'run {runId} of agent "{agent}" of {owner} crashed in its worker; the job goes back to the queue: {error}',
        {
          component: 'worker-agents/engine',
          ...(await agentAttrs(run.agentId)),
          runId,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      throw error;
    }
  }

  async function executeRun(run: RunRow): Promise<void> {
    const runId = run.id;

    const settingsResult = await getOrgSettings();
    if (!settingsResult.ok) throw new TransientFailure('org settings unavailable');
    const settings = settingsResult.val;

    const definition = parseAgentDefinition(run.definitionSnapshot);
    if (!definition) {
      await finalizeRun(run, 'failed', 'config', 'The saved instructions could not be read.', {});
      return;
    }
    // A run started from a project may use the project tools too
    // (@renkei/agents' project-work.ts).
    const onProject = projectOfRun(run) !== null;
    const runTools = toolsForRun(definition.tools, onProject);

    // Guardrails and the question/auto-accept switches are LIVE-READ: a
    // rule tightened mid-flight bites this run's next model call.
    const agentRow = await store().agents.findRunSettings(run.agentId);
    if (!agentRow) {
      await finalizeRun(run, 'failed', 'config', 'The bot no longer exists.', {});
      return;
    }
    // The agent and its owner, for every line this run writes.
    const agent = await agentAttrsFor({
      agentId: run.agentId,
      agentName: agentRow.name,
      ownerSubject: run.ownerSubject,
    });

    // Nothing runs for someone an administrator deactivated: their bots
    // stay as they are and run again once the person is reactivated.
    if (
      !isOrganizationBot(run.ownerSubject) &&
      (await store().identities.deactivatedAt(run.ownerSubject))
    ) {
      await finalizeRun(
        run,
        'failed',
        'config',
        'The owner of this bot is deactivated, so it did not run.',
        {}
      );
      return;
    }

    // The owner's key must be delegated for anything of theirs to open
    // (docs/delegate-key-design.md). Without it the run is PARKED —
    // 'waiting', error_kind 'needs-sign-in' — and the owner's next sign-in
    // re-queues it. What the organization's bot keeps is under the
    // organization's key, which opens through any admin whose key is
    // held: with none, it is parked the same way until an admin signs in.
    const locked = isOrganizationBot(run.ownerSubject)
      ? await organizationKeyPause(agentRow.name)
      : await ownerKeyPause(runId, run.ownerSubject, agentRow.name);
    if (locked && !run.cancelRequestedAt) {
      await store().agentRuns.updateExecution(runId, {
        status: 'waiting',
        waitingUntil: null,
        errorKind: 'needs-sign-in',
        error: locked.error,
      });
      logger.info('run {runId} of agent "{agent}" of {owner} is parked: {why}', {
        component: 'worker-agents/engine',
        ...agent,
        runId,
        why: locked.why,
      });
      // Told once, when the run first parks — not again each time a sweep
      // re-drives it and it parks the same way. The row is the record in
      // their feed; the push it triggers is what reaches a person who is
      // not in the app, which is exactly who this is for.
      if (run.errorKind !== 'needs-sign-in') {
        await writeNotificationRow(
          { subject: deciderOf(run), agentId: run.agentId, agentName: agentRow.name, runId },
          { kind: 'run_paused', headline: locked.headline, refUrl: runPagePath(run) }
        );
      }
      return;
    }

    // A cancel request — or a disabled agent — wins over resuming.
    // Run-status transitions belong to the ENGINE alone: the route that
    // took the cancel click only set the flag and woke us.
    const cancelReason = run.cancelRequestedAt
      ? 'canceled-by-owner'
      : !agentRow.enabled
        ? 'agent-disabled'
        : null;
    if (cancelReason && (run.status === 'queued' || run.status === 'waiting')) {
      await cancelWaiting(run, cancelReason);
      return;
    }

    const llmResult = await resolveLlm(run.llmModelId);
    if (!llmResult.ok) {
      if (llmResult.err.type === 'DB_ERROR') throw new TransientFailure('model config unavailable');
      await finalizeRun(
        run,
        'failed',
        'config',
        llmResult.err.message ?? 'No model is configured for this organization.',
        {}
      );
      return;
    }
    const llm = llmResult.val;

    const phiRefusal = phiCoveredModelRefusal(
      settings.phiConnectorsRequireCoveredModel,
      runTools,
      llm
    );
    if (phiRefusal) {
      await finalizeRun(run, 'failed', 'config', phiRefusal, {});
      return;
    }

    const limits: RunLimits = {
      minutes: settings.agentRunTimeoutMinutes,
      toolCalls: Math.max(1, settings.agentRunToolCallBudget),
    };
    const tokenTtl = settings.agentRunTimeoutMinutes * 60 + TOKEN_SLACK_SECONDS;

    // The servers and orgs the agent is kept to ride on every token of the
    // run: the gateway refuses a call that names another.
    const connectorInstances =
      agentRow.connectorInstances.length > 0 ? agentRow.connectorInstances : undefined;

    // The PROBE token names every tool the agent selected (plus the
    // notifier's own): it is how the engine learns which of them read and
    // which act, and it carries the notifier's mail/WebEx calls. The model
    // never reaches it.
    const probeToken = await mint({
      subject: run.ownerSubject,
      agentId: run.agentId,
      ttlSeconds: tokenTtl,
      tools: [...new Set([...runTools, ...NOTIFIER_TOOLS])],
      connectorInstances,
      askedBy: personAskedFor(run) ?? otherAsker(run),
    });
    const minted = [probeToken];
    try {
      const probe = createClient(probeToken, deps.webBaseUrl, run.id);
      await probe.initialize();
      const listed = await probe.listTools();
      const toolsByName = new Map(listed.map((tool) => [tool.name, tool]));
      const selected = runTools.flatMap((name) => {
        const info = toolsByName.get(name);
        return info ? [info] : [];
      });
      // Who asked, and what the owner lets their asking lead to (asked-by.ts).
      const asker = await askerOf(run);
      const readTools = selected.filter((tool) => tool.kind === 'read');
      // Unknown reads as act — the capability gate's own conservative call.
      // None at all for a person the owner lets ask but not change anything.
      const actTools = askerMayChange(asker.standing)
        ? selected.filter((tool) => tool.kind !== 'read')
        : [];
      const missing = runTools.filter((name) => !toolsByName.has(name));

      const context = await loadRunContext(run.agentId, run.ownerSubject);
      // Who this run may hand part of its task to (teammates.ts).
      // Nobody, for a person it may only look things up for: a teammate
      // could change what this bot may not.
      const loadedTeam = await loadRunTeam(run, agentRow.teammates);
      const team = askerMayChange(asker.standing) ? loadedTeam : { ...loadedTeam, teammates: [] };
      // The MODEL's token: read tools only. However the conversation goes,
      // nothing the agent calls can change a system — the gateway does not
      // register an act tool for this token at all.
      const agentToken = await mint({
        subject: run.ownerSubject,
        agentId: run.agentId,
        ttlSeconds: tokenTtl,
        tools: [
          ...readTools.map((tool) => tool.name),
          ...(context.knowledgeText ? [KNOWLEDGE_TOOL] : []),
        ],
        connectorInstances,
        askedBy: personAskedFor(run) ?? otherAsker(run),
      });
      minted.push(agentToken);
      const mcp = createClient(agentToken, deps.webBaseUrl, run.id);
      await mcp.initialize();
      const agentTools = await mcp.listTools();
      const callable = new Map(
        agentTools.filter((tool) => tool.kind === 'read').map((tool) => [tool.name, tool])
      );

      const zones = await zonesOf(run);
      const vars = await baseVariables(run, zones.timeZone);
      const notifier = await notifierFor({
        subject: deciderOf(run),
        agentId: run.agentId,
        agentName: agentRow.name,
        runId: run.id,
        mcp: probe,
        toolsByName,
        ownerEmail: vars['user.email'],
      });

      // Becoming 'running': a fresh run, a wake from a pause, a resume.
      const firstStart = run.status === 'queued' && run.startedAt === null;
      if (run.status === 'queued' || run.status === 'waiting') {
        await store().agentRuns.updateExecution(runId, {
          status: 'running',
          startedAt: run.startedAt ?? new Date(now()),
          // waiting_until stays: a pause that is still pending re-parks
          // with the deadline it already had.
          llmModelId: llm.modelConfigId,
          ...(run.errorKind === 'needs-sign-in' ? { errorKind: null, error: null } : {}),
        });
      }
      if (firstStart && run.resumedAt === null) void notifier.runStarted();

      // Every bot may ask its owner a question; a row from when that was
      // a choice may still say otherwise, and is not read.
      const canAsk = true;
      // An organization's bot keeps nothing of its own accord.
      const canRemember = keepsItsOwnNotes(run.ownerSubject);
      // A program over the bot's read tools: only with something to read,
      // and where the sandbox runs them. A sandbox that cannot be asked
      // is one that does not.
      const scripts =
        callable.size > 0 &&
        (await (
          deps.toolScriptsServed ??
          (async () => sandboxConfig() !== null && (await sandboxToolScriptsServed()))
        )().catch(() => false));
      const offered: LlmToolDef[] = [
        FINISH_RUN_DEF,
        ...(actTools.length > 0
          ? [
              buildStageActionsDef(
                actTools.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  inputSchema: tool.inputSchema,
                }))
              ),
            ]
          : []),
        ...(canRemember ? [REMEMBER_DEF] : []),
        RESOLVE_TIME_DEF,
        ...(canAsk ? [ASK_PERSON_DEF] : []),
        // Only worth offering when there is something to read.
        ...(callable.size > 0 ? [SPAWN_AGENT_DEF] : []),
        ...(scripts ? [BOT_EXECUTE_TOOLS_DEF] : []),
        ...(team.teammates.length > 0 ? [HAND_TO_TEAMMATE_DEF] : []),
        ...[...callable.values()].map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      ];
      const stageable = new Set(actTools.map((tool) => tool.name));

      const loop = new RunLoop({
        run,
        definition,
        agentName: agentRow.name,
        agent,
        guardrails: [agentRow.guardrails ?? '', asker.rule ?? '']
          .filter((text) => text.trim().length > 0)
          .join('\n\n'),
        canAsk,
        canRemember,
        scripts,
        // The actions this agent runs without asking its owner, read live:
        // a batch holding anything else waits, as does one with a tool the
        // organization locks (act-approval.ts).
        allowedActions: allowedActionsForRun(agentRow.allowedActions, onProject),
        lockedTools: new Set(settings.lockedHighRiskTools),
        externallyTriggered: outsideFor(asker.standing) ?? (await runIsExternallyTriggered(run)),
        ownerDecides: ownerDecidesFor(asker.standing),
        actPolicy: settings.agentActStepsRequireApproval,
        approvalWaitCapHours: settings.agentApprovalMaxWaitDays * 24,
        limits,
        llm,
        mcp,
        probe,
        toolsByName,
        callable,
        stageable,
        offered,
        missing,
        context,
        team,
        notifier,
        vars,
        zones,
      });
      await loop.execute();
    } finally {
      for (const token of minted) await revoke(token);
    }
  }

  interface LoopInput {
    run: RunRow;
    definition: AgentDefinition;
    agentName: string;
    /** The agent and its owner as log attributes (docs/logging.md). */
    agent: AgentFields;
    guardrails: string;
    canAsk: boolean;
    canRemember: boolean;
    /** The agent's allowed actions: they run without asking its owner. */
    allowedActions: ReadonlySet<string>;
    /** The organization's locked high-risk tools: a batch holding one always waits. */
    lockedTools: ReadonlySet<string>;
    externallyTriggered: boolean;
    /** Every change waits for the owner: the asker is shared with on "ask me first". */
    ownerDecides: boolean;
    actPolicy: 'externally_triggered' | 'all' | 'off';
    approvalWaitCapHours: number;
    limits: RunLimits;
    llm: ResolvedLlm;
    /** The model's client — read tools only. */
    mcp: McpClient;
    /** The probe/notifier client — never driven by the model. */
    probe: McpClient;
    toolsByName: Map<string, McpToolInfo>;
    callable: Map<string, McpToolInfo>;
    stageable: Set<string>;
    /** execute_tools is offered (tool-script.ts). */
    scripts: boolean;
    offered: LlmToolDef[];
    /** Selected tools the owner no longer has — told to the agent once. */
    missing: string[];
    context: {
      memoryText: string;
      knowledgeText: string;
      ownerText: string;
      ownerTeamsText: string;
    };
    /** The bots this run may hand work to, and the chat its task came from. */
    team: RunTeam;
    notifier: Notifier;
    vars: Record<string, string>;
    zones: RunZones;
  }

  /** The clock a run goes by, and where the person's browser last was. */
  interface RunZones {
    timeZone: string;
    seenTimeZone: string | null;
  }

  /**
   * One execution of a run, from wherever it stands to the next point it
   * finishes, pauses, or is handed back. A class only so the turn helpers
   * share the run's state without a dozen parameters each.
   */
  class RunLoop {
    private readonly input: LoopInput;
    private readonly segmentStartedAt = now();
    /** Active time spent before this execution, in ms. */
    private readonly priorActiveMs: number;

    constructor(input: LoopInput) {
      this.input = input;
      this.priorActiveMs = Number(input.run.activeMs ?? 0);
    }

    private get runRow(): RunRow {
      return this.input.run;
    }

    private activeMs(): number {
      return this.priorActiveMs + (now() - this.segmentStartedAt);
    }

    private minutesLeft(): number {
      return (this.input.limits.minutes * 60_000 - this.activeMs()) / 60_000;
    }

    /** The checkpoints before anything that spends time or acts. */
    private async checkpoint(): Promise<void> {
      if (this.minutesLeft() <= 0) {
        throw new RunAbort(
          'timeout',
          `The run used its ${this.input.limits.minutes} minutes of active time.`
        );
      }
      if (await isCanceled(this.runRow.id)) throw new RunCanceled();
      if (deps.stopRequested?.()) throw new ExecutorStopping();
    }

    /** Persist the active-time clock — on every turn, and before control leaves. */
    private async saveClock(): Promise<void> {
      await store().agentRuns.updateExecution(this.runRow.id, {
        activeMs: Math.round(this.activeMs()),
      });
    }

    async execute(): Promise<void> {
      try {
        await this.drive();
      } catch (error) {
        if (error instanceof RunAbort) {
          await this.saveClock();
          await this.closeOpenTurn('failed');
          await finalizeRun(this.runRow, 'failed', error.kind, error.message, {});
          return;
        }
        if (error instanceof RunCanceled) {
          await this.saveClock();
          await this.closeOpenTurn('canceled');
          await finalizeRun(this.runRow, 'canceled', null, null, {}, true);
          return;
        }
        if (error instanceof ExecutorStopping || error instanceof TransientFailure) {
          await this.saveClock();
        }
        throw error;
      }
    }

    private async closeOpenTurn(status: 'failed' | 'canceled'): Promise<void> {
      await store().agentRuns.closeOpenTurns(this.runRow.id, status);
    }

    private async drive(): Promise<void> {
      // Loaded once: this executor is the run's only writer (the unique
      // turn index is the tripwire), so the rows in hand stay the truth.
      const turns = await this.loadTurns();
      let idleTurns = 0;
      let turnsOverBudget = 0;
      for (;;) {
        const last = turns[turns.length - 1];

        // Where the conversation stands decides what happens next. A turn
        // from before an owner's resume is history: the run goes on past it.
        const resumedPast =
          last !== undefined &&
          this.runRow.resumedAt !== null &&
          new Date(this.runRow.resumedAt).getTime() > last.created_at.getTime();
        if (last && !resumedPast && last.status === 'succeeded' && last.detail.finish) {
          // Finished, but the run row did not say so (a crash between the
          // two writes): finalize from what the row recorded.
          await this.finalizeFrom(last.detail);
          return;
        }
        if (last && last.status === 'waiting') {
          if ((await this.resolvePause(last)) === 'waiting') return;
          continue; // the turn is running again — continue its tool calls
        }
        if (last && last.status === 'running' && last.detail.assistant) {
          const outcome = await this.continueTurn(last, turns);
          if (outcome === 'paused' || outcome === 'finished') return;
          continue;
        }

        await this.checkpoint();
        // Out of tool calls: one last model turn, forced to finish_run, so
        // the run ends with the agent's own account of where it got to.
        const exhausted = this.budgetLeft(turns).toolCalls <= 0;
        if (exhausted) {
          turnsOverBudget += 1;
          if (turnsOverBudget > 1) {
            throw new RunAbort(
              'budget',
              `The run used its ${this.input.limits.toolCalls} tool calls without finishing.`
            );
          }
        }

        // A model call: into the open row a crash left without one, or a new row.
        let row: TurnRow;
        if (last && last.status === 'running' && !last.detail.assistant) {
          row = last;
        } else {
          row = await this.openTurn(turns);
          turns.push(row);
        }
        const answered = await this.callModel(row, turns, exhausted);
        if (answered === 'idle') {
          idleTurns += 1;
          if (idleTurns >= MAX_IDLE_TURNS) {
            throw new RunAbort('llm_error', 'The model stopped calling tools without finishing.');
          }
        } else {
          idleTurns = 0;
        }
      }
    }

    /** Every turn row of this run, opened, oldest first. */
    private async loadTurns(): Promise<TurnRow[]> {
      const rows = await store().agentRuns.listTurns(this.runRow.id, TURN_STEP_ID);
      const opened = await openDetails(this.runRow, rows);
      return opened.map((row) => ({
        id: row.id,
        attempt: row.attempt,
        status: row.status,
        created_at: row.createdAt,
        tool_call_count: row.toolCallCount,
        detail: turnDetailOf(row.detail),
      }));
    }

    /** Tool calls billed since the run started — or since its last resume. */
    private toolCallsSpent(turns: TurnRow[]): number {
      const since = this.runRow.resumedAt ? new Date(this.runRow.resumedAt).getTime() : 0;
      return turns
        .filter((turn) => turn.created_at.getTime() >= since)
        .reduce((sum, turn) => sum + turn.tool_call_count, 0);
    }

    private budgetLeft(turns: TurnRow[], pending = 0): { toolCalls: number; minutes: number } {
      return {
        toolCalls: this.input.limits.toolCalls - this.toolCallsSpent(turns) - pending,
        minutes: this.minutesLeft(),
      };
    }

    /**
     * A new turn row. The first carries the run's opening message; the
     * first after a resume carries the resume note.
     */
    private async openTurn(turns: TurnRow[]): Promise<TurnRow> {
      const attempt = (turns[turns.length - 1]?.attempt ?? 0) + 1;
      const resumedAt = this.runRow.resumedAt ? new Date(this.runRow.resumedAt).getTime() : null;
      const resumedSinceLastTurn =
        resumedAt !== null &&
        turns.length > 0 &&
        turns.every((turn) => turn.created_at.getTime() < resumedAt);
      const previous = turns[turns.length - 1];
      const detail: TurnDetail = {};
      if (turns.length === 0) {
        detail.opening = this.openingText();
      } else if (resumedSinceLastTurn) {
        detail.opening = resumeMessage({
          failure: this.runRow.resumeFailure,
          guidance: this.runRow.resumeGuidance,
        });
      } else if (previous?.detail.assistant && toolUsesOf(previous.detail.assistant).length === 0) {
        // The last reply called no tool: the conversation needs a user
        // turn, and the agent needs telling what moves it on.
        detail.opening = IDLE_NUDGE;
      }
      const id = randomUUID();
      try {
        await store().agentRuns.openTurn({
          id,
          runId: this.runRow.id,
          stepId: TURN_STEP_ID,
          attempt,
          detail: await sealedDetailJson(this.runRow, { ...detail }),
        });
      } catch (error) {
        // The unique (run, step, iteration, attempt) tripwire: another
        // executor holds this run. Back off; the queue redelivers.
        throw new TransientFailure(
          `turn ${attempt} already exists: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      return {
        id,
        attempt,
        status: 'running',
        created_at: new Date(now()),
        tool_call_count: 0,
        detail,
      };
    }

    private openingText(): string {
      const { vars, missing } = this.input;
      const facts = this.facts();
      const triggerValues = Object.fromEntries(
        Object.entries(vars).filter(([name]) => name.startsWith('trigger.'))
      );
      const opening = buildRunOpening({
        facts,
        triggerValues,
        startedBy: startedByText(this.runRow.triggerKind, 'trigger.handedBy' in triggerValues),
      }).content[0].text;
      return missing.length > 0
        ? `${opening}\n\nNot available to you this run (the owner no longer has them): ${missing.join(', ')}.`
        : opening;
    }

    /** The conversation so far, as the model is sent it. */
    private messagesOf(turns: TurnRow[]): LlmMessage[] {
      const messages: LlmMessage[] = [];
      let pending: LlmContentBlock[] = [];
      // After a fold: the run's opening, the summary, then the turns after it.
      const fold = latestCompaction(turns);
      const opening = turns[0]?.detail.opening;
      const visible = fold ? turns.filter((turn) => turn.attempt > fold.through) : turns;
      if (fold) {
        if (opening) pending.push({ type: 'text', text: opening });
        pending.push({ type: 'text', text: summaryOpening(fold.summary, fold.through) });
      }
      visible.forEach((turn, index) => {
        const isLast = index === visible.length - 1;
        if (turn.detail.opening) pending.push({ type: 'text', text: turn.detail.opening });
        if (!turn.detail.assistant) return;
        if (pending.length > 0) messages.push({ role: 'user', content: pending });
        messages.push({ role: 'assistant', content: turn.detail.assistant });
        const results = [...(turn.detail.results ?? [])];
        // A turn that ended before answering every call (a timeout, a
        // failure the owner resumed) still owes each one a result.
        if (!isLast || turn.status !== 'running') {
          const answered = new Set(results.map((result) => result.toolUseId));
          for (const use of toolUsesOf(turn.detail.assistant)) {
            if (!answered.has(use.id)) {
              results.push({
                type: 'tool_result',
                toolUseId: use.id,
                content: 'Not run: the run stopped before this call.',
                isError: true,
              });
            }
          }
        }
        pending = results;
      });
      if (pending.length > 0) messages.push({ role: 'user', content: pending });
      return messages;
    }

    private systemPrompt(): string {
      return joinSections(this.systemSections());
    }

    /** The system prompt in its parts, for the usage breakdown. */
    private systemSections(): PromptSection[] {
      return runSystemSections(
        this.input.limits,
        {
          canAsk: this.input.canAsk,
          canRemember: this.input.canRemember,
          canScript: this.input.scripts,
        },
        {
          agentName: this.input.agentName,
          instructions: this.input.definition.instructions,
          guardrailsText: this.input.guardrails,
          teammatesText: teammatesText(this.input.team.teammates),
          knowledgeText: this.input.context.knowledgeText,
          memoryText: this.input.context.memoryText,
          ownerText: this.input.context.ownerText,
          ownerTeamsText: this.input.context.ownerTeamsText,
        }
      );
    }

    /** Characters of conversation one request may carry, from the model's window. */
    private transcriptBudget(): number {
      const { llm } = this.input;
      return transcriptBudgetChars({
        contextWindowTokens: contextWindowOfLlm(llm),
        maxOutputTokens: llm.maxOutputTokens,
        fixedChars: this.systemPrompt().length + JSON.stringify(this.input.offered).length,
      });
    }

    /**
     * Fold the turns before the recent few into a summary the run's own
     * model writes (run-compaction.ts), kept on `row`. Answers the fold's
     * token usage, or null when there was nothing old enough to fold or
     * the folding call failed — the request is then cut to fit instead,
     * which loses more but never stops the run.
     */
    private async compact(row: TurnRow, turns: TurnRow[]): Promise<UsageTotals | null> {
      const { llm } = this.input;
      const prior = latestCompaction(turns);
      const done = turns.filter(
        (turn) =>
          turn.id !== row.id && turn.detail.assistant && turn.attempt > (prior?.through ?? 0)
      );
      const foldable = done.slice(0, Math.max(0, done.length - RUN_KEEP_RECENT_TURNS));
      if (foldable.length === 0) return null;
      const usage = emptyUsage();
      const startedAt = now();
      let summary = prior?.summary ?? null;
      for (const batch of foldBatches(
        foldable.map((turn) => ({
          attempt: turn.attempt,
          ...(turn.detail.opening ? { opening: turn.detail.opening } : {}),
          ...(turn.detail.assistant ? { assistant: turn.detail.assistant } : {}),
          ...(turn.detail.results ? { results: turn.detail.results } : {}),
        }))
      )) {
        const folded = await llm.provider.complete({
          system: RUN_COMPACTION_SYSTEM,
          messages: [
            { role: 'user', content: [{ type: 'text', text: foldRequestText(summary, batch) }] },
          ],
          tools: [],
          maxTokens: Math.min(llm.maxOutputTokens, 8_000),
        });
        if (!folded.ok) {
          const kind = folded.err.type;
          if (kind === 'rate_limit' || kind === 'overloaded' || kind === 'network') {
            throw new TransientFailure(`compaction model ${kind}`);
          }
          logger.warn(
            'run {runId} of agent "{agent}" of {owner}: the model could not fold earlier turns into a summary ({kind}); the conversation is cut to fit instead',
            {
              component: 'worker-agents/engine',
              ...this.input.agent,
              runId: this.runRow.id,
              kind,
            }
          );
          return null;
        }
        addUsage(usage, folded.val.usage);
        const text = folded.val.content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('\n')
          .trim();
        if (text) summary = clip(text, RUN_SUMMARY_MAX_CHARS);
      }
      await recordUsage(this.runRow, usage, llm, now() - startedAt, 'compaction');
      if (!summary) return usage;
      const through = foldable[foldable.length - 1].attempt;
      row.detail.compaction = { summary, through };
      await this.writeTurn(row, 'running');
      logger.info(
        'run {runId} of agent "{agent}" of {owner}: turns {from}–{through} were folded into a summary to make room',
        {
          component: 'worker-agents/engine',
          ...this.input.agent,
          runId: this.runRow.id,
          from: foldable[0].attempt,
          through,
        }
      );
      return usage;
    }

    /** One model call into `row`. 'idle' when the reply called no tool. */
    private async callModel(
      row: TurnRow,
      turns: TurnRow[],
      finishOnly: boolean
    ): Promise<'ok' | 'idle'> {
      const { llm } = this.input;
      const budget = this.transcriptBudget();
      let foldUsage: UsageTotals | null = null;
      let conversation = this.messagesOf(turns);
      // Fold when the next request would fill most of the window — the
      // rule chat uses (overCompactionThreshold), on the run's measured
      // usage where there is one.
      const fixedChars = this.systemPrompt().length + JSON.stringify(this.input.offered).length;
      if (
        overCompactionThreshold(
          estimateRunRequestTokens(turns, messagesChars(conversation) + fixedChars),
          { contextWindow: contextWindowOfLlm(llm), maxOutputTokens: llm.maxOutputTokens }
        ) ||
        messagesChars(conversation) > budget
      ) {
        foldUsage = await this.compact(row, turns);
        if (foldUsage) conversation = this.messagesOf(turns);
      }
      // Documents ride only on the turn they arrived in: this call sees
      // them, a conversation rebuilt later reads their text alone.
      const attachments = this.pendingAttachments;
      this.pendingAttachments = [];
      // Whatever is left over budget — a single turn too big on its own —
      // is cut to fit (fitMessages); the stored turns keep everything.
      const fitted = (history: LlmMessage[], chars: number): LlmMessage[] => {
        const messages = fitMessages(history, chars).messages;
        const tail = messages[messages.length - 1];
        if (attachments.length > 0 && tail?.role === 'user') {
          messages[messages.length - 1] = {
            ...tail,
            content: [...tail.content, ...attachments],
          };
        }
        return messages;
      };
      const startedAt = now();
      const sections = this.systemSections();
      // The conversation as it last went out, for the usage breakdown of the reply.
      let lastSent: LlmMessage[] = [];
      const request = (sent: LlmMessage[]) => {
        lastSent = sent;
        return llm.provider.complete({
          system: joinSections(sections),
          messages: sent,
          // The tool list never changes within a run: it heads the cached
          // prefix. Exhaustion is expressed through tool_choice alone.
          tools: this.input.offered,
          toolChoice: finishOnly ? { name: FINISH_RUN_TOOL } : 'any',
          promptCache: true,
          maxTokens: llm.maxOutputTokens,
          ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
        });
      };
      let completion = await request(fitted(conversation, budget));
      if (!completion.ok && completion.err.type === 'context_length') {
        // The estimate ran short for this model (the provider's own
        // context_length, chat's overflow recovery): fold what has not been
        // folded yet, then once more at half the budget.
        logger.warn(
          'run {runId} of agent "{agent}" of {owner}: the model refused the request as too long; it is retried at half the budget',
          {
            component: 'worker-agents/engine',
            ...this.input.agent,
            runId: this.runRow.id,
          }
        );
        if (!foldUsage) {
          foldUsage = await this.compact(row, turns);
          if (foldUsage) conversation = this.messagesOf(turns);
        }
        completion = await request(fitted(conversation, Math.floor(budget / 2)));
      }
      if (!completion.ok) {
        const kind = completion.err.type;
        const transient = kind === 'rate_limit' || kind === 'overloaded' || kind === 'network';
        logger.error(
          'run {runId} of agent "{agent}" of {owner}: the model answered with a {kind} error ({message}); {next}',
          {
            component: 'worker-agents/engine',
            ...this.input.agent,
            runId: this.runRow.id,
            kind,
            message: completion.err.message ?? 'no detail',
            next:
              kind === 'auth'
                ? 'the run fails because the API key was rejected'
                : transient
                  ? 'the run will be tried again'
                  : 'the run fails',
            ...requestLogFieldOf(completion.err.cause),
          }
        );
        if (kind === 'auth') throw new RunAbort('llm_auth', 'The model rejected the API key.');
        if (kind === 'rate_limit' || kind === 'overloaded' || kind === 'network') {
          // The row stays open without a reply; the redelivery calls again.
          throw new TransientFailure(`model ${kind}`);
        }
        throw new RunAbort('llm_error', completion.err.message ?? `The model failed (${kind}).`);
      }
      // What goes on the ledger for this call, with what its tokens were.
      const spent = emptyUsage();
      addUsage(spent, completion.val.usage);
      spent.breakdown = breakdownOf(
        { system: joinSections(sections), messages: lastSent, tools: this.input.offered },
        completion.val,
        { sections }
      );
      // The turn's own totals. The fold's calls went on the ledger as they
      // happened, so only these take them in as well.
      const usage = emptyUsage();
      addUsage(usage, completion.val.usage);
      if (foldUsage) addUsage(usage, foldUsage);
      const modelCall: ModelCallRecord = {
        durationMs: now() - startedAt,
        stopReason: completion.val.stopReason,
        inputTokens: completion.val.usage.inputTokens,
        outputTokens: completion.val.usage.outputTokens,
      };
      const content = completion.val.content;
      const text = content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('\n')
        .trim();
      const idle = toolUsesOf(content).length === 0;
      row.detail = {
        ...row.detail,
        // An empty reply still has to be a message the provider accepts back.
        assistant: content.length > 0 ? content : [{ type: 'text', text: '(no reply)' }],
        ...(text ? { llmSummary: clip(text, PREVIEW_CHARS) } : {}),
        modelCalls: [modelCall],
        usage,
        toolCalls: [],
        results: [],
      };
      await recordUsage(this.runRow, spent, llm, modelCall.durationMs);
      await this.writeTurn(row, idle ? 'succeeded' : 'running');
      await this.saveClock();
      return idle ? 'idle' : 'ok';
    }

    /**
     * Work through the turn's tool calls in order, skipping those already
     * answered. Each real call is recorded before it is made (inFlight) and
     * its result written as soon as it lands, so a crash re-enters with no
     * call made twice.
     */
    private async continueTurn(
      row: TurnRow,
      turns: TurnRow[]
    ): Promise<'next' | 'paused' | 'finished'> {
      const uses = toolUsesOf(row.detail.assistant);
      const results = row.detail.results ?? [];
      const toolCalls = row.detail.toolCalls ?? [];
      const answered = new Set(results.map((result) => result.toolUseId));
      const attachments: AttachmentBlock[] = [];
      let finishing: ReturnType<typeof finishArgsOf> = null;
      const spawns: ToolUseBlock[] = [];

      // A program that was in flight only read, and kept what its steps
      // had finished (tool-script.ts): it is run again, from them, under
      // the call of the budget it already spent.
      const scriptInFlight =
        this.input.scripts &&
        uses.some((use) => use.id === row.detail.inFlight && use.name === EXECUTE_TOOLS_TOOL)
          ? row.detail.inFlight
          : undefined;
      // Any other call that was in flight when the last executor died: its
      // outcome is unknown, and making it again might act twice.
      if (row.detail.inFlight && !scriptInFlight && !answered.has(row.detail.inFlight)) {
        results.push({
          type: 'tool_result',
          toolUseId: row.detail.inFlight,
          content:
            'This call was interrupted and its outcome is unknown. Check whether it took effect before repeating it.',
          isError: true,
        });
        answered.add(row.detail.inFlight);
        row.detail.inFlight = undefined;
      }

      const reply = async (result: ToolResultBlock, record?: ToolCallRecord) => {
        results.push(result);
        answered.add(result.toolUseId);
        if (record) toolCalls.push({ ...record, toolUseId: result.toolUseId });
        row.detail.results = results;
        row.detail.toolCalls = toolCalls;
        row.detail.inFlight = undefined;
        await this.writeTurn(row, 'running');
      };

      for (const use of uses) {
        if (answered.has(use.id)) continue;

        if (use.name === FINISH_RUN_TOOL) {
          const finish = finishArgsOf(use.input);
          if (!finish) {
            await reply({
              type: 'tool_result',
              toolUseId: use.id,
              content: 'finish_run needs {outcome: "done" | "nothing_to_do" | "failed", summary}.',
              isError: true,
            });
            continue;
          }
          // Answered last: any other calls in the same reply still run.
          finishing = finish;
          continue;
        }

        if (use.name === RESOLVE_TIME_TOOL) {
          const resolved = resolveTime(resolveTimeArgsOf(use.input));
          await reply(
            {
              type: 'tool_result',
              toolUseId: use.id,
              content: resolved.ok
                ? JSON.stringify(resolved.value)
                : `${resolved.error} Call ${RESOLVE_TIME_TOOL} again with that corrected — it is free.`,
              isError: !resolved.ok,
            },
            {
              free: true,
              tool: RESOLVE_TIME_TOOL,
              argsPreview: clip(JSON.stringify(use.input ?? {}), PREVIEW_CHARS),
              resultPreview: clip(
                resolved.ok ? `${resolved.value.iso} (${resolved.value.local})` : resolved.error,
                PREVIEW_CHARS
              ),
              isError: !resolved.ok,
              durationMs: 0,
            }
          );
          continue;
        }

        if (use.name === REMEMBER_TOOL) {
          const resultText = await this.remember(use.input);
          await reply(
            {
              type: 'tool_result',
              toolUseId: use.id,
              content: resultText.text,
              isError: resultText.isError,
            },
            {
              free: true,
              tool: REMEMBER_TOOL,
              argsPreview: clip(JSON.stringify(use.input ?? {}), PREVIEW_CHARS),
              resultPreview: clip(resultText.text, PREVIEW_CHARS),
              isError: resultText.isError,
              durationMs: 0,
            }
          );
          continue;
        }

        if (use.name === ASK_PERSON_TOOL && this.input.canAsk) {
          const asked = askedQuestionsOf(use.input);
          if (!asked.ok) {
            await reply({
              type: 'tool_result',
              toolUseId: use.id,
              content: asked.error,
              isError: true,
            });
            continue;
          }
          await this.pauseForQuestion(row, use.id, {
            message: asked.message,
            form: asked.form,
            ...(asked.timeoutHours !== undefined ? { timeoutHours: asked.timeoutHours } : {}),
          });
          return 'paused';
        }

        if (use.name === STAGE_ACTIONS_TOOL && this.input.stageable.size > 0) {
          const parsed = parseStagedActions(use.input, this.input.stageable);
          if ('error' in parsed) {
            await reply({
              type: 'tool_result',
              toolUseId: use.id,
              content: parsed.error,
              isError: true,
            });
            continue;
          }
          const left = this.budgetLeft(turns);
          if (parsed.actions.length > left.toolCalls) {
            await reply({
              type: 'tool_result',
              toolUseId: use.id,
              content: `This batch has ${parsed.actions.length} actions but only ${Math.max(0, left.toolCalls)} tool calls are left in your budget — stage only what matters most, or finish.`,
              isError: true,
            });
            continue;
          }
          await this.checkpoint();
          await this.stage(row, use, parsed.summary, parsed.actions);
          return 'paused';
        }

        if (use.name === HAND_TO_TEAMMATE_TOOL && this.input.team.teammates.length > 0) {
          const handOff = handOffArgsOf(use.input);
          const made = turns.reduce(
            (sum, turn) =>
              sum +
              (turn.detail.toolCalls ?? []).filter(
                (call) => call.tool === HAND_TO_TEAMMATE_TOOL && !call.isError
              ).length,
            0
          );
          const outcome = !handOff
            ? {
                ok: false,
                text: 'hand_to_teammate needs {teammate, task}: a teammate’s id and a non-empty task.',
              }
            : made >= MAX_HANDOFFS_PER_RUN
              ? {
                  ok: false,
                  text: `At most ${MAX_HANDOFFS_PER_RUN} hand-offs per run, and they are used up — do the rest yourself or finish.`,
                }
              : await handToTeammate({
                  producer: deps.runProducer ?? deps.actionsProducer,
                  run: this.runRow,
                  agentName: this.input.agentName,
                  team: this.input.team,
                  teammateId: handOff.teammate,
                  task: handOff.task,
                  replyTo: handOff.replyTo,
                  toolUseId: use.id,
                });
          if ('runId' in outcome && handOff?.replyTo === 'me') {
            // The answer is this call's result: park until the teammate ends.
            await this.pauseForTeammate(row, use, outcome);
            return 'paused';
          }
          await reply(
            { type: 'tool_result', toolUseId: use.id, content: outcome.text, isError: !outcome.ok },
            {
              free: true,
              tool: HAND_TO_TEAMMATE_TOOL,
              argsPreview: clip(JSON.stringify(use.input ?? {}), PREVIEW_CHARS),
              resultPreview: clip(outcome.text, PREVIEW_CHARS),
              isError: !outcome.ok,
              durationMs: 0,
            }
          );
          continue;
        }

        if (use.name === SPAWN_AGENT_TOOL && this.input.callable.size > 0) {
          // Run together once the turn's other calls are answered.
          spawns.push(use);
          continue;
        }

        if (use.name === EXECUTE_TOOLS_TOOL && this.input.scripts) {
          if (this.budgetLeft(turns).toolCalls <= 0) {
            await reply({
              type: 'tool_result',
              toolUseId: use.id,
              content:
                'Tool budget spent — this call was not made. Call finish_run now with what you have.',
              isError: true,
            });
            continue;
          }
          await this.checkpoint();
          // One call of the budget, however many reads the program makes.
          if (scriptInFlight !== use.id) {
            row.detail.inFlight = use.id;
            row.tool_call_count += 1;
            await this.writeTurn(row, 'running');
          }
          // While it works the timeline shows its steps: a record of the
          // call that the finished one replaces.
          const shown = toolCalls.filter(
            (call) => !(call.running === true && call.toolUseId === use.id)
          );
          toolCalls.length = 0;
          toolCalls.push(...shown);
          let toldAt = 0;
          const tellSteps = (steps: ToolCallRecord['steps']): void => {
            if (now() - toldAt < SCRIPT_STEPS_EVERY_MS) return;
            toldAt = now();
            row.detail.toolCalls = [
              ...toolCalls,
              {
                tool: use.name,
                argsPreview: scriptSummaryOf(argsOf(use.input)),
                resultPreview: '',
                isError: false,
                durationMs: 0,
                toolUseId: use.id,
                running: true,
                steps,
              },
            ];
            void this.writeTurn(row, 'running').catch(() => undefined);
          };
          const outcome = await this.runScript(use, tellSteps);
          await reply(outcome.result, outcome.record);
          continue;
        }

        const info = this.input.callable.get(use.name);
        if (!info) {
          const content = this.input.stageable.has(use.name)
            ? `"${use.name}" changes something, so you cannot call it directly — propose it with ${STAGE_ACTIONS_TOOL}.`
            : `The tool "${use.name}" is not available to this bot.`;
          await reply({ type: 'tool_result', toolUseId: use.id, content, isError: true });
          continue;
        }

        if (this.budgetLeft(turns).toolCalls <= 0) {
          await reply({
            type: 'tool_result',
            toolUseId: use.id,
            content:
              'Tool budget spent — this call was not made. Call finish_run now with what you have.',
            isError: true,
          });
          continue;
        }

        await this.checkpoint();
        row.detail.inFlight = use.id;
        row.tool_call_count += 1;
        await this.writeTurn(row, 'running');
        const outcome = await this.callTool(use);
        for (const block of outcome.attachments) {
          if (attachments.length < ATTACHMENT_MAX_BLOCKS) attachments.push(block);
        }
        await reply(outcome.result, outcome.record);
      }

      if (spawns.length > 0) await this.runSpawns(row, turns, toolCalls, spawns, reply);

      if (finishing) {
        // The agent's own name for the task, when nothing named it at the
        // start (a task started by hand or on a schedule). Before the turn
        // closes, so a finished task is never left without the name it gave.
        if (finishing.title && !this.runRow.title) {
          await store().agentRuns.nameIfUnnamed(this.runRow.id, finishing.title);
        }
        const finishUse = uses.find((use) => use.name === FINISH_RUN_TOOL && !answered.has(use.id));
        row.detail = {
          ...row.detail,
          finish: finishing.outcome,
          llmSummary: clip(finishing.summary, PREVIEW_CHARS),
          ...(finishing.result ? { result: finishing.result } : {}),
          quiet: finishing.quiet,
          results: [
            ...results,
            ...(finishUse
              ? [{ type: 'tool_result' as const, toolUseId: finishUse.id, content: 'Finished.' }]
              : []),
          ],
          toolCalls: [
            ...toolCalls,
            {
              free: true,
              tool: FINISH_RUN_TOOL,
              argsPreview: clip(JSON.stringify({ outcome: finishing.outcome }), PREVIEW_CHARS),
              resultPreview: '',
              isError: false,
              durationMs: 0,
            },
          ],
        };
        await this.writeTurn(row, 'succeeded');
        await this.saveClock();
        await this.finalizeFrom(row.detail);
        return 'finished';
      }

      // Every call answered: the budget line rides on the results, then
      // the turn closes and the next one is the model's. A bot reading
      // one item per call where a program would do is told so beside it,
      // unless it is already being told to wrap up.
      const withBudget = [...results];
      const lastResult = withBudget[withBudget.length - 1];
      if (lastResult) {
        const left = this.budgetLeft(turns);
        const reminder =
          this.input.scripts && !budgetIsLow(left)
            ? scriptReminder(
                turns.filter((turn) => turn.id !== row.id).flatMap((turn) => ownCalls(turn.detail)),
                ownCalls({ toolCalls })
              )
            : null;
        withBudget[withBudget.length - 1] = {
          ...lastResult,
          content: [lastResult.content, budgetLine(left), ...(reminder ? [reminder] : [])].join(
            '\n\n'
          ),
        };
      }
      row.detail.results = withBudget;
      await this.writeTurn(row, 'succeeded');
      await this.saveClock();
      this.pendingAttachments = attachments;
      return 'next';
    }

    private pendingAttachments: AttachmentBlock[] = [];

    /**
     * A program over the agent's read tools (tool-script.ts). It is told
     * to stop, and hands back what it has, when the run is cancelled, its
     * active time runs out or this worker is shutting down; the next
     * checkpoint then ends the run the way it ends at any other call.
     */
    private async runScript(
      use: ToolUseBlock,
      tellSteps: (steps: ToolCallRecord['steps']) => void
    ): Promise<{
      result: ToolResultBlock;
      record: ToolCallRecord;
    }> {
      const args = argsOf(use.input);
      const startedAt = now();
      const leftMs = this.minutesLeft() * 60_000;
      // The same call again (this run redelivered mid-program) finds what
      // its steps kept, sealed as the run's turns are, under its owner's key.
      const state = await openScriptRun({
        owner: { agentRunId: this.runRow.id },
        callId: use.id,
        spec: { code: args.code, summary: args.summary },
        deadlineAt: new Date(startedAt + Math.max(0, leftMs)),
        seal: ownerSeal(this.runRow.ownerSubject),
        maxSavedBytes: TOOL_SCRIPT_MAX_SAVED_BYTES,
      });
      if (state && state.resumes > TOOL_SCRIPT_MAX_RESUMES) {
        await state.finish('interrupted');
        const text = `This program was interrupted ${state.resumes} times by restarts and was not started again. Its steps are in the timeline; go on with what you have, or run a smaller program.`;
        return {
          result: { type: 'tool_result', toolUseId: use.id, content: text, isError: true },
          record: {
            tool: use.name,
            argsPreview: scriptSummaryOf(args),
            resultPreview: text,
            resultChars: text.length,
            isError: true,
            durationMs: 0,
          },
        };
      }
      const stop = new AbortController();
      const watch = setInterval(() => {
        if (this.minutesLeft() <= 0 || deps.stopRequested?.()) return stop.abort();
        void isCanceled(this.runRow.id)
          .then((canceled) => {
            if (canceled) stop.abort();
          })
          .catch(() => undefined);
      }, SCRIPT_STOP_POLL_MS);
      watch.unref?.();
      let outcome: Awaited<ReturnType<typeof runBotScript>>;
      try {
        outcome = await runBotScript({
          args,
          subject: this.runRow.ownerSubject,
          reads: (name) => this.input.callable.has(name),
          stages: (name) => this.input.stageable.has(name),
          call: (name, toolArgs) => this.input.mcp.callTool(name, toolArgs),
          leftMs,
          stop: stop.signal,
          runScript: deps.runToolScript ?? sbRunToolScript,
          state,
          onSteps: (steps) => tellSteps(stepsShown(steps)),
        });
      } finally {
        clearInterval(watch);
      }
      const durationMs = now() - startedAt;
      // Stopped because this worker is going down: the call stays in
      // flight and the run is handed back, so whoever takes it runs the
      // program again from the steps it finished, rather than the model
      // reading half an answer.
      if (outcome.isError && state && deps.stopRequested?.()) await this.checkpoint();
      await state?.finish(
        outcome.isError ? (stop.signal.aborted ? 'interrupted' : 'failed') : 'completed'
      );
      if (outcome.isError) {
        logger.warn(
          'agent "{agent}" of {owner}: a tool script did not finish in run {runId} after {calls} reads; the model is told what it had and goes on: {error}',
          {
            component: 'worker-agents/engine',
            ...this.input.agent,
            runId: this.runRow.id,
            calls: outcome.calls,
            durationMs,
            error: clip(outcome.text, PREVIEW_CHARS),
          }
        );
      }
      return {
        result: {
          type: 'tool_result',
          toolUseId: use.id,
          // Fenced as data (untrusted.ts): what a program printed came from tools.
          content: untrustedBlock(`tool:${use.name}`, clipForModel(outcome.text)),
          ...(outcome.isError ? { isError: true } : {}),
        },
        record: {
          tool: use.name,
          argsPreview: scriptSummaryOf(args),
          resultPreview: clip(outcome.text, PREVIEW_CHARS),
          resultChars: outcome.text.length,
          isError: outcome.isError,
          durationMs,
          ...(outcome.steps.length ? { steps: stepsShown(outcome.steps) } : {}),
        },
      };
    }

    /** One real tool call through the agent's read-only client. */
    private async callTool(use: ToolUseBlock): Promise<{
      result: ToolResultBlock;
      record: ToolCallRecord;
      attachments: AttachmentBlock[];
    }> {
      const args = argsOf(use.input);
      const startedAt = now();
      let result: McpToolResult;
      try {
        result = await this.input.mcp.callTool(use.name, args);
      } catch (error) {
        result = {
          content: [
            {
              type: 'text',
              text: `The tool could not be reached: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
          meta: {},
        };
      }
      const durationMs = now() - startedAt;
      const resultText = textOf(result);
      const kind = toolKindOf(result.meta);
      if (result.isError) {
        logger.warn(
          'agent "{agent}" of {owner}: {toolLabel} failed in run {runId}; the model is told and goes on: {error}',
          {
            component: 'worker-agents/engine',
            ...this.input.agent,
            runId: this.runRow.id,
            toolLabel: friendlyToolName(use.name, null),
            tool: use.name,
            durationMs,
            error: clip(resultText, PREVIEW_CHARS),
          }
        );
      }
      return {
        result: {
          type: 'tool_result',
          toolUseId: use.id,
          // Fenced as data (untrusted.ts): a result can carry a stranger's words.
          content: untrustedBlock(`tool:${use.name}`, clipForModel(resultText)),
          ...(result.isError ? { isError: true } : {}),
        },
        record: {
          tool: use.name,
          argsPreview: clip(JSON.stringify(args), PREVIEW_CHARS),
          resultPreview: clip(resultText, PREVIEW_CHARS),
          resultChars: resultText.length,
          isError: result.isError,
          durationMs,
          ...(kind ? { kind } : {}),
        },
        attachments: attachmentBlocksOfMeta(result.meta).filter(
          (block) => block.dataBase64.length <= ATTACHMENT_MAX_BASE64_CHARS
        ),
      };
    }

    /**
     * Run a turn's spawn_agent calls, at most MAX_CONCURRENT_SUB_AGENTS at
     * once and MAX_SUB_AGENTS_PER_RUN over the run (counted like the tool
     * budget: since the last resume). A spawn is not a tool call; the reads
     * inside it are, deducted from the parent's budget as each is made —
     * nothing is reserved, so a sub-agent that finishes early leaves the
     * rest for the parent or the next sub-agent.
     */
    private async runSpawns(
      row: TurnRow,
      turns: TurnRow[],
      toolCalls: ToolCallRecord[],
      spawns: ToolUseBlock[],
      reply: (result: ToolResultBlock, record?: ToolCallRecord) => Promise<void>
    ): Promise<void> {
      const refuse = (use: ToolUseBlock, content: string) =>
        reply({ type: 'tool_result', toolUseId: use.id, content, isError: true });
      const since = this.runRow.resumedAt ? new Date(this.runRow.resumedAt).getTime() : 0;
      const recorded = () =>
        turns
          .filter((turn) => turn.created_at.getTime() >= since)
          .reduce(
            (sum, turn) =>
              sum + (turn.detail.toolCalls ?? []).filter((c) => c.tool === SPAWN_AGENT_TOOL).length,
            0
          );
      let started = 0;
      const queue = [...spawns];
      const worker = async (): Promise<void> => {
        for (let use = queue.shift(); use; use = queue.shift()) {
          const spawn = spawnArgsOf(use.input);
          if (!spawn) {
            await refuse(use, 'spawn_agent needs {task}, a non-empty description of the job.');
            continue;
          }
          if (recorded() + started >= MAX_SUB_AGENTS_PER_RUN) {
            await refuse(
              use,
              `At most ${MAX_SUB_AGENTS_PER_RUN} helper bots per run, and they are used up — do the rest yourself or finish.`
            );
            continue;
          }
          if (this.budgetLeft(turns).toolCalls <= 0) {
            await refuse(
              use,
              'Tool budget spent — the helper bot was not started. Work from the reports you have, or finish.'
            );
            continue;
          }
          started += 1;
          let sub: Awaited<ReturnType<typeof this.runSubAgent>>;
          try {
            await this.checkpoint();
            sub = await this.runSubAgent(row, turns, toolCalls, spawn);
          } finally {
            started -= 1;
          }
          await reply(
            {
              type: 'tool_result',
              toolUseId: use.id,
              content: untrustedBlock('sub-agent', sub.report),
              ...(sub.isError ? { isError: true } : {}),
            },
            {
              tool: SPAWN_AGENT_TOOL,
              argsPreview: clip(JSON.stringify({ task: clip(spawn.task, 300) }), PREVIEW_CHARS),
              resultPreview: clip(sub.report, PREVIEW_CHARS),
              resultChars: sub.report.length,
              isError: sub.isError,
              durationMs: sub.durationMs,
              kind: 'read',
              free: true,
            }
          );
        }
      };
      const settled = await Promise.allSettled(
        Array.from({ length: Math.min(MAX_CONCURRENT_SUB_AGENTS, spawns.length) }, worker)
      );
      const failed = settled.find((outcome) => outcome.status === 'rejected');
      if (failed && failed.status === 'rejected') throw failed.reason;
    }

    /**
     * What the platform tells a run, and each of its sub-agents, of the
     * person and the moment. The time is said in the person's zone beside
     * the instant: late in an American day UTC is already tomorrow.
     */
    private facts(): Record<string, string> {
      const facts: Record<string, string> = {};
      for (const builtin of BUILTIN_VARIABLES) {
        if (this.input.vars[builtin.name]) facts[builtin.name] = this.input.vars[builtin.name];
      }
      const at = new Date(now());
      const { timeZone, seenTimeZone } = this.input.zones;
      const clockIn = (zone: string) => {
        const wall = resolveTime({ timezone: zone }, at);
        return wall.ok ? wall.value.local : at.toISOString();
      };
      facts.now = at.toISOString();
      facts['local time'] =
        `${clockIn(timeZone)}. Read "today", "tomorrow" and the like in ${timeZone}, and give times in it`;
      // Named outright: a model works the weekday out from a date wrongly
      // often enough to matter ("next Monday" is then off by a day).
      facts.weekday = `${weekdayOf(at, timeZone)} (${timeZone})`;
      const away = zoneElsewhere(timeZone, seenTimeZone, at);
      if (away) {
        facts['where they are now'] =
          `${away}, where it is ${clockIn(away)}. They keep ${timeZone} time; name the zone of any time you give them`;
      }
      return facts;
    }

    /**
     * A read-only sub-agent: its own short conversation over some of the
     * parent's read tools (plus the free resolve_time), ending in one
     * written report. Each read is billed to the parent's turn row as it is
     * made, so the budget counts it, and logged on it; its model calls
     * ride the parent's usage. It has no stage, ask or spawn tools, so it
     * cannot change anything or recurse. When its own cap or the parent's
     * budget runs out mid-way it is told to stop and report.
     */
    private async runSubAgent(
      row: TurnRow,
      turns: TurnRow[],
      toolCalls: ToolCallRecord[],
      spawn: NonNullable<ReturnType<typeof spawnArgsOf>>
    ): Promise<{ report: string; isError: boolean; durationMs: number }> {
      const { callable, llm } = this.input;
      const startedAt = now();
      const requested = spawn.tools ?? [...callable.keys()];
      const names = requested.filter((name) => callable.has(name));
      const unknown = requested.filter((name) => !callable.has(name) && name !== RESOLVE_TIME_TOOL);
      const notes =
        unknown.length > 0 ? [`Not read tools of yours, left out: ${unknown.join(', ')}.`] : [];
      if (names.length === 0) {
        return {
          report: `No usable tools: name some of your read tools. ${notes.join(' ')}`.trim(),
          isError: true,
          durationMs: now() - startedAt,
        };
      }
      const cap = Math.max(
        1,
        Math.min(MAX_SUB_AGENT_TOOL_CALLS, spawn.maxToolCalls ?? MAX_SUB_AGENT_TOOL_CALLS)
      );
      const defs: LlmToolDef[] = [
        RESOLVE_TIME_DEF,
        ...names.map((name) => {
          const tool = callable.get(name)!;
          return { name, description: tool.description, inputSchema: tool.inputSchema };
        }),
      ];
      const allowed = new Set(names);
      const system = subAgentSystemPrompt({ toolCalls: cap, facts: this.facts() });
      const messages: LlmMessage[] = [
        { role: 'user', content: [{ type: 'text', text: spawn.task }] },
      ];
      let calls = 0;
      let report = '';
      let isError = false;
      let wrapUp = false;

      for (let turn = 1; turn <= MAX_SUB_AGENT_TURNS; turn += 1) {
        await this.checkpoint();
        const turnStartedAt = now();
        const sent = fitMessages(
          messages,
          transcriptBudgetChars({
            contextWindowTokens: contextWindowOfLlm(llm),
            maxOutputTokens: llm.maxOutputTokens,
            fixedChars: SUB_AGENT_FIXED_CHARS,
          })
        ).messages;
        const completion = await llm.provider.complete({
          system,
          messages: sent,
          // Once told to wrap up, it can only answer. The tools stay
          // declared: they head the cached prefix, and a call without them
          // would read the whole conversation again at full price.
          tools: defs,
          ...(defs.length > 0
            ? { toolChoice: wrapUp ? ('none' as const) : ('auto' as const) }
            : {}),
          promptCache: true,
          maxTokens: llm.maxOutputTokens,
          ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
        });
        if (!completion.ok) {
          const kind = completion.err.type;
          // The same moment-bound failures that hand the parent's run back
          // to the queue do so here: the turn re-enters and only the spawns
          // still unanswered run again.
          if (kind === 'rate_limit' || kind === 'overloaded' || kind === 'network') {
            throw new TransientFailure(`helper bot model ${kind}`);
          }
          report = `The helper bot's model call failed (${kind}${completion.err.message ? `: ${clip(completion.err.message, 200)}` : ''}).`;
          isError = true;
          break;
        }
        // Nobody typed any of a helper bot's request: its brief is the
        // platform's, and its task is the bot's own model handing work on.
        const usage = emptyUsage();
        addUsage(usage, completion.val.usage);
        usage.breakdown = breakdownOf({ system, messages: sent, tools: defs }, completion.val, {
          userText: () => 'replies',
        });
        addUsage((row.detail.usage ??= emptyUsage()), completion.val.usage);
        await recordUsage(this.runRow, usage, llm, now() - turnStartedAt);

        const content = completion.val.content;
        const text = content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('\n')
          .trim();
        const uses = toolUsesOf(content);
        if (uses.length === 0 || wrapUp) {
          report = text;
          break;
        }
        messages.push({ role: 'assistant', content });
        const results: ToolResultBlock[] = [];
        let stopReason: string | null = null;
        for (const use of uses) {
          if (use.name === RESOLVE_TIME_TOOL) {
            const resolved = resolveTime(resolveTimeArgsOf(use.input));
            results.push({
              type: 'tool_result',
              toolUseId: use.id,
              content: resolved.ok ? JSON.stringify(resolved.value) : resolved.error,
              isError: !resolved.ok,
            });
            continue;
          }
          if (!allowed.has(use.name)) {
            results.push({
              type: 'tool_result',
              toolUseId: use.id,
              content: `The tool "${use.name}" is not available to you.`,
              isError: true,
            });
            continue;
          }
          // Deducted at use: the parent's budget as it stands now, shared
          // with the parent and any other sub-agent running beside this one.
          if (calls >= cap) stopReason = `your own cap of ${cap} tool calls`;
          else if (this.budgetLeft(turns).toolCalls <= 0) stopReason = "the run's tool budget";
          if (stopReason) {
            results.push({
              type: 'tool_result',
              toolUseId: use.id,
              content: `Not made: ${stopReason} is spent.`,
              isError: true,
            });
            continue;
          }
          calls += 1;
          row.tool_call_count += 1;
          const outcome = await this.callTool(use);
          toolCalls.push(outcome.record);
          results.push(outcome.result);
        }
        const blocks: LlmContentBlock[] = [...results];
        if (stopReason || turn === MAX_SUB_AGENT_TURNS - 1) {
          wrapUp = true;
          blocks.push({
            type: 'text',
            text: `Stop here: ${stopReason ? `${stopReason} is` : 'your turns are'} spent and no further tool call will be made. Reply now with your report, as plain text, from what you have — including what you did not get to.`,
          });
        }
        messages.push({ role: 'user', content: blocks });
      }

      if (!report) {
        report = 'The helper bot ended without a report.';
        isError = true;
      }
      report = [
        ...notes,
        `(Helper bot made ${calls} tool call${calls === 1 ? '' : 's'}, counted against your budget.)`,
        clipSubAgentReport(report),
      ].join('\n');
      return { report, isError, durationMs: now() - startedAt };
    }

    private async remember(input: unknown): Promise<{ text: string; isError: boolean }> {
      if (!this.input.canRemember) {
        return {
          text: 'This bot keeps no memory of its own: nothing was saved.',
          isError: true,
        };
      }
      const remembered = rememberArgsOf(input);
      if (!remembered) return { text: 'remember needs {note}, a non-empty string.', isError: true };
      try {
        const { inserted } = await appendAgentMemory({
          agentId: this.runRow.agentId,
          content: remembered.note,
          runId: this.runRow.id,
        });
        if (!inserted) return { text: 'Already remembered — no change.', isError: false };
        this.input.context.memoryText = renderAgentMemory(
          await readAgentMemory(this.runRow.agentId)
        );
        return { text: 'Remembered.', isError: false };
      } catch (error) {
        logger.warn(
          'agent "{agent}" of {owner}: a note from run {runId} was not saved to its memory; the model is told: {error}',
          {
            component: 'worker-agents/engine',
            ...this.input.agent,
            runId: this.runRow.id,
            error: error instanceof Error ? error.message : String(error),
          }
        );
        return { text: 'Could not save that to memory.', isError: true };
      }
    }

    /** Writes of one row land in the order they were asked for, even when sub-agents finish together. */
    private writeChain: Promise<void> = Promise.resolve();

    private writeTurn(row: TurnRow, status: string): Promise<void> {
      const next = this.writeChain.then(() => this.writeTurnNow(row, status));
      this.writeChain = next.catch(() => undefined);
      return next;
    }

    /** Write the row: status, billed calls, the sealed detail. */
    private async writeTurnNow(row: TurnRow, status: string): Promise<void> {
      row.status = status;
      const usage = row.detail.usage ?? emptyUsage();
      await store().agentRuns.writeTurn(row.id, {
        status,
        toolCallCount: row.tool_call_count,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadInputTokens: usage.cacheReadInputTokens,
        cacheWriteInputTokens: usage.cacheWriteInputTokens,
        outcome:
          status === 'succeeded' && row.detail.finish
            ? row.detail.finish
            : status === 'waiting'
              ? (row.detail.pause?.kind ?? null)
              : null,
        detail: await sealedDetailJson(this.runRow, { ...row.detail }),
        finished: status !== 'running' && status !== 'waiting',
      });
    }

    /**
     * Stage a batch: the row, then — when a person must accept — the card,
     * or an auto-accept straight to the executor. Either way the run waits
     * and its clock stops.
     */
    private async stage(
      row: TurnRow,
      use: ToolUseBlock,
      summary: string,
      actions: StagedAction[]
    ): Promise<void> {
      const reason = actApprovalReason({
        tools: actions.map((action) => action.tool),
        isLocked: (tool) => this.input.lockedTools.has(tool),
        isAllowed: (tool) => this.input.allowedActions.has(tool),
        policy: this.input.actPolicy,
        externallyTriggered: this.input.externallyTriggered,
        ownerDecides: this.input.ownerDecides,
      });
      const timeoutHours = argsOf(use.input).timeoutHours;
      const waitHours = Math.min(
        Math.max(
          1,
          typeof timeoutHours === 'number' ? timeoutHours : APPROVAL_DEFAULT_TIMEOUT_HOURS
        ),
        Math.max(1, this.input.approvalWaitCapHours)
      );
      const batchId = randomUUID();
      const waitingUntil = reason ? new Date(now() + waitHours * 3_600_000) : null;
      try {
        await store().agentRuns.stageBatch({
          id: batchId,
          runId: this.runRow.id,
          agentId: this.runRow.agentId,
          ownerSubject: this.runRow.ownerSubject,
          turn: row.attempt,
          status: reason ? 'proposed' : 'accepted',
          summary,
          actions,
          reviewReason: reason,
          acceptedBy: reason ? null : 'auto',
          decided: !reason,
          waitingUntil,
        });
      } catch (error) {
        throw new TransientFailure(
          `batch for turn ${row.attempt} already exists: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      row.tool_call_count += actions.length;
      row.detail.pause = { kind: 'actions', toolUseId: use.id, batchId };
      row.detail.toolCalls = [
        ...(row.detail.toolCalls ?? []),
        {
          tool: STAGE_ACTIONS_TOOL,
          argsPreview: clip(JSON.stringify(use.input ?? {}), PREVIEW_CHARS),
          resultPreview: reason ? 'Waiting for acceptance.' : 'Accepted automatically.',
          isError: false,
          durationMs: 0,
          staged: actions.length,
        },
      ];
      await this.writeTurn(row, 'waiting');
      await this.saveClock();
      await store().agentRuns.updateExecution(this.runRow.id, {
        status: 'waiting',
        waitingUntil,
      });
      if (reason) {
        await this.raiseBatchCard(row.attempt, batchId, summary, actions);
      } else {
        await enqueueBatch(this.runRow, batchId);
      }
      logger.info('run {runId} of agent "{agent}" of {owner} staged {count} action(s); {how}', {
        component: 'worker-agents/engine',
        ...this.input.agent,
        runId: this.runRow.id,
        batchId,
        count: actions.length,
        how: reason
          ? `the run waits for the owner to accept them (${reason})`
          : 'they were accepted automatically and queued to be made',
      });
    }

    private async raiseBatchCard(
      turn: number,
      batchId: string,
      summary: string,
      actions: StagedAction[]
    ): Promise<void> {
      const path = runPagePath(this.runRow);
      const link = approvalLink(path);
      const { agentName } = this.input;
      const raised = await store().agentRuns.raiseTurnCard({
        id: randomUUID(),
        kind: 'approval',
        title: `${agentName} — ${actions.length === 1 ? 'wants to make a change' : `wants to make ${actions.length} changes`}`,
        summary: clip(summary, PREVIEW_CHARS),
        // A snapshot: what a person is looking at keeps showing what it
        // showed. The executor reads the BATCH row, never this.
        suggestedAction: { batchId, summary, actions },
        ownerSubject: deciderOf(this.runRow),
        agentId: this.runRow.agentId,
        runId: this.runRow.id,
        stepId: TURN_STEP_ID,
        attempt: turn,
      });
      if (!raised) return; // a racing executor raised it already
      const heading = `Bot “${agentName}” wants your go-ahead`;
      await writeNotificationRow(
        {
          subject: deciderOf(this.runRow),
          agentId: this.runRow.agentId,
          agentName,
          runId: this.runRow.id,
        },
        { kind: 'approval', headline: heading, stepId: null, refUrl: path }
      );
      const prefs = await getNotificationPrefs(deciderOf(this.runRow));
      const { deliverOwnerNotifications } = notificationDeliverer(
        this.input.probe,
        this.input.toolsByName
      );
      await deliverOwnerNotifications({
        email: prefs.approvalNeeded.email,
        webex: prefs.approvalNeeded.webex,
        heading,
        body: [
          summary,
          actions
            .map(
              (action, index) =>
                `${index + 1}. ${friendlyToolName(action.tool, null)} — ${action.reason}`
            )
            .join('\n'),
          ...(link ? [`Respond here: ${link}`] : []),
        ].join('\n\n'),
        ownerEmail: this.input.vars['user.email'],
      });
    }

    private async pauseForQuestion(
      row: TurnRow,
      toolUseId: string,
      asked: { message: string; form: FormNode[]; timeoutHours?: number }
    ): Promise<void> {
      const waitHours = Math.min(
        Math.max(1, asked.timeoutHours ?? APPROVAL_DEFAULT_TIMEOUT_HOURS),
        Math.max(1, this.input.approvalWaitCapHours)
      );
      const waitingUntil = new Date(now() + waitHours * 3_600_000);
      row.detail.pause = { kind: 'question', toolUseId, ...asked };
      row.detail.toolCalls = [
        ...(row.detail.toolCalls ?? []),
        {
          free: true,
          tool: ASK_PERSON_TOOL,
          argsPreview: clip(asked.message, PREVIEW_CHARS),
          resultPreview: 'Waiting for an answer.',
          isError: false,
          durationMs: 0,
        },
      ];
      await this.writeTurn(row, 'waiting');
      await this.saveClock();
      await store().agentRuns.updateExecution(this.runRow.id, {
        status: 'waiting',
        waitingUntil,
      });
      await this.raiseQuestionCard(row.attempt, asked.message, asked.form);
    }

    /**
     * Park the run until the teammate it handed a task to has answered.
     * Nothing is raised for a person: the teammate's ending wakes this run
     * (finalize.ts), and the deadline does when it never ends.
     */
    private async pauseForTeammate(
      row: TurnRow,
      use: { id: string; input: unknown },
      handed: { runId: string; teammate: string }
    ): Promise<void> {
      const waitingUntil = new Date(now() + TEAMMATE_WAIT_MS);
      row.detail.pause = {
        kind: 'handoff',
        toolUseId: use.id,
        runId: handed.runId,
        teammate: handed.teammate,
      };
      row.detail.toolCalls = [
        ...(row.detail.toolCalls ?? []),
        {
          free: true,
          tool: HAND_TO_TEAMMATE_TOOL,
          argsPreview: clip(JSON.stringify(use.input ?? {}), PREVIEW_CHARS),
          resultPreview: `Waiting for ${handed.teammate}.`,
          isError: false,
          durationMs: 0,
        },
      ];
      await this.writeTurn(row, 'waiting');
      await this.saveClock();
      await store().agentRuns.updateExecution(this.runRow.id, {
        status: 'waiting',
        waitingUntil,
        errorKind: AWAITING_TEAMMATE,
        error: `Waiting for ${handed.teammate} to answer.`,
      });
      // A teammate that ended before this run was parked woke nobody: wake
      // this run itself, and its re-entry reads the answer.
      const theirs = await store().agentRuns.findForExecution(handed.runId);
      if (!theirs || TEAMMATE_ENDED.includes(theirs.status)) {
        await (deps.runProducer ?? deps.actionsProducer).enqueue({
          source: `agents:${this.runRow.agentId}`,
          type: 'run',
          payload: { runId: this.runRow.id },
          orderingKey: `agent:${this.runRow.agentId}`,
        });
      }
      logger.info(
        'run {runId} of agent "{agent}" of {owner} handed part of its task to the bot "{teammate}" and waits for its answer',
        {
          component: 'worker-agents/engine',
          ...this.input.agent,
          runId: this.runRow.id,
          teammate: handed.teammate,
          teammateRunId: handed.runId,
        }
      );
    }

    /** The teammate's answer once its run has ended, or null while it works. */
    private async resolveTeammate(
      pause: Extract<Pause, { kind: 'handoff' }>
    ): Promise<string | null> {
      const name = pause.teammate;
      const theirs = await store().agentRuns.findForExecution(pause.runId);
      if (!theirs)
        return `${name}’s task could not be found. Do that part yourself, or say it is still open.`;
      const ended = TEAMMATE_ENDED.includes(theirs.status);
      if (!ended) {
        const due = this.runRow.waitingUntil ? this.runRow.waitingUntil.getTime() : Infinity;
        if (now() < due) return null;
        return `${name} has not finished yet, and you have waited as long as a run may. It keeps working in the background, but you will not see its answer: carry on without it, and say in your reply that this part is still open with ${name}.`;
      }
      if (theirs.status === 'canceled') {
        return `${name}’s task was stopped before it answered. Do that part yourself, or say it is still open.`;
      }
      // What it wrote is sealed for its own owner; an answer that will not
      // open is told as such, never waited on.
      let answer: string | null;
      try {
        const rows = await store().agentRuns.listTurns(theirs.id, TURN_STEP_ID);
        const opened = await openDetails(theirs, rows);
        const last = opened[opened.length - 1];
        const detail = last ? turnDetailOf(last.detail) : null;
        answer = detail?.result ?? detail?.llmSummary ?? null;
      } catch {
        answer = null;
      }
      if (!answer) {
        return theirs.status === 'failed'
          ? `${name} could not finish the task. Do that part yourself, or say it is still open.`
          : `${name} finished, but its answer could not be read. Say in your reply that ${name} worked on that part, and what you could not confirm.`;
      }
      const how =
        theirs.status === 'failed'
          ? `${name} could not finish the task. What it reported:`
          : theirs.status === 'stopped'
            ? `${name} found nothing to do. What it reported:`
            : `${name} answered:`;
      return `${how}\n${untrustedBlock('teammate', clip(answer, SUB_AGENT_FIXED_CHARS))}`;
    }

    private async raiseQuestionCard(
      turn: number,
      message: string,
      form: FormNode[]
    ): Promise<void> {
      const path = runPagePath(this.runRow);
      const link = approvalLink(path);
      const { agentName } = this.input;
      const raised = await store().agentRuns.raiseTurnCard({
        id: randomUUID(),
        kind: 'question',
        title: `${agentName} — has a question`,
        summary: clip(message, PREVIEW_CHARS),
        suggestedAction: { message, form },
        ownerSubject: deciderOf(this.runRow),
        agentId: this.runRow.agentId,
        runId: this.runRow.id,
        stepId: TURN_STEP_ID,
        attempt: turn,
      });
      if (!raised) return;
      const heading = `Bot “${agentName}” has a question`;
      await writeNotificationRow(
        {
          subject: deciderOf(this.runRow),
          agentId: this.runRow.agentId,
          agentName,
          runId: this.runRow.id,
        },
        { kind: 'question', headline: heading, stepId: null, refUrl: path }
      );
      const prefs = await getNotificationPrefs(deciderOf(this.runRow));
      const { deliverOwnerNotifications } = notificationDeliverer(
        this.input.probe,
        this.input.toolsByName
      );
      await deliverOwnerNotifications({
        email: prefs.questionAsked.email,
        webex: prefs.questionAsked.webex,
        heading,
        body: [message, ...(link ? [`Answer here: ${link}`] : [])].join('\n\n'),
        ownerEmail: this.input.vars['user.email'],
      });
    }

    /**
     * A parked turn's re-entry. Resolved → the pause's tool_result is
     * written, the row runs again, and the loop continues its remaining
     * calls. Still pending → the run re-parks with the same deadline.
     */
    private async resolvePause(row: TurnRow): Promise<'waiting' | 'resolved'> {
      const pause = row.detail.pause;
      if (!pause) {
        await this.writeTurn(row, 'running');
        return 'resolved';
      }
      const content =
        pause.kind === 'actions'
          ? await this.resolveBatch(row, pause)
          : pause.kind === 'handoff'
            ? await this.resolveTeammate(pause)
            : await this.resolveQuestion(row, pause);
      if (content === null) {
        await store().agentRuns.updateExecution(this.runRow.id, { status: 'waiting' });
        return 'waiting';
      }
      row.detail.results = [
        ...(row.detail.results ?? []),
        { type: 'tool_result', toolUseId: pause.toolUseId, content },
      ];
      row.detail.pause = undefined;
      await this.writeTurn(row, 'running');
      await store().agentRuns.updateExecution(this.runRow.id, {
        status: 'running',
        waitingUntil: null,
        // The wait on a teammate named itself on the run; it is over.
        ...(pause.kind === 'handoff' ? { errorKind: null, error: null } : {}),
      });
      return 'resolved';
    }

    /** The batch's report once it is settled, or null while it is not. */
    private async resolveBatch(
      row: TurnRow,
      pause: Extract<Pause, { kind: 'actions' }>
    ): Promise<string | null> {
      const batch = await store().agentRuns.findBatchState(pause.batchId);
      if (!batch) return 'The batch could not be found; none of its actions were made.';
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the column only holds these
      let status = batch.status as ActionBatchStatus;
      let comment = batch.comment;
      let acceptedBy = batch.acceptedBy;

      if (status === 'proposed') {
        const card = await store().agentRuns.findTurnCard(
          this.runRow.id,
          TURN_STEP_ID,
          row.attempt
        );
        if (!card) {
          // A crash between the batch and its card: raise it now.
          await this.raiseBatchCard(row.attempt, batch.id, '', parseStoredActions(batch.actions));
          return null;
        }
        if (card.status === 'suggested') {
          const due = batch.waitingUntil ? batch.waitingUntil.getTime() : Infinity;
          if (now() < due) return null;
          const claimed = await store().agentRuns.expireCard(card.id, { reason: 'timeout' });
          if (!claimed) return this.resolveBatch(row, pause);
          card.status = 'expired';
        }
        comment = commentOf(card.result);
        if (card.status === 'approved') {
          status = 'accepted';
          acceptedBy = 'person';
        } else {
          status = card.status === 'declined' ? 'declined' : 'expired';
        }
        const moved = await store().agentRuns.settleProposedBatch(batch.id, {
          status,
          acceptedBy,
          decidedBy: card.decidedBy,
          comment,
        });
        if (!moved) return this.resolveBatch(row, pause);
      }

      if (status === 'accepted' || status === 'executing') {
        // Handed to the executor (again, harmlessly, if the first enqueue
        // was lost — its claim is the arbiter). It wakes the run when done.
        await enqueueBatch(this.runRow, batch.id);
        await store().agentRuns.updateExecution(this.runRow.id, { waitingUntil: null });
        return null;
      }
      return batchReportForAgent({
        status,
        actions: parseStoredActions(batch.actions),
        results: parseStoredResults(batch.results),
        acceptedBy: acceptedBy === 'auto' ? 'auto' : acceptedBy === 'person' ? 'person' : null,
        comment,
      });
    }

    /** The question's answer once it is in, or null while it is not. */
    private async resolveQuestion(
      row: TurnRow,
      pause: Extract<Pause, { kind: 'question' }>
    ): Promise<string | null> {
      const card = await store().agentRuns.findTurnCard(this.runRow.id, TURN_STEP_ID, row.attempt);
      if (!card) {
        await this.raiseQuestionCard(row.attempt, pause.message, pause.form);
        return null;
      }
      if (card.status === 'suggested') {
        const due = this.runRow.waitingUntil ? this.runRow.waitingUntil.getTime() : Infinity;
        if (now() < due) return null;
        const claimed = await store().agentRuns.expireCard(card.id, { reason: 'timeout' });
        if (!claimed) return this.resolveQuestion(row, pause);
        return 'Nobody answered before the deadline. Carry on without the answer, or finish if you cannot.';
      }
      if (card.status !== 'answered') {
        return 'The question was closed without an answer. Carry on without it, or finish if you cannot.';
      }
      return `The owner answered:\n${untrustedBlock('answer', answersForAgent(pause.form, answersOf(card.result)))}`;
    }

    private async finalizeFrom(detail: TurnDetail): Promise<void> {
      const vars: Record<string, string> = {
        ...(detail.llmSummary ? { summary: detail.llmSummary } : {}),
        ...(detail.result ? { result: detail.result } : {}),
      };
      if (detail.finish === 'failed') {
        await finalizeRun(
          this.runRow,
          'failed',
          'agent_failed',
          clip(detail.llmSummary ?? 'The bot could not reach its goal.', 2_000),
          vars
        );
      } else if (detail.finish === 'nothing_to_do') {
        await finalizeRun(this.runRow, 'stopped', null, null, vars, true);
      } else {
        await finalizeRun(this.runRow, 'succeeded', null, null, vars, detail.quiet === true);
      }
    }
  }

  /** Why a run cannot start for want of a key, in the words each reader gets; null when the key is there. */
  interface KeyPause {
    /** The run's own line, on its page. */
    error: string;
    /** The notice in the feed of whoever waits on it. */
    headline: string;
    /** The rest of the log's sentence. */
    why: string;
  }

  async function ownerKeyPause(
    runId: string,
    ownerSubject: string,
    agentName: string
  ): Promise<KeyPause | null> {
    const owner = await delegateClient().forRun(runId).keyStatus(ownerSubject);
    if (!owner.ok) throw new TransientFailure('key service unavailable');
    const delegated =
      owner.val.enrolled &&
      (owner.val.automationInstances.length > 0 || owner.val.sessionInstances.length > 0);
    if (delegated) return null;
    return {
      error: owner.val.enrolled
        ? 'Paused: your encryption key is not available to your bots. Sign in to resume.'
        : 'Paused: finish setting up your encryption key by signing in, then this run resumes.',
      headline: owner.val.enrolled
        ? `“${agentName}” is paused until you sign in`
        : `“${agentName}” is paused until you finish setting up your encryption key`,
      why: owner.val.enrolled
        ? "the owner's encryption key is not delegated to the agents; it resumes when they next sign in"
        : 'the owner has not finished setting up an encryption key; it resumes when they sign in and do',
    };
  }

  async function organizationKeyPause(agentName: string): Promise<KeyPause | null> {
    const key = await delegateClient().organizationKeyStatus();
    if (!key.ok) throw new TransientFailure('key service unavailable');
    if (key.val.available.length > 0) return null;
    return {
      error: 'Paused: this bot is the organization’s, and it needs an admin to sign in.',
      headline: `“${agentName}” is paused until an admin signs in`,
      why: key.val.exists
        ? "no admin's encryption key is held, so the organization's key does not open; it resumes when an admin next signs in"
        : 'the organization has no key yet; it resumes when an admin signs in and one is made',
    };
  }

  /** Model spend for one turn, on the token ledger. Best effort. */
  async function recordUsage(
    run: RunRow,
    usage: UsageTotals,
    llm: ResolvedLlm,
    durationMs: number,
    purpose: 'run' | 'compaction' = 'run'
  ): Promise<void> {
    if (usage.inputTokens === 0 && usage.outputTokens === 0) return;
    const ledger = await recordLlmCall({
      // An organization's bot spends as the person who asked, and as the
      // organization alone when nobody did (organization-bot.ts).
      subject: spenderOf(run),
      agentId: run.agentId,
      runId: run.id,
      purpose,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      durationMs,
      ...(usage.cacheReadInputTokens !== null
        ? { cacheReadInputTokens: usage.cacheReadInputTokens }
        : {}),
      ...(usage.cacheWriteInputTokens !== null
        ? { cacheWriteInputTokens: usage.cacheWriteInputTokens }
        : {}),
      ...(usage.breakdown ? { breakdown: usage.breakdown } : {}),
      model: { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId },
    });
    if (!ledger.ok) {
      logger.warn(
        'run {runId} of agent "{agent}" of {owner}: its token usage was not written to the ledger; the run goes on and the usage report undercounts',
        {
          component: 'worker-agents/engine',
          ...(await agentAttrs(run.agentId)),
          runId: run.id,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
        }
      );
    }
  }

  async function enqueueBatch(run: RunRow, batchId: string): Promise<void> {
    const enqueued = await deps.actionsProducer.enqueue({
      source: `agents:${run.agentId}`,
      type: 'actions',
      payload: { batchId },
      // Its own lane: a batch must never queue behind the run waiting on it.
      orderingKey: `batch:${batchId}`,
    });
    if (!enqueued.ok) throw new TransientFailure('could not enqueue the action batch');
  }

  async function cancelWaiting(run: RunRow, reason: string): Promise<void> {
    // The run, its undecided cards, the batches nobody accepted (one
    // already accepted is the executor's to finish or refuse — it checks
    // the run first) and its open turns, together.
    await store().agentRuns.cancelWaiting(run.id, reason);
    await recordAgentRunOutcome({
      agentId: run.agentId,
      runId: run.id,
      ownerSubject: run.ownerSubject,
      status: 'canceled',
    });
  }

  async function isCanceled(runId: string): Promise<boolean> {
    const row = await store().agentRuns.findCancelState(runId);
    return Boolean(row?.cancelRequestedAt);
  }

  /**
   * Memory + knowledge notes, rendered and bounded, and what the bot's
   * owner has told Renkei about themselves; '' parts on failure.
   */
  async function loadRunContext(
    agentId: string,
    ownerSubject: string
  ): Promise<{
    memoryText: string;
    knowledgeText: string;
    ownerText: string;
    ownerTeamsText: string;
  }> {
    let memoryText = '';
    let knowledgeText = '';
    try {
      memoryText = renderAgentMemory(await readAgentMemory(agentId));
    } catch (error) {
      logger.warn(
        'the memory of agent "{agent}" of {owner} could not be read; the run starts without it: {error}',
        {
          component: 'worker-agents/engine',
          ...(await agentAttrs(agentId)),
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
    try {
      knowledgeText = await renderAgentKnowledgeNotes(agentId);
    } catch (error) {
      logger.warn(
        'the knowledge notes of agent "{agent}" of {owner} could not be read; the run starts without them: {error}',
        {
          component: 'worker-agents/engine',
          ...(await agentAttrs(agentId)),
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
    // Never throws: a document that will not open is left out.
    const ownerText = (await aboutPersonForPrompt(ownerSubject)) ?? '';
    const ownerTeamsText = (await teamsForPrompt(ownerSubject)) ?? '';
    return { memoryText, knowledgeText, ownerText, ownerTeamsText };
  }

  /**
   * Who a run's task came from, as the bot's permissions see them: the
   * owner (or nobody in particular), or another person, with the share
   * the owner gave them read live — a share taken away mid-task counts
   * from the next thing the bot does. `rule` is what the bot is told when
   * it may only look things up for them.
   */
  async function askerOf(run: RunRow): Promise<{ standing: AskerStanding; rule: string | null }> {
    // The organization's bot has no owner for a share to come from: who
    // may ask it is its audience, and for them its own permissions apply.
    const other = isOrganizationBot(run.ownerSubject) ? null : otherAsker(run);
    if (!other) return { standing: 'owner', rule: null };
    const grant = await store().agents.findActiveGrant(run.agentId, other);
    const standing = askerStanding({
      startedByOther: true,
      share: grant ? { access: grant.access, changes: grant.changes } : null,
    });
    if (askerMayChange(standing)) return { standing, rule: null };
    const [asker, owner] = await Promise.all([
      store().identities.get(other),
      store().identities.get(run.ownerSubject),
    ]);
    return {
      standing,
      rule: readOnlyAskerText(
        asker?.displayName ?? asker?.email ?? 'a colleague',
        owner?.displayName ?? owner?.email ?? 'your owner'
      ),
    };
  }

  /**
   * Whether a run started from outside the org's own hand (act-approval.ts).
   * A chained run inherits its ROOT's provenance; a chain that cannot be
   * walked reads as external — the fail-closed direction. So does a manual
   * or chat run started by someone other than the owner (an access
   * grantee pressing Run, or asking the agent from their chat): it
   * acts on the owner's accounts, and the owner's "accept automatically"
   * was never a decision about what a grantee asks for.
   */
  async function runIsExternallyTriggered(run: RunRow): Promise<boolean> {
    // A person asking the organization's bot is who it works for, not an
    // outsider on somebody's accounts: what it may run without asking is
    // the admins' decision about exactly this.
    if (personAskedFor(run) !== null) return false;
    if (
      (run.triggerKind === 'manual' || run.triggerKind === 'chat') &&
      run.triggeredBySubject !== null &&
      run.triggeredBySubject !== run.ownerSubject
    ) {
      return true;
    }
    let kind = run.triggerKind;
    let parentId = run.parentRunId;
    for (let hops = 0; kind === 'agent' && parentId && hops < MAX_CHAIN_WALK; hops += 1) {
      const parent = await store().agentRuns.findChainLink(parentId);
      if (!parent) return true;
      kind = parent.triggerKind;
      parentId = parent.parentRunId;
    }
    return isExternallyTriggered(kind);
  }

  /**
   * The zone of the person a run works for: the one they chose, else their
   * browser's. The organization's stands in where neither is known, and
   * for its own bot on a schedule.
   */
  async function zonesOf(run: RunRow): Promise<RunZones> {
    const { timeZone, seenTimeZone } = await getZonedBriefingPrefs(deciderOf(run));
    if (timeZone) return { timeZone, seenTimeZone };
    const settings = await getOrgSettings();
    return { timeZone: settings.ok ? settings.val.tokenLimitTimeZone : 'UTC', seenTimeZone: null };
  }

  /** Builtins + trigger.* from initial_state. */
  async function baseVariables(run: RunRow, timeZone: string): Promise<Record<string, string>> {
    const day = zonedParts(new Date(now()), timeZone);
    const two = (value: number) => String(value).padStart(2, '0');
    const vars: Record<string, string> = { today: `${day.year}-${two(day.month)}-${two(day.day)}` };
    // Whose bot it is; for the organization's, the person it is working
    // for, and nobody on a schedule.
    const identity = await store().identities.get(deciderOf(run));
    if (identity?.displayName) vars['user.name'] = identity.displayName;
    if (identity?.email) vars['user.email'] = identity.email;
    if (isRecord(run.initialState)) {
      for (const [key, value] of Object.entries(run.initialState)) {
        if (value === null || value === undefined) continue;
        vars[`trigger.${key}`] =
          typeof value === 'string' ? value : clip(JSON.stringify(value), TOOL_RESULT_CHARS);
      }
    }
    return vars;
  }

  function runPagePath(run: RunRow): string {
    return `/agents/${run.agentId}/runs/${run.id}`;
  }

  function approvalLink(path: string | null): string | null {
    const base = getPublicBaseUrl();
    return path && base ? `${base}${path}` : null;
  }

  async function agentNameOf(agentId: string): Promise<string> {
    try {
      const row = await store().agents.findRunSettings(agentId);
      return row?.name?.trim() || '(unnamed bot)';
    } catch {
      return '(unknown bot)';
    }
  }

  async function finalizeRun(
    run: RunRow,
    status: 'succeeded' | 'failed' | 'stopped' | 'canceled',
    errorKind: string | null,
    error: string | null,
    vars: Record<string, string>,
    quiet = false
  ): Promise<void> {
    // No turn is ever left "running" under a run that is done.
    await store().agentRuns.finishExecution(run.id, { status, errorKind, error });
    const agentName = await agentNameOf(run.agentId);
    const common = {
      component: 'worker-agents/engine',
      ...(await agentAttrsFor({ agentId: run.agentId, agentName, ownerSubject: run.ownerSubject })),
      runId: run.id,
      status,
      errorKind: errorKind ?? undefined,
    };
    if (status === 'succeeded' || status === 'failed') {
      const notifier = await notifierFor({
        subject: deciderOf(run),
        agentId: run.agentId,
        agentName,
        runId: run.id,
        ownerEmail: undefined,
      });
      void notifier.runFinished(status, error);
    }
    if (status === 'failed') {
      logger.warn('run {runId} of agent "{agent}" of {owner} failed ({errorKind}): {error}', {
        ...common,
        errorKind: errorKind ?? 'no kind recorded',
        error: error ?? 'no detail recorded',
      });
    } else {
      logger.debug('run {runId} of agent "{agent}" of {owner} ended: {status}', common);
    }
    const logged = await recordAgentRunOutcome({
      agentId: run.agentId,
      runId: run.id,
      ownerSubject: run.ownerSubject,
      status,
      errorKind,
      error,
    });
    if (!logged.ok) {
      logger.warn(
        'run {runId} of agent "{agent}" of {owner} ended {status}, but its row in the run log was not written; the usage report misses it',
        common
      );
    }
    if (deps.onFinalized) {
      try {
        await deps.onFinalized({
          runId: run.id,
          agentId: run.agentId,
          ownerSubject: run.ownerSubject,
          status,
          errorKind,
          error,
          vars,
          quiet,
        });
      } catch (hookError) {
        logger.error(
          'run {runId} of agent "{agent}" of {owner} ended {status}, but what follows a run (chained agents, the failure notice) did not happen: {error}',
          {
            ...common,
            error: hookError instanceof Error ? hookError.message : String(hookError),
          }
        );
      }
    }
  }

  // Last, on purpose: the class and consts above must be initialized
  // before the handler can run.
  return handleRun;
}

/** How a run's opening message says it started. */
function startedByText(triggerKind: string, handedOver = false): string {
  // A teammate handing over part of its task is a chained run too, but it
  // is a request, not the end of another bot's work.
  if (triggerKind === 'agent' && handedOver) return HANDED_OVER_TEXT;
  switch (triggerKind) {
    case 'event':
      return 'An event you watch for just happened';
    case 'schedule':
      return 'Your schedule started this run';
    case 'agent':
      return 'Another bot finished and started this run';
    case 'api':
      return 'A system called you through your API trigger';
    case 'chat':
      return CHAT_STARTED_TEXT;
    default:
      return 'Your owner started this run by hand';
  }
}

/** What a program is for, in the model's own few words, for the timeline. */
function scriptSummaryOf(args: Record<string, unknown>): string {
  return clip(
    typeof args.summary === 'string' && args.summary.trim()
      ? args.summary.trim()
      : JSON.stringify(args),
    PREVIEW_CHARS
  );
}

/** A program's steps as the timeline keeps them: the first, each by name and how it stands. */
function stepsShown(steps: ScriptStepRecord[]): NonNullable<ToolCallRecord['steps']> {
  return steps.slice(0, SCRIPT_STEPS_SHOWN).map((step) => ({
    name: step.name,
    state: step.state,
    calls: step.calls,
    ...(step.error ? { error: step.error } : {}),
  }));
}

/** A script's kept state, sealed under the run owner's automation key as its turns are. */
function ownerSeal(ownerSubject: string): ScriptSeal {
  return {
    async seal(text) {
      const sealed = await delegateClient().sealForSubject(ownerSubject, [text], 'automation');
      return sealed.ok ? sealed.val[0] : null;
    },
    async open(stored) {
      const opened = await delegateClient().openForSubject(ownerSubject, [stored]);
      return opened.ok ? (opened.val[0] ?? null) : null;
    },
  };
}

/**
 * A turn's detail, sealed for the row (turn-detail.ts): the content
 * fields as one `uenc1:` envelope under the run OWNER's automation key,
 * the structure beside it in the clear. A seal that fails is the
 * delegation lapsing mid-run: a transient, retried by the queue rather
 * than written around in the clear.
 */
async function sealedDetailJson(
  run: Pick<RunRow, 'ownerSubject'>,
  detail: Record<string, unknown>
): Promise<string> {
  const { clear, plaintext } = splitDetailForSealing(detail);
  if (plaintext === null) return JSON.stringify(clear);
  const sealed = await delegateClient().sealForSubject(run.ownerSubject, [plaintext], 'automation');
  if (!sealed.ok) {
    throw new TransientFailure(`turn detail could not be sealed: ${sealed.err.type}`);
  }
  return JSON.stringify({ ...clear, sealed: sealed.val[0] });
}

/**
 * Rows with their sealed content opened as the run's owner, in one
 * delegate call. An envelope that will not open is the owner's delegation
 * lapsing: transient — a run must never continue from a conversation it
 * cannot read.
 */
async function openDetails<T extends { detail: Json | null }>(
  run: Pick<RunRow, 'ownerSubject'>,
  rows: T[]
): Promise<T[]> {
  const envelopes = rows.map((row) => sealedDetailOf(row.detail));
  const stored = envelopes.flatMap((envelope) => (envelope === null ? [] : [envelope]));
  if (stored.length === 0) return rows;
  const opened = await delegateClient().openForSubject(run.ownerSubject, stored);
  if (!opened.ok) {
    throw new TransientFailure(`turn detail could not be opened: ${opened.err.type}`);
  }
  let next = 0;
  return rows.map((row, index) => {
    if (envelopes[index] === null) return row;
    const plaintext = opened.val[next] ?? null;
    next += 1;
    if (plaintext === null) {
      throw new TransientFailure('turn detail could not be opened: envelope did not open');
    }
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return { ...row, detail: mergeOpenedDetail(row.detail, plaintext, '') as Json };
  });
}
