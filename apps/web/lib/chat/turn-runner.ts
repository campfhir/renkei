/**
 * One turn of the chat: the model answers, calls tools, answers again,
 * until it stops calling tools or a limit says enough.
 *
 * Everything the loop touches is behind an interface — the model (any
 * LlmProvider, via streamOrComplete), the tools (an McpClient and the
 * local set), the rows (TurnStore), the live channel — so the loop is
 * tested against fakes and the same code runs for real. The loop itself
 * is deliberately plain:
 *
 *   stream the reply into the current assistant row, mirroring every
 *   event to the channel and flushing the row on a timer;
 *   if the reply ended with tool calls, run them — reads side by side,
 *   anything that acts alone and in order, and only once the owner has
 *   allowed it (below) — store the results as a user-role `tool_results`
 *   row, open a fresh assistant row, and go again;
 *   if the reply said nothing at all — no text, no tool call, just a
 *   thought — quietly ask the model to try again rather than finish on
 *   it, up to MAX_SILENT_RETRIES times, whatever stopped it;
 *   otherwise finish.
 *
 * What the loop decides at each of those steps — whether the next call may
 * go out, what a reply leads to, whether a failed call is tried again,
 * which tool calls are refused, asked about or run — is
 * turn-runner.model.ts's: the loop dispatches what happened and reads the
 * answer, and those rules are tested there, without the loop.
 *
 * Permission. A call that changes something — anything the catalog does
 * not vouch for as read-only — is not run until the person says so. The
 * runner writes the ask to the turn row (store.requestToolPermission,
 * which also raises the notification), announces it on the stream, and
 * waits: for the channel (the decision route, same process), for the row
 * (any replica, polled), for Stop, or for the clock. "Always" is the
 * person's standing answer for that tool name, kept in their preferences
 * by the route and honoured here for the rest of the turn; "deny" and a
 * timeout feed the model a refusal in place of a result, so it can say
 * so rather than pretend. The wait does not count against the turn's
 * wall clock — a person away from their desk is not the model being
 * slow — but has a budget of its own, permissionWaitMs, shared by every
 * ask in the turn.
 *
 * Cancel is checked between chunks (the channel aborts the in-flight
 * request) and between tool calls (the heartbeat reads the row, so a
 * cancel clicked on another replica lands within a flush interval).
 *
 * Shutdown (deps.suspendSignal, lib/shutdown.ts) is a third way out: the
 * process is going down, so the turn stops where it is — the in-flight
 * model call aborted, a tool round or a permission wait walked away
 * from — and marks its row suspended (store.suspendTurn) for another
 * process to pick up. Nothing is finished: the rows stay `running` and
 * `streaming`, which is exactly what a resume (turn-recovery.ts) reads
 * to work out where it was, and `input.resume` is how that resume hands
 * the loop its counters back. A crash marks nothing and leaves the same
 * rows behind, with a heartbeat that goes stale; the recovery sweep reads
 * that the same way, and the janitor is the backstop when no process is
 * there to resume it at all.
 */

import { isChartResultTool } from '@/lib/mockups/chart';
import {
  streamOrComplete,
  maskCredentialHeaders,
  wireRequestCauseOf,
  type LlmContentBlock,
  type LlmErrorKind,
  type LlmMessage,
  type LlmStreamEvent,
  type LlmToolDef,
  type LlmUsage,
  type ResolvedLlm,
  contextWindowOfLlm,
  fitMessages,
  transcriptBudgetChars,
} from '@renkei/agent-llm';
import type { LlmCallModel } from '@renkei/agents/runs';
import { isRecord } from '@renkei/guards';
import { randomUUID } from 'node:crypto';
import {
  ABORTED,
  activate,
  announceAssistant,
  appendNudgeRow,
  appendResultsRow,
  clip,
  dispatch,
  emit,
  endTurn,
  errorMessage,
  finalizeSuspended,
  flush,
  leave,
  openTurnRun,
  startNextAssistant,
  stopReason,
  untilAborted,
} from './turn-run';
import { secure } from '@/lib/logger';
import type { McpClient, McpToolResult } from '@renkei/mcp-client';
import { endsTurn, type LocalToolContext, type LocalToolSet } from './local-tools';
import { parseDigest, type ArtifactDigest } from './artifact-digest-input';
import { PROMPT_FILE_MAX_BYTES } from './attachments';
import type { TurnChannel } from './turn-events';
import type { AttachmentView, PendingToolPermission, ToolPermissionDecision } from './views';
import { toChatBlock } from './views';
import { referenceDiscoveries } from './tool-discovery';
import type { MessageStatus, MessageTiming, TurnStatus } from './views';
import {
  MAX_MODEL_CALL_RETRIES,
  MAX_SILENT_RETRIES,
  OUT_OF_TIME_ERROR,
  endingAfterFailedCall,
  modelCallTimeout,
  afterModelError,
  atItsTurn,
  beforeCall,
  permissionBudgetMs,
  refusalBeforeRound,
  refusalOfAnswer,
  refusalText,
  type AutoContinue,
  type Refusal,
  type TurnPermissions,
  type TurnResumeSeed,
} from './turn-runner.model';

// What the turn decides lives in turn-runner.model.ts; these were always
// imported from here.
export {
  MAX_SILENT_RETRIES,
  PERMISSION_BLOCKED_RESULT,
  PERMISSION_DENIED_RESULT,
  PERMISSION_TIMEOUT_RESULT,
  RESUMED_TURN_MIN_BUDGET_MS,
  TOOL_CALL_TRUNCATED_RESULT,
  previewOnlyResult,
} from './turn-runner.model';
export type { AutoContinue, TurnPermissions, TurnResumeSeed } from './turn-runner.model';

export interface TurnStore {
  /** Appends a row at the chat's next seq; returns its id, seq and time. */
  appendMessage(input: {
    role: 'user' | 'assistant';
    kind: 'assistant' | 'tool_results' | 'nudge';
    status: MessageStatus;
    blocks: LlmContentBlock[];
  }): Promise<{ id: string; seq: number; createdAt: Date }>;
  flushAssistant(
    id: string,
    blocks: LlmContentBlock[],
    patch: {
      status?: MessageStatus;
      stopReason?: string | null;
      usage?: LlmUsage | null;
      timing?: MessageTiming | null;
      error?: string | null;
    }
  ): Promise<void>;
  /**
   * Refreshes the turn's liveness; true when a cancel was requested.
   * `stage` is what the loop is doing right now ('model', 'tool:<name>'),
   * null between rounds — persisted so a turn that never comes back says
   * where it was stuck, not just that it stopped.
   */
  heartbeat(iterations: number, stage: string | null): Promise<boolean>;
  finishTurn(outcome: TurnOutcome): Promise<void>;
  /**
   * The turn is still running but this process is leaving it: marks the
   * row suspended (stage cleared, iterations kept) for a resuming process
   * to claim. The turn's status stays `running` — one running turn per
   * chat still holds, since the turn is not over.
   */
  suspendTurn(iterations: number): Promise<void>;
  /** `model` is what spent it when not the turn's own (a sub-agent's model); absent, the turn's. */
  recordUsage(usage: LlmUsage, model?: LlmCallModel | null, durationMs?: number): Promise<void>;
  /**
   * Keeps the files a tool round handed back, hung off the results row;
   * returns what was kept (an unconfigured store keeps nothing).
   */
  storeArtifacts(messageId: string, files: ArtifactFile[]): Promise<AttachmentView[]>;
  /**
   * Parks the turn behind this call: the ask goes on the turn row (where
   * a reload, a reconnect or another replica finds it) and out as a
   * notification for a person who is not looking. `input` is for the
   * notification's wording only; the row keeps the ids.
   */
  requestToolPermission(ask: PendingToolPermission & { input: unknown }): Promise<void>;
  /** The answer on the row for this ask, or null while it is still open. */
  readToolPermission(toolUseId: string): Promise<ToolPermissionDecision | null>;
  /** Nothing pending any more — answered, timed out, or the turn is over. */
  clearToolPermission(): Promise<void>;
}

/** A file a tool produced, as it came back in `_meta.renkeiDocuments`. */
export interface ArtifactFile {
  filename: string;
  mediaType: string;
  dataBase64: string;
  /** The summary and keywords the model gave with it (artifact-digest-input.ts), when it did. */
  digest?: ArtifactDigest | null;
}

export interface TurnOutcome {
  status: Exclude<TurnStatus, 'running'>;
  error: string | null;
  iterations: number;
  inputTokens: number;
  outputTokens: number;
}

/**
 * The loop left the turn running for another process (deps.suspendSignal
 * fired): its row is marked suspended, not finished, and the counters
 * here are what it had reached. Never passed to finishTurn.
 */
export interface SuspendedTurn {
  status: 'suspended';
  error: null;
  iterations: number;
  inputTokens: number;
  outputTokens: number;
}

export type TurnRunResult = TurnOutcome | SuspendedTurn;

export interface TurnLimits {
  wallClockMs: number;
  maxIterations: number;
  flushMs: number;
  toolTimeoutMs: number;
  /**
   * How many read-only tool calls of one round run at once. A reply that
   * searches three ways at once waits for the slowest search, not the sum;
   * calls that act never share a slot, except several calls of a tool
   * declared concurrent (sub-agents), which share one under the same
   * width (see toolGroups).
   */
  toolConcurrency: number;
  /** Tool results longer than this are clipped before they reach the model. */
  toolResultMaxChars: number;
  attachmentMaxBlocks: number;
  attachmentMaxBase64Chars: number;
  /**
   * How long, in total across the turn, the runner waits for the person
   * to allow or deny the calls that need asking. Not part of wallClockMs
   * (the wait is theirs, not the model's); an ask still open when this
   * runs out is answered 'timeout' and the model told the call was not
   * made.
   */
  permissionWaitMs: number;
  /** How often the row is re-read for an answer from another replica. */
  permissionPollMs: number;
}

export const DEFAULT_TURN_LIMITS: TurnLimits = {
  wallClockMs: 10 * 60_000,
  maxIterations: 25,
  flushMs: 250,
  toolTimeoutMs: 120_000,
  toolConcurrency: 4,
  toolResultMaxChars: 60_000,
  attachmentMaxBlocks: 2,
  attachmentMaxBase64Chars: 6_000_000,
  permissionWaitMs: 60 * 60_000,
  permissionPollMs: 2_000,
};

/** What the runner tells the model in its own place when this happens. */
export const SILENT_REPLY_NUDGE =
  'Your last reply stopped without saying anything to the person or calling a tool — it only got as far as thinking. Answer them directly now.';

export interface TurnRunnerDeps {
  llm: ResolvedLlm;
  tools: LlmToolDef[];
  mcp: McpClient | null;
  localTools: LocalToolSet;
  localContext: LocalToolContext;
  /**
   * Tool names that only read (the catalog's `kind`, a local tool's
   * `readOnly`). Only these may run beside each other; a name absent here
   * is taken to act, and runs alone. Omitted means every call runs alone.
   */
  readOnlyTools?: ReadonlySet<string>;
  /**
   * Tool names that act but whose calls in one round do not depend on
   * each other (a local tool's `concurrent`: code_delegate). Consecutive
   * calls of these run beside each other, each asked for first as any
   * acting call is. Omitted means none.
   */
  concurrentTools?: ReadonlySet<string>;
  /**
   * The MCP Apps widget each tool's result renders as, by tool name
   * (tool-surface.ts's `ChatToolSurface.widgetResourceUris`). A call whose
   * name is a key here has its outcome's `structuredContent` and this
   * resourceUri stamped onto its tool_result block, so the thread renders
   * the card instead of the result's raw text. Omitted means no tool has
   * one — every result renders as plain text.
   */
  widgetResourceUris?: ReadonlyMap<string, string>;
  /**
   * Tools the chat has enabled but does not offer up front (tool-surface.ts's
   * `discoverable`). A call the model makes to one of these by name — from
   * memory of an earlier turn, its schema absent from this request — puts the
   * tool in the active set, so the reply that follows has its schema.
   */
  discoverableTools?: LlmToolDef[];
  /** See TurnPermissions; omitted means no call ever asks. */
  permissions?: TurnPermissions;
  /** See AutoContinue; omitted means a reply without tool calls ends the turn. */
  autoContinue?: AutoContinue;
  /**
   * Fires when this process is shutting down (lib/shutdown.ts). The loop
   * then suspends the turn rather than finishing it — see the module doc.
   * Omitted, the turn only ever ends by finishing, canceling or crashing.
   */
  suspendSignal?: AbortSignal;
  /**
   * Called when the provider says the prompt did not fit the context window,
   * before anything has streamed: compacts the chat and returns the rebuilt
   * history and system prompt for one more try, or null when there was
   * nothing to fold (the turn then fails with the overflow). The turn's own
   * rows since the history was built are kept by the runner.
   */
  recoverFromContextOverflow?: () => Promise<{ history: LlmMessage[]; system: string } | null>;
  channel: TurnChannel;
  store: TurnStore;
  now?: () => number;
  limits?: Partial<TurnLimits>;
  /**
   * The turn's logger. Its messages name the person and the chat as
   * `{actor}` and `"{chat}"` (docs/logging.md), so the caller's logger
   * must always set `actor` and `chat`, with the turn's other ids beside
   * them. `level` defaults to 'warn'. 'debug' is for the tool-call
   * attempt/outcome trace — routine, not a warning, but real evidence of
   * what the chat actually did, kept for whoever turns the log level down
   * to answer "did it even try?" after the fact.
   */
  log?: (
    message: string,
    fields: Record<string, unknown>,
    level?: 'debug' | 'info' | 'warn' | 'error'
  ) => void;
}

/**
 * A step the turn takes before the model speaks — a code space's
 * clone — shown and kept exactly like a tool call the model made: a
 * tool_use block the runner writes, the pending state while it runs,
 * its result row, and a fresh assistant row for the reply after it.
 * The model sees the pair in its history like any other round.
 */
export interface PreludeStep {
  name: string;
  input: Record<string, unknown>;
  run: () => Promise<McpToolResult>;
}

export interface TurnInput {
  turnId: string;
  assistantMessage: { id: string; seq: number; createdAt: Date };
  system: string;
  history: LlmMessage[];
  thinkingBudget: number | null;
  prelude?: PreludeStep[];
  /** Present when this is a resumed turn — see TurnResumeSeed. */
  resume?: TurnResumeSeed;
}

const IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const EXTENSION_BY_MEDIA_TYPE: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/svg+xml': '.svg',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/tiff': '.tiff',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'text/tab-separated-values': '.tsv',
  'text/markdown': '.md',
  'text/html': '.html',
  'application/json': '.json',
  'application/xml': '.xml',
  'application/yaml': '.yaml',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
};

/** One well-formed entry of a tool's `_meta.renkeiDocuments`. */
interface MetaDocument {
  /** The entry as the tool sent it, for the fields only one reader wants (the digest). */
  entry: Record<string, unknown>;
  mediaType: string;
  dataBase64: string;
  title: string | null;
}

/**
 * The files a tool handed back in `_meta.renkeiDocuments`: every entry with
 * a media type and some data, in the tool's order; anything else skipped.
 */
function documentsOfMeta(meta: Record<string, unknown>): MetaDocument[] {
  const raw = meta.renkeiDocuments;
  if (!Array.isArray(raw)) return [];
  const out: MetaDocument[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const { mediaType, dataBase64, title } = entry;
    if (typeof mediaType !== 'string' || typeof dataBase64 !== 'string' || !dataBase64) continue;
    out.push({ entry, mediaType, dataBase64, title: typeof title === 'string' ? title : null });
  }
  return out;
}

/**
 * Every file a tool handed back in `_meta.renkeiDocuments`, for keeping —
 * unlike `attachmentBlocksOfMeta`, which picks what the model gets to see
 * under the turn's budget. A file without a title is named after the tool.
 */
export function artifactsOfMeta(
  meta: Record<string, unknown>,
  toolName: string,
  ordinal: number
): ArtifactFile[] {
  return documentsOfMeta(meta).map((document, index) => {
    const title = document.title?.trim() ? document.title : null;
    const extension = EXTENSION_BY_MEDIA_TYPE[document.mediaType] ?? '';
    return {
      filename: title ?? `${toolName}-${ordinal}-${index + 1}${extension}`,
      mediaType: document.mediaType,
      dataBase64: document.dataBase64,
      digest: parseDigest(document.entry),
    };
  });
}

/**
 * Tool schemas a discovery tool (tool-discovery.ts's find_tools) handed
 * back via `_meta.discoveredTools` — new tools the model may call for the
 * rest of this turn, folded into the active tool set below rather than
 * offered on every turn from the start.
 */
export function discoveredToolsOfMeta(meta: Record<string, unknown>): LlmToolDef[] {
  const raw = meta.discoveredTools;
  if (!Array.isArray(raw)) return [];
  const out: LlmToolDef[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const { name, description, inputSchema } = entry;
    if (typeof name !== 'string' || typeof description !== 'string') continue;
    if (!isRecord(inputSchema)) continue;
    out.push({ name, description, inputSchema: { ...inputSchema } });
  }
  return out;
}

/**
 * Document/image blocks a tool handed back in `_meta.renkeiDocuments` —
 * the agents engine's rule, under the chat's smaller budget. A tool that
 * sets `renkeiDocumentsShown: false` keeps its files (artifactsOfMeta
 * still sees them) without the model reading them back: the file the
 * model itself just wrote is the case, and re-reading it on every later
 * turn would be tokens for nothing.
 */
export function attachmentBlocksOfMeta(
  meta: Record<string, unknown>,
  budget: { blocks: number; base64Chars: number },
  limits: TurnLimits
): LlmContentBlock[] {
  if (meta.renkeiDocumentsShown === false) return [];
  const out: LlmContentBlock[] = [];
  for (const { mediaType, dataBase64, title } of documentsOfMeta(meta)) {
    if (Buffer.byteLength(dataBase64, 'base64') > PROMPT_FILE_MAX_BYTES) continue;
    if (budget.blocks >= limits.attachmentMaxBlocks) break;
    if (budget.base64Chars + dataBase64.length > limits.attachmentMaxBase64Chars) continue;
    if (mediaType === 'application/pdf') {
      out.push({ type: 'document', mediaType, dataBase64, ...(title ? { title } : {}) });
    } else if (IMAGE_MEDIA_TYPES.has(mediaType)) {
      out.push({ type: 'image', mediaType, dataBase64 });
    } else {
      continue;
    }
    budget.blocks += 1;
    budget.base64Chars += dataBase64.length;
  }
  return out;
}

/**
 * The order a round's tool calls run in: each inner array runs at once,
 * the arrays one after another. Consecutive read-only calls share an
 * array, cut at `width`; so do consecutive calls the caller says are
 * independent of each other though they act (`isConcurrent`: several
 * sub-agents started in one reply), in an array of their own kind, never
 * mixed with the reads around them. Every other call — anything that
 * acts, or that the caller could not vouch for — gets an array of its
 * own, so its effect is complete before the next call that might read
 * it. The
 * model's order is kept within and across arrays, so results can be
 * assembled in the order the calls were made whatever order they finish.
 */
export function toolGroups<T>(
  uses: readonly T[],
  isReadOnly: (use: T) => boolean,
  width: number,
  isConcurrent: (use: T) => boolean = () => false
): T[][] {
  const groups: T[][] = [];
  let run: T[] = [];
  let runKind: 'read' | 'concurrent' | null = null;
  const flush = () => {
    if (run.length > 0) groups.push(run);
    run = [];
    runKind = null;
  };
  for (const use of uses) {
    const kind =
      width <= 1 ? null : isReadOnly(use) ? 'read' : isConcurrent(use) ? 'concurrent' : null;
    if (kind === null) {
      flush();
      groups.push([use]);
      continue;
    }
    if (kind !== runKind || run.length >= width) flush();
    run.push(use);
    runKind = kind;
  }
  flush();
  return groups;
}

export function textOfResult(result: McpToolResult): string {
  return result.content
    .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
    .join('\n');
}

export function friendlyLlmError(kind: LlmErrorKind): string {
  switch (kind) {
    case 'auth':
      return "The organization's model key was rejected. An administrator can check it under Bot models.";
    case 'rate_limit':
      return 'The model provider is rate-limiting requests. Try again in a moment.';
    case 'overloaded':
      return 'The model provider is overloaded right now. Try again in a moment.';
    case 'invalid_request':
      return 'The model rejected the request. If this keeps happening with one model, try another.';
    case 'context_length':
      return "This conversation is too long for the model's context window, and there was not enough older history to fold. Start a new chat, or pick a model with a larger window.";
    case 'timeout':
      return 'The model took too long to answer.';
    case 'network':
      return 'The model provider could not be reached.';
    case 'aborted':
      return 'Stopped.';
    default:
      return 'The model provider returned an error.';
  }
}

/** The runner gave up waiting on a local tool — see raceTimeout. */
class LocalToolTimeout extends Error {
  constructor(
    public readonly tool: string,
    public readonly ms: number
  ) {
    super(`local tool ${tool} timed out after ${ms}ms`);
  }
}

/** What the model is told when the runner stopped waiting on a call. */
export function localToolTimedOutResult(tool: string, ms: number): string {
  return `${tool} did not answer within ${Math.round(ms / 1000)}s and the reply stopped waiting for it; whatever it was doing may still be running or may have finished unseen. Check the result before repeating the call, and for a long command pass a timeoutSeconds that covers it.`;
}

/**
 * Bounds a promise that has no cancellation of its own (a local tool's
 * `execute`, unlike an MCP call, carries no AbortSignal). The loser keeps
 * running orphaned in the background — nothing here can stop it — but the
 * turn is no longer held hostage to it, and the rejection is a real error
 * the caller's own catch logs, not a heartbeat that quietly outlives it.
 */
function raceTimeout<T>(promise: Promise<T>, tool: string, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new LocalToolTimeout(tool, ms)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/**
 * Whether a tool_use block's raw streamed JSON never finished — non-empty
 * text that does not parse. The accumulator (stream-accumulator.ts)
 * already resolves this the lenient way, to `{}`, for a call that
 * genuinely completed with no arguments and for one whose stream was cut
 * alike; this is the one place that tells the two apart, from the raw
 * text `mirror` kept as input_json_delta events arrived (see its
 * `partialJson` doc below).
 */
function isTruncatedToolInput(raw: string | undefined): boolean {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return false;
  try {
    JSON.parse(trimmed);
    return false;
  } catch {
    return true;
  }
}

/** A mirrored block's raw streamed args, if it is a tool_use block at all. */
function mirroredPartialJson(block: LlmContentBlock | undefined): string | undefined {
  return block?.type === 'tool_use' ? block.partialJson : undefined;
}

function argsOf(input: unknown): Record<string, unknown> {
  return isRecord(input) ? { ...input } : {};
}

export async function runChatTurn(deps: TurnRunnerDeps, input: TurnInput): Promise<TurnRunResult> {
  const limits: TurnLimits = { ...DEFAULT_TURN_LIMITS, ...deps.limits };
  const run = openTurnRun(deps, input, limits);

  /**
   * Park the turn behind one call and wait for the answer. Resolves with
   * the person's decision, 'timeout' when the turn's wait budget runs out
   * first, or 'canceled' when Stop arrives meanwhile (the caller then
   * ends the turn the way any cancel between calls does). The wall clock
   * is paused for exactly the time waited.
   */
  const askPermission = async (
    use: Extract<LlmContentBlock, { type: 'tool_use' }>
  ): Promise<ToolPermissionDecision | 'timeout' | 'canceled' | 'suspended'> => {
    const ask: PendingToolPermission = {
      toolUseId: use.id,
      messageId: run.assistant.id,
      name: use.name,
      requestedAt: new Date(run.now()).toISOString(),
      ...(run.locked.has(use.name) ? { locked: true } : {}),
    };
    run.stage = `permission:${use.name}`;
    await run.deps.store.requestToolPermission({ ...ask, input: use.input });
    emit(run, { type: 'tool_permission_request', turnId: input.turnId, permission: ask });
    const startedAt = run.now();
    const budget = permissionBudgetMs(run.turn);
    const answer = await new Promise<ToolPermissionDecision | 'timeout' | 'canceled' | 'suspended'>(
      (resolve) => {
        let settled = false;
        let cleanup = () => {};
        const finish = (
          decision: ToolPermissionDecision | 'timeout' | 'canceled' | 'suspended'
        ) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(decision);
        };
        const unsubscribe = run.deps.channel.onToolPermission((answered) => {
          if (answered.toolUseId === use.id) finish(answered.decision);
        });
        const timer = setTimeout(() => finish('timeout'), budget);
        const poll = setInterval(() => {
          void run.deps.store
            .readToolPermission(use.id)
            .then((decision) => {
              if (decision) finish(decision);
            })
            .catch(() => {
              // A failed read is retried on the next tick; the channel
              // and the clock still end the wait.
            });
        }, run.limits.permissionPollMs);
        const onStop = () => finish(stopReason(run) ?? 'canceled');
        cleanup = () => {
          unsubscribe();
          clearTimeout(timer);
          clearInterval(poll);
          run.signal.removeEventListener('abort', onStop);
        };
        // Registered last: a stop already under way ends the wait at once.
        if (run.signal.aborted) onStop();
        else run.signal.addEventListener('abort', onStop, { once: true });
      }
    );
    const waitedMs = run.now() - startedAt;
    run.stage = null;
    // Suspended: the ask stays on the row as it is — the resume answers
    // the call as interrupted and clears it — and nothing is announced.
    if (answer === 'suspended') return answer;
    dispatch(run, { type: 'permissionAnswered', name: use.name, answer, waitedMs });
    try {
      await run.deps.store.clearToolPermission();
    } catch (error) {
      run.log(
        'the answered ask in {actor}\'s chat "{chat}" was not cleared from the turn; a reload may still show it until the turn ends: {error}',
        { error: errorMessage(error) }
      );
    }
    if (answer !== 'canceled') {
      emit(run, {
        type: 'tool_permission_decided',
        turnId: input.turnId,
        toolUseId: use.id,
        decision: answer,
      });
    }
    return answer;
  };

  announceAssistant(run);

  try {
    for (const step of input.prelude ?? []) {
      const stop = stopReason(run);
      if (stop) return await leave(run, stop);
      const use: LlmContentBlock = {
        type: 'tool_use',
        id: `prelude_${randomUUID()}`,
        name: step.name,
        input: step.input,
      };
      run.blocks = [use];
      emit(run, {
        type: 'block_start',
        messageId: run.assistant.id,
        index: 0,
        block: toChatBlock(use),
      });
      emit(run, {
        type: 'block_stop',
        messageId: run.assistant.id,
        index: 0,
        block: toChatBlock(use),
      });
      await flush(run, { status: 'complete', stopReason: 'tool_use', usage: null, error: null });
      emit(run, {
        type: 'message_end',
        messageId: run.assistant.id,
        status: 'complete',
        stopReason: 'tool_use',
        usage: null,
        error: null,
      });
      run.messages.push({ role: 'assistant', content: [use] });
      emit(run, {
        type: 'tool_call_start',
        messageId: run.assistant.id,
        toolUseId: use.id,
        name: use.name,
      });
      const stepStartedAt = run.now();
      let outcome: McpToolResult;
      try {
        const raced = await untilAborted(step.run(), run.signal);
        // The step's tool_use is on the row without a result: the resume
        // answers it as interrupted and runs the step again if it must.
        if (raced === ABORTED) return await leave(run, stopReason(run) ?? 'canceled');
        outcome = raced;
      } catch (error) {
        outcome = {
          content: [{ type: 'text', text: errorMessage(error) }],
          isError: true,
          meta: {},
        };
      }
      const text = textOfResult(outcome);
      await appendResultsRow(
        run,
        [
          {
            type: 'tool_result',
            toolUseId: use.id,
            content: clip(
              text || (outcome.isError ? 'The step failed.' : '(no output)'),
              run.limits.toolResultMaxChars
            ),
            ...(outcome.isError ? { isError: true } : {}),
            durationMs: run.now() - stepStartedAt,
          },
        ],
        []
      );
      await startNextAssistant(run);
    }

    for (;;) {
      const stop = stopReason(run);
      if (stop) return await leave(run, stop);
      const may = beforeCall(run.turn, run.now());
      if (!may.go) return await endTurn(run, may.status, may.error, may.status);
      dispatch(run, { type: 'callStarted' });

      // When the first block of this call opened: the wait before it is
      // the prefill-and-thinking pause the person sat through, kept on
      // the row apart from the call's whole duration.
      let firstTokenAt: number | null = null;
      // A block's final form (tool input parsed) is what the accumulator
      // holds; mirror it to the view on block_stop.
      const mirror = (event: LlmStreamEvent) => {
        switch (event.type) {
          case 'block_start':
            if (firstTokenAt === null) firstTokenAt = run.now();
            run.blocks[event.index] = { ...event.block };
            emit(run, {
              type: 'block_start',
              messageId: run.assistant.id,
              index: event.index,
              block: toChatBlock(event.block),
            });
            break;
          case 'text_delta': {
            const block = run.blocks[event.index];
            if (block?.type === 'text')
              run.blocks[event.index] = { type: 'text', text: block.text + event.text };
            emit(run, {
              type: 'text_delta',
              messageId: run.assistant.id,
              index: event.index,
              text: event.text,
            });
            break;
          }
          case 'thinking_delta': {
            const block = run.blocks[event.index];
            if (block?.type === 'thinking') {
              run.blocks[event.index] = { ...block, thinking: block.thinking + event.thinking };
            }
            emit(run, {
              type: 'thinking_delta',
              messageId: run.assistant.id,
              index: event.index,
              thinking: event.thinking,
            });
            break;
          }
          case 'signature_delta': {
            const block = run.blocks[event.index];
            if (block?.type === 'thinking') {
              run.blocks[event.index] = {
                ...block,
                signature: (block.signature ?? '') + event.signature,
              };
            }
            break;
          }
          case 'input_json_delta': {
            // Kept on the block itself, not just mirrored to the channel:
            // if the request ends (timeout, error, cancel) before this
            // block's own block_stop, `blocks` below is what gets
            // persisted, and it would otherwise still be the `{}`
            // placeholder block_start opened with — see LlmContentBlock's
            // `partialJson` doc. A normal finish replaces the whole block
            // from the assembled reply (below), which never carries this,
            // so it never lingers on a call that actually completed.
            const block = run.blocks[event.index];
            if (block?.type === 'tool_use') {
              run.blocks[event.index] = {
                ...block,
                partialJson: (block.partialJson ?? '') + event.partialJson,
              };
            }
            emit(run, {
              type: 'input_json_delta',
              messageId: run.assistant.id,
              index: event.index,
              partialJson: event.partialJson,
            });
            break;
          }
          case 'block_stop':
            // The parsed input arrives with the assembled response below;
            // the view learns it there.
            break;
          default:
            break;
        }
        run.dirty = true;
      };

      run.stage = 'model';
      // One turn can outgrow the model on its own — a dozen long reads in
      // a row — and the chat's compaction only folds between turns. What
      // is sent is fitted to the model's window (again after an overflow
      // recovery swaps the history in); what is kept is untouched.
      const fitted = () =>
        fitMessages(
          run.deferredTools ? referenceDiscoveries(run.messages, run.deferredTools) : run.messages,
          transcriptBudgetChars({
            contextWindowTokens: contextWindowOfLlm(run.deps.llm),
            maxOutputTokens: run.deps.llm.maxOutputTokens + (input.thinkingBudget ?? 0),
            fixedChars: run.system.length + JSON.stringify(run.activeTools).length,
          })
        ).messages;
      // Assigned unconditionally on every loop entry below, before any
      // break — never read until after that first assignment has run.
      let result!: Awaited<ReturnType<typeof streamOrComplete>>;
      const callStartedAt = run.now();
      // Counted apart from context recoveries: a fold and a fresh
      // connection answer different failures, and one must not spend the
      // other's budget.
      let networkRetries = 0;
      // Whether the call's timeout was the turn's own time left — see
      // modelCallTimeout — read again for every attempt.
      let budgetBound = false;
      for (;;) {
        const timeout = modelCallTimeout(run.turn, run.now());
        budgetBound = timeout.budgetBound;
        // Stop and shutdown abort the call through the turn's own signal;
        // which of the two it was is read off stopReason once it has failed.
        result = await streamOrComplete(
          run.deps.llm.provider,
          {
            system: run.system,
            messages: fitted(),
            tools: run.requestTools,
            ...(run.requestTools.length > 0 ? { toolChoice: 'auto' as const } : {}),
            maxTokens: run.deps.llm.maxOutputTokens,
            ...(run.deps.llm.temperature !== undefined
              ? { temperature: run.deps.llm.temperature }
              : {}),
            ...(input.thinkingBudget ? { thinking: { budgetTokens: input.thinkingBudget } } : {}),
            promptCache: true,
            timeoutMs: timeout.ms,
          },
          { onEvent: mirror, signal: run.signal }
        );
        if (result.ok) break;
        const recover = run.deps.recoverFromContextOverflow;
        const next = afterModelError(run.turn, {
          kind: result.err.type,
          stopped: stopReason(run) !== null,
          // blocks is still whatever startNextAssistant left it as unless
          // something of this attempt reached the channel.
          streamed: run.blocks.length > 0,
          canRecoverContext: recover !== undefined,
          networkRetries,
        });
        if (next === 'give-up') break;
        if (next === 'recover-context') {
          // The history outgrew the model's window (a model with no recorded
          // window, or an estimate that ran short): fold the older part and
          // ask again rather than failing the person's turn.
          dispatch(run, { type: 'contextRecoveryStarted' });
          const recovered = await recover?.();
          // Nothing worth folding: the overflow stands.
          if (!recovered) break;
          run.messages.splice(0, run.historyLength, ...recovered.history);
          run.historyLength = recovered.history.length;
          run.system = recovered.system;
          run.log(
            '{actor}\'s chat "{chat}" outgrew the model\'s context window; its older messages were folded and the model asked again',
            {},
            'info'
          );
          continue;
        }
        // One more try on a fresh connection before this counts as a real
        // failure (MAX_MODEL_CALL_RETRIES says why).
        networkRetries += 1;
        run.log(
          'the model call for {actor}\'s chat "{chat}" failed ({kind}) before any output; trying again on a fresh connection ({attempt} of {max}): {error}',
          {
            attempt: networkRetries,
            max: MAX_MODEL_CALL_RETRIES,
            kind: result.err.type,
            error: result.err.message ?? '',
          }
        );
      }
      run.stage = null;
      // A retry on a fresh connection counts too: this is what the person
      // waited for the reply, not what the provider took once reached.
      const timing: MessageTiming = {
        durationMs: run.now() - callStartedAt,
        firstTokenMs: firstTokenAt === null ? null : firstTokenAt - callStartedAt,
      };

      if (!result.ok) {
        // A call cut short by shutdown: the half-streamed row stays as it
        // is; the resume resets it and asks the model again.
        const stop = stopReason(run);
        if (stop || result.err.type === 'aborted') return await leave(run, stop ?? 'canceled');
        if (endingAfterFailedCall(result.err.type, budgetBound) === 'interrupted') {
          run.log(
            'the model was still answering {actor} in chat "{chat}" when the turn ran out of time; the reply was stopped there',
            { kind: result.err.type }
          );
          return await endTurn(run, 'interrupted', OUT_OF_TIME_ERROR, 'interrupted');
        }
        const cause = wireRequestCauseOf(result.err.cause);
        run.log(
          'the model could not answer {actor} in chat "{chat}" ({kind}); the reply failed: {error}',
          {
            kind: result.err.type,
            error: result.err.message ?? '',
            // Plain text, unclipped — see wireRequestCauseOf's doc: no
            // credential lives in the URL or body, and the logging
            // pipeline already handles an oversized value. `headers`
            // alone is masked, since it's the one part of this that
            // does carry one (authorization / api-key).
            ...(cause
              ? {
                  url: cause.url,
                  headers: maskCredentialHeaders(cause.headers, secure),
                  request: JSON.stringify(cause.request),
                }
              : {}),
          },
          'error'
        );
        return await endTurn(run, 'failed', friendlyLlmError(result.err.type), 'failed');
      }

      const reply = result.val;
      run.totals.inputTokens += reply.usage.inputTokens;
      run.totals.outputTokens += reply.usage.outputTokens;
      await run.deps.store.recordUsage(reply.usage, undefined, timing.durationMs);
      // The mirror's own blocks, one last time before they are replaced
      // below — its `partialJson` is the raw text `mirror` saw stream in
      // for each tool_use block, which is how a call cut off mid-argument
      // (ran out of output room) is told apart from one that legitimately
      // took no arguments: both parse to the assembled reply's `{}`, but
      // only the cut-off one fails to parse here. See `truncatedToolIds`.
      const streamedBlocks = run.blocks;
      // The assembled response is canonical: tool input parsed, nothing
      // the mirror might have missed.
      run.blocks = reply.content;
      const truncatedToolIds = new Set(
        reply.content
          .filter(
            (block, index): block is Extract<LlmContentBlock, { type: 'tool_use' }> =>
              block.type === 'tool_use' &&
              isTruncatedToolInput(mirroredPartialJson(streamedBlocks[index]))
          )
          .map((block) => block.id)
      );
      reply.content.forEach((block, index) => {
        if (block.type === 'tool_use') {
          emit(run, {
            type: 'block_stop',
            messageId: run.assistant.id,
            index,
            block: toChatBlock(block),
          });
        } else {
          emit(run, { type: 'block_stop', messageId: run.assistant.id, index });
        }
      });
      await flush(run, {
        status: 'complete',
        stopReason: reply.stopReason,
        usage: reply.usage,
        timing,
        error: null,
      });
      emit(run, {
        type: 'message_end',
        messageId: run.assistant.id,
        status: 'complete',
        stopReason: reply.stopReason,
        usage: reply.usage,
        timing,
        error: null,
      });
      run.messages.push({ role: 'assistant', content: reply.content });

      const toolUses = reply.content.filter(
        (block): block is Extract<LlmContentBlock, { type: 'tool_use' }> =>
          block.type === 'tool_use'
      );
      // What the reply leads to (turn-runner.model.ts): asked again for
      // having said nothing, nudged on in Auto mode, the turn finished, or
      // its tool calls run.
      dispatch(run, { type: 'replied', content: reply.content });
      if (run.turn.next === 'silent-retry') {
        run.log(
          'the model\'s reply in {actor}\'s chat "{chat}" only thought and said nothing; it was asked again ({count} of {max})',
          { count: run.turn.silentRetries, max: MAX_SILENT_RETRIES }
        );
        await appendNudgeRow(run, SILENT_REPLY_NUDGE);
        await startNextAssistant(run);
        continue;
      }
      if (run.turn.next === 'nudge' && run.deps.autoContinue) {
        run.log(
          'the model in {actor}\'s chat "{chat}" stopped in Auto mode with work handed off and the task not marked done; it was told to carry on ({count} of {max})',
          { count: run.turn.continues, max: run.deps.autoContinue.maxContinues },
          'info'
        );
        await appendNudgeRow(run, run.deps.autoContinue.nudge);
        await startNextAssistant(run);
        continue;
      }
      if (run.turn.next === 'complete') return await endTurn(run, 'completed', null, null);

      // A call to a tool the chat has enabled but did not offer this turn
      // is the model remembering it from a turn before, schema and all —
      // it gets the real schema from the next request on, so a retry after
      // a type mismatch is made against it rather than from memory again.
      for (const use of toolUses) {
        const discoverable = run.discoverableByName.get(use.name);
        if (discoverable) activate(run, discoverable);
      }

      // Tool round. Calls that only read run side by side: a reply that
      // searches knowledge three ways is the common case, and each search
      // is an embedding call, a query and a live access check that none
      // of the others waits on. Anything that acts runs alone and in
      // order, like the engine — its effect may be what the next call
      // reads. Results are assembled in the model's order whatever order
      // the calls finish in, and the attachment budget is spent in that
      // order too, so the transcript reads the same as when they ran one
      // by one.
      const results: LlmContentBlock[] = [];
      const attachments: LlmContentBlock[] = [];
      const produced: ArtifactFile[] = [];
      // Calls the person did not allow, or whose own arguments never
      // finished streaming: answered with a refusal, never run.
      const refused = new Map<string, Refusal>();
      // A call that suspends the chat (chat_task_wait, tasks/wake.ts): the
      // round's results are written, then the turn ends as a reply would.
      let endTurnAfterRound = false;
      for (const use of toolUses) {
        const refusal = refusalBeforeRound(run.turn, use.name, truncatedToolIds.has(use.id));
        if (refusal) refused.set(use.id, refusal);
      }
      const runTool = async (use: (typeof toolUses)[number]): Promise<McpToolResult> => {
        const refusal = refused.get(use.id);
        if (refusal) {
          run.log(
            '{tool} was not run in {actor}\'s chat "{chat}" ({reason}); the model was told why',
            {
              tool: use.name,
              toolUseId: use.id,
              reason: refusal,
            },
            'debug'
          );
          return {
            content: [
              {
                type: 'text',
                text: refusalText(run.turn, refusal, use.name),
              },
            ],
            isError: true,
            meta: {},
          };
        }
        // A record that the call actually happened, whatever comes of it —
        // the transcript alone cannot answer "did it even try?" once a
        // reply is interrupted or its stored blocks lose the arguments
        // (see the LlmContentBlock.partialJson doc); this always can, at
        // the cost of turning the chat's own log level down to see it.
        run.log(
          'the model called {tool} in {actor}\'s chat "{chat}"',
          {
            tool: use.name,
            toolUseId: use.id,
            local: run.deps.localTools.has(use.name),
            input: JSON.stringify(use.input ?? {}),
          },
          'debug'
        );
        const logOutcome = (outcome: McpToolResult) => {
          // An MCP tool's error is logged where it ran (usage-tracking.ts);
          // a local tool's has no other line.
          const localError = outcome.isError === true && run.deps.localTools.has(use.name);
          run.log(
            localError
              ? '{tool} failed in {actor}\'s chat "{chat}"; the model was told: {result}'
              : '{tool} answered in {actor}\'s chat "{chat}"',
            {
              tool: use.name,
              toolUseId: use.id,
              isError: outcome.isError === true,
              result: localError ? textOfResult(outcome).slice(0, 300) : textOfResult(outcome),
            },
            localError ? 'warn' : 'debug'
          );
          return outcome;
        };
        try {
          if (run.deps.localTools.has(use.name)) {
            // Unlike an MCP call, a local tool has no AbortSignal of its own —
            // it is an in-process await with nothing to cancel it. Race it
            // against a budget so a local tool that never settles can't hold
            // the turn (and its heartbeat) open forever; the orphaned call
            // keeps running, but the loop moves on. Most tools share the
            // turn's own default; one that runs a bounded loop of its own
            // (a sub-agent) declares a longer budget so this race does not
            // fire — and orphan it — while it is still legitimately working.
            return logOutcome(
              await raceTimeout(
                run.deps.localTools.run(use.name, use.input, {
                  ...run.deps.localContext,
                  toolUseId: use.id,
                  signal: run.signal,
                  // A sub-agent (code_delegate) spends its own model calls
                  // through this sink rather than the loop above, so its
                  // usage never reaches `totals` on its own — fold it in
                  // here, once, so the turn's outcome (and chat_turns) count
                  // what delegation actually cost.
                  recordUsage: run.deps.localContext.recordUsage
                    ? async (usage: LlmUsage, model?: LlmCallModel | null) => {
                        run.totals.inputTokens += usage.inputTokens;
                        run.totals.outputTokens += usage.outputTokens;
                        await run.deps.localContext.recordUsage!(usage, model);
                      }
                    : undefined,
                }),
                use.name,
                run.deps.localTools.timeoutMsFor(use.name) ?? run.limits.toolTimeoutMs
              )
            );
          }
          if (run.deps.mcp) {
            return logOutcome(
              await run.deps.mcp.callTool(
                use.name,
                argsOf(use.input),
                run.limits.toolTimeoutMs,
                run.signal
              )
            );
          }
          return logOutcome({
            content: [
              { type: 'text', text: `The tool ${use.name} is not available in this chat.` },
            ],
            isError: true,
            meta: {},
          });
        } catch (error) {
          run.log(
            '{tool} could not be run in {actor}\'s chat "{chat}"; the model was told it failed: {error}',
            { tool: use.name, error: errorMessage(error) }
          );
          return {
            content: [
              {
                type: 'text',
                text:
                  error instanceof LocalToolTimeout
                    ? localToolTimedOutResult(error.tool, error.ms)
                    : 'The tool could not be reached.',
              },
            ],
            isError: true,
            meta: {},
          };
        }
      };
      const groups = toolGroups(
        toolUses,
        (use) => run.readOnlyTools.has(use.name),
        run.limits.toolConcurrency,
        (use) => run.concurrentTools.has(use.name)
      );
      for (const group of groups) {
        if (stopReason(run)) break;
        // A call that acts is alone in its group (toolGroups) unless it is
        // one of several concurrent ones (sub-agents), which are asked for
        // one after another — all before the group's calls are announced
        // as running, since a refused one never runs.
        let canceledWhileAsking = false;
        for (const use of group) {
          if (refused.has(use.id)) continue;
          const verdict = atItsTurn(run.turn, use.name);
          if (verdict === 'blocked') refused.set(use.id, 'blocked');
          if (verdict !== 'ask') continue;
          const answer = await askPermission(use);
          if (answer === 'suspended') return await finalizeSuspended(run);
          if (answer === 'canceled') {
            canceledWhileAsking = true;
            break;
          }
          const refusal = refusalOfAnswer(answer);
          if (refusal) refused.set(use.id, refusal);
        }
        if (canceledWhileAsking || stopReason(run)) break;
        for (const use of group) {
          if (refused.has(use.id)) continue;
          emit(run, {
            type: 'tool_call_start',
            messageId: run.assistant.id,
            toolUseId: use.id,
            name: use.name,
          });
        }
        run.stage = `tool:${group.map((use) => use.name).join(',')}`;
        // Each call's own wall time, measured here rather than inside
        // runTool so a group's concurrent calls are timed apart: the
        // round waits for the slowest, and the line should say which.
        // Shutdown mid-round walks away from the calls in flight with the
        // tool_use blocks on the row and no results: the resume answers
        // them as interrupted. Stop mid-round ends the turn the way a
        // cancel between rounds does, the calls likewise unanswered (the
        // history builder drops the dangling tool_use next time). Either
        // way the calls were told through the signal; one that ignores it
        // runs on orphaned, as a timed-out one would. A round that
        // finished before the signal keeps its results — the loop's top
        // is the next stop.
        const outcomes = await untilAborted(
          Promise.all(
            group.map(async (use) => {
              const startedAt = run.now();
              const outcome = await runTool(use);
              return { outcome, durationMs: run.now() - startedAt };
            })
          ),
          run.signal
        );
        if (outcomes === ABORTED) break;
        run.stage = null;
        for (const [index, use] of group.entries()) {
          const { outcome, durationMs } = outcomes[index];
          dispatch(run, {
            type: 'toolFinished',
            name: use.name,
            isError: outcome.isError === true,
          });
          if (!refused.has(use.id) && endsTurn(outcome)) endTurnAfterRound = true;
          const text = textOfResult(outcome);
          // A call whose tool declared a widget (tools/list's
          // _meta.ui.resourceUri, carried here as widgetResourceUris) gets
          // that binding stamped on its result whether or not the call
          // itself errored — the card template renders its own error
          // state from `structuredContent`/`isError` (issue-preview.ts and
          // friends), same as an external MCP Apps host would route it.
          const resourceUri = run.widgetResourceUris.get(use.name);
          results.push({
            type: 'tool_result',
            toolUseId: use.id,
            content: clip(
              text || (outcome.isError ? 'The tool failed.' : '(no output)'),
              run.limits.toolResultMaxChars
            ),
            ...(outcome.isError ? { isError: true } : {}),
            ...(resourceUri ? { uiResourceUri: resourceUri } : {}),
            // Kept for a card to draw from: a widget's data, or the chart a
            // tool fetched the rows for (lib/mockups/chart.ts).
            ...((resourceUri || isChartResultTool(use.name)) && 'structuredContent' in outcome
              ? { structuredContent: outcome.structuredContent }
              : {}),
            // A refused call never ran; its instant answer is not a duration.
            ...(refused.has(use.id) ? {} : { durationMs }),
          });
          attachments.push(
            ...attachmentBlocksOfMeta(outcome.meta, run.attachmentBudget, run.limits)
          );
          produced.push(...artifactsOfMeta(outcome.meta, use.name, run.turn.iterations));
          for (const discovered of discoveredToolsOfMeta(outcome.meta)) activate(run, discovered);
        }
      }
      // Shutdown walks away from the round with the tool_use blocks on the
      // row and no results: the resume answers them as interrupted. Stop
      // ends the turn: whatever ran, ran; the transcript keeps the calls
      // without answers and the history builder drops the dangling
      // tool_use next time.
      const stopAfterRound = stopReason(run);
      if (stopAfterRound === 'suspended') return await finalizeSuspended(run);
      if (stopAfterRound === 'canceled') return await endTurn(run, 'canceled', null, null);
      // Every tool_use must be answered; a break above cannot leave one
      // unanswered because we returned.
      await appendResultsRow(run, [...results, ...attachments], produced);
      if (endTurnAfterRound) return await endTurn(run, 'completed', null, null);
      await startNextAssistant(run);
    }
  } catch (error) {
    run.log(
      '{actor}\'s turn in chat "{chat}" crashed; the reply was marked failed: {error}',
      {
        error: errorMessage(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'error'
    );
    const failure = 'Something went wrong while answering.';
    try {
      return await endTurn(run, 'failed', failure, 'failed');
    } catch (endError) {
      // The janitor marks the row once its heartbeat goes stale.
      run.log(
        '{actor}\'s turn in chat "{chat}" crashed and could not be marked failed; the janitor ends it once its heartbeat goes stale: {error}',
        {
          error: errorMessage(endError),
          stack: endError instanceof Error ? endError.stack : undefined,
        },
        'error'
      );
      clearInterval(run.timer);
      run.deps.channel.close();
      return { status: 'failed', error: failure, iterations: run.turn.iterations, ...run.totals };
    }
  }
}
