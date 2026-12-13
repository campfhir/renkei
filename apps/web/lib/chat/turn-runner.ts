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
import { randomUUID } from 'node:crypto';
import { secure } from '@/lib/logger';
import type { McpClient, McpToolResult } from '@renkei/mcp-client';
import { endsTurn, type LocalToolContext, type LocalToolSet } from './local-tools';
import { parseDigest, type ArtifactDigest } from './artifact-digest-input';
import { PROMPT_FILE_MAX_BYTES } from './attachments';
import type { ChatStreamEvent } from './stream-events';
import type { TurnChannel } from './turn-events';
import type { ToolDecision, ToolKind } from './tool-decision';
import {
  isRefusal,
  type AttachmentView,
  type PendingToolPermission,
  type ToolPermissionDecision,
} from './views';
import { toChatBlock } from './views';
import { referenceDiscoveries } from './tool-discovery';
import type { MessageStatus, MessageTiming, TurnStatus } from './views';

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

/**
 * What a resumed turn hands the loop back (turn-recovery.ts works these
 * out from the turn's rows): the counters the loop keeps in memory, and
 * when the turn began, so a restart never extends its wall clock.
 */
export interface TurnResumeSeed {
  /** The turn's original start, epoch ms; the deadline counts from here. */
  startedAt: number;
  iterations: number;
  continues: number;
  silentRetries: number;
  spawnedSubagent: boolean;
  taskDone: boolean;
  inputTokens: number;
  outputTokens: number;
}

/**
 * A resumed turn whose original budget is nearly or entirely spent still
 * gets this long to say something — the restart was not the model's
 * doing, and ending the turn the instant it is picked up would leave the
 * person with an interrupted reply for no reason of their own.
 */
export const RESUMED_TURN_MIN_BUDGET_MS = 2 * 60_000;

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

/**
 * How many times a reply that said nothing — thought, and then just
 * stopped, whatever the stop reason — is quietly asked to try again
 * before the turn gives up and ends on it. See `silentRetries` in
 * runChatTurn.
 */
export const MAX_SILENT_RETRIES = 2;

/** What the runner tells the model in its own place when this happens. */
export const SILENT_REPLY_NUDGE =
  'Your last reply stopped without saying anything to the person or calling a tool — it only got as far as thinking. Answer them directly now.';

/**
 * How many times a model call that failed before it produced a single byte
 * — no block_start ever reached the channel — is retried on a fresh
 * connection before the turn gives up on it. This is aimed squarely at the
 * gap a tool permission ask leaves behind: the wait can run anywhere from
 * a couple of seconds to the whole permissionWaitMs budget with no traffic
 * to the model provider at all, and a pooled HTTP connection idle that
 * long is exactly the kind a gateway or load balancer between us and the
 * provider has often already dropped. The next request reusing it then
 * fails immediately — not because the model or the request was bad, but
 * because the wire underneath it was stale. Retrying is safe here
 * specifically because nothing was shown to the person yet to contradict;
 * bounded so a genuinely unreachable provider still fails the turn rather
 * than retrying forever.
 */
const MAX_MODEL_CALL_RETRIES = 1;

/** Error kinds worth that retry: a transport-level hiccup, not the provider
 *  actually answering "no". */
const RETRYABLE_MODEL_ERROR_KINDS = new Set<LlmErrorKind>(['network', 'provider_error']);

/**
 * The turn's permission policy. Absent, nothing asks — the runner then
 * runs every call as it always did, which is what a test against fakes
 * and a caller with its own gate want. Present, every call is decided by
 * `decide` (tool-decision.ts over the turn's layers: blocks, the
 * organization's locks, this chat's, its space's and the person's
 * lists, Auto mode): it runs, asks first, or is refused. A read tool can
 * ask too — one the organization locks, or one made to ask. An answer
 * that outlasts its call ("in this chat", "always", a block) holds for
 * the rest of the turn; the route has already stored it for the next.
 */
export interface TurnPermissions {
  decide: (name: string, kind: ToolKind) => ToolDecision;
  /**
   * The organization's locked high-risk tools (@renkei/settings'
   * lockedHighRiskTools): an allowing answer to one of them does not stick
   * — it asks again next time — and the card offers none.
   */
  locked?: ReadonlySet<string>;
  /**
   * Tools the person blocked outright (permission-prefs.ts). The surface
   * never offers these, so a call can only come from the model's memory
   * of an earlier turn — refused without asking, and said so.
   */
  denied?: ReadonlySet<string>;
  /**
   * Act tools chat does not offer because a preview card stands in front of
   * them, by that preview (tool-surface.ts's PreviewRouting). Like `denied`
   * the surface never offers them, so a call can only come from the model's
   * memory of an earlier turn or an external guess — refused, and told which
   * preview to call, so the card is never skipped.
   */
  previewOnly?: ReadonlyMap<string, string>;
  /**
   * Tools this chat goes without, with what the model is told instead — a
   * temporary chat's memory tools (temporary.ts), a code space's tools
   * while its checkout is not usable (lib/code/turn.ts). Never offered, so a call
   * is a guess or a memory of another chat: refused without asking.
   */
  unavailable?: Pick<ReadonlyMap<string, string>, 'has' | 'get'>;
}

/** What the model is told in place of a result for a call that was not made. */
export const PERMISSION_DENIED_RESULT =
  'The person declined this tool call, so it was not made. Do not retry it or work around it; tell them what you were going to do and ask how they would like to proceed.';
export const PERMISSION_TIMEOUT_RESULT =
  'Nobody allowed this tool call in time, so it was not made. Tell the person what you were going to do; they can ask again when they are ready.';
export const previewOnlyResult = (preview: string) =>
  `This tool is not available in chat: it acts only after the person confirms on a preview card. Call ${preview} instead and let them decide from the card; do not repeat its contents in your reply.`;
export const PERMISSION_BLOCKED_RESULT =
  'The person has blocked this tool, for this chat or in their preferences, so it cannot be used here. Do not retry it or work around it; tell them what you were going to do and let them decide.';
/**
 * What the model is told in place of a result for a tool call whose
 * arguments were cut off mid-stream (the reply hit its output-token
 * ceiling while still emitting this call's JSON) — see `truncatedToolIds`
 * in runChatTurn. The call is never made: the arguments the accumulator
 * would parse from a cut-off buffer collapse to `{}` (stream-accumulator.ts),
 * which for a write tool with required fields either fails validation in
 * a way that hides the real cause, or — worse — silently "succeeds" with
 * missing data. Telling the model plainly, so it shrinks the call instead
 * of quietly resending the same oversized one.
 */
export const TOOL_CALL_TRUNCATED_RESULT =
  "This call's arguments were cut off before they finished — the reply ran out of room mid-call, so it was not made. Retry with a smaller or more focused call (e.g. fewer steps at once, or a narrower patch tool instead of one call for everything).";

/**
 * Auto mode's other half (auto-mode.ts): a turn that hands work to a
 * sub-agent (`subagentTool`) does not end when the model stops talking
 * without a successful call to `doneTool` — that is answered by the
 * runner itself with `nudge` as a user-role row of kind 'nudge', and the
 * loop goes again — in the same turn, so Stop, the wall clock and the
 * iteration cap still bound it. After `maxContinues` nudges the turn
 * completes as it is. A turn that never called `subagentTool` is never
 * nudged: nothing was handed off to come back and check on.
 */
export interface AutoContinue {
  doneTool: string;
  nudge: string;
  maxContinues: number;
  /** The tool that delegates work to a sub-agent — see the type doc. */
  subagentTool: string;
}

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
   * `level` defaults to 'warn' (every existing call site, and the no-op
   * default below, only ever meant that). 'debug' is for the tool-call
   * attempt/outcome trace below — routine, not a warning, but real
   * evidence of what the chat actually did, kept for whoever turns the
   * log level down to answer "did it even try?" after the fact.
   */
  log?: (
    message: string,
    fields: Record<string, unknown>,
    level?: 'debug' | 'warn' | 'error'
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
  const raw = meta.renkeiDocuments;
  if (!Array.isArray(raw)) return [];
  const out: ArtifactFile[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record: { mediaType?: unknown; dataBase64?: unknown; title?: unknown } = entry;
    if (typeof record.mediaType !== 'string' || typeof record.dataBase64 !== 'string') continue;
    if (!record.dataBase64) continue;
    const title = typeof record.title === 'string' && record.title.trim() ? record.title : null;
    const extension = EXTENSION_BY_MEDIA_TYPE[record.mediaType] ?? '';
    out.push({
      filename: title ?? `${toolName}-${ordinal}-${out.length + 1}${extension}`,
      mediaType: record.mediaType,
      dataBase64: record.dataBase64,
      digest: parseDigest(entry),
    });
  }
  return out;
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
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record: { name?: unknown; description?: unknown; inputSchema?: unknown } = entry;
    if (typeof record.name !== 'string' || typeof record.description !== 'string') continue;
    if (typeof record.inputSchema !== 'object' || record.inputSchema === null) continue;
    if (Array.isArray(record.inputSchema)) continue;
    const inputSchema: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record.inputSchema)) inputSchema[key] = value;
    out.push({ name: record.name, description: record.description, inputSchema });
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
  const raw = meta.renkeiDocuments;
  if (!Array.isArray(raw)) return [];
  if (meta.renkeiDocumentsShown === false) return [];
  const out: LlmContentBlock[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue;
    const record: { mediaType?: unknown; dataBase64?: unknown; title?: unknown } = entry;
    if (typeof record.mediaType !== 'string' || typeof record.dataBase64 !== 'string') continue;
    if (!record.dataBase64) continue;
    if (Buffer.byteLength(record.dataBase64, 'base64') > PROMPT_FILE_MAX_BYTES) continue;
    if (budget.blocks >= limits.attachmentMaxBlocks) break;
    if (budget.base64Chars + record.dataBase64.length > limits.attachmentMaxBase64Chars) continue;
    const title = typeof record.title === 'string' && record.title ? record.title : undefined;
    if (record.mediaType === 'application/pdf') {
      out.push({
        type: 'document',
        mediaType: record.mediaType,
        dataBase64: record.dataBase64,
        ...(title ? { title } : {}),
      });
    } else if (IMAGE_MEDIA_TYPES.has(record.mediaType)) {
      out.push({ type: 'image', mediaType: record.mediaType, dataBase64: record.dataBase64 });
    } else {
      continue;
    }
    budget.blocks += 1;
    budget.base64Chars += record.dataBase64.length;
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

/**
 * Bounds a promise that has no cancellation of its own (a local tool's
 * `execute`, unlike an MCP call, carries no AbortSignal). The loser keeps
 * running orphaned in the background — nothing here can stop it — but the
 * turn is no longer held hostage to it, and the rejection is a real error
 * the caller's own catch logs, not a heartbeat that quietly outlives it.
 */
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

function clip(text: string, max: number): string {
  return text.length > max
    ? `${text.slice(0, max)}\n…[${text.length - max} more characters clipped]`
    : text;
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
  const out: Record<string, unknown> = {};
  if (typeof input === 'object' && input !== null && !Array.isArray(input)) {
    for (const [key, value] of Object.entries(input)) out[key] = value;
  }
  return out;
}

export async function runChatTurn(deps: TurnRunnerDeps, input: TurnInput): Promise<TurnRunResult> {
  const limits: TurnLimits = { ...DEFAULT_TURN_LIMITS, ...deps.limits };
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? (() => {});
  const seed = input.resume;
  // `let`: every permission wait pushes it out by exactly the time waited.
  // A resumed turn's clock started when the turn did, not now — with the
  // floor RESUMED_TURN_MIN_BUDGET_MS describes.
  let deadline = seed
    ? Math.max(seed.startedAt + limits.wallClockMs, now() + RESUMED_TURN_MIN_BUDGET_MS)
    : now() + limits.wallClockMs;
  const { channel, store, llm } = deps;
  const readOnlyTools = deps.readOnlyTools ?? new Set<string>();
  const concurrentTools = deps.concurrentTools ?? new Set<string>();
  const widgetResourceUris = deps.widgetResourceUris ?? new Map<string, string>();
  // Allowed by an answer during this turn ("in this chat", "always").
  const answeredAllowed = new Set<string>();
  const locked = deps.permissions?.locked ?? new Set<string>();
  // Grows with every "block in this chat" or "block always" answered this turn.
  const denied = new Set(deps.permissions?.denied ?? []);
  const previewOnly = deps.permissions?.previewOnly ?? new Map<string, string>();
  const unavailable = deps.permissions?.unavailable ?? new Map<string, string>();
  const kindOf = (name: string): ToolKind => (readOnlyTools.has(name) ? 'read' : 'act');
  /** Refused outright: blocked by an answer this turn, or by the layers. */
  const isBlocked = (name: string): boolean =>
    denied.has(name) ||
    (deps.permissions !== undefined && deps.permissions.decide(name, kindOf(name)) === 'refuse');
  const needsPermission = (name: string): boolean => {
    const permissions = deps.permissions;
    if (permissions === undefined) return false;
    if (unavailable.has(name) || isBlocked(name)) return false;
    if (permissions.decide(name, kindOf(name)) !== 'ask') return false;
    return !(answeredAllowed.has(name) && !locked.has(name));
  };

  let permissionWaited = 0;
  // Auto mode: whether the model has marked the task finished this turn,
  // how many times it has been told to carry on, and whether it has
  // handed any work to a sub-agent yet. Only a sub-agent leaves work that
  // can legitimately be mid-flight when the model stops talking; a reply
  // that only answered directly (a question, an edit it made itself) is
  // finished the moment it ends, so it is never nudged into inventing a
  // task_complete call for nothing.
  let taskDone = seed?.taskDone ?? false;
  let continues = seed?.continues ?? 0;
  let spawnedSubagent = seed?.spawnedSubagent ?? false;
  // A reply that stopped without any text or tool call — a thought and
  // nothing else, whether it ran out of room mid-thinking or the model
  // simply stopped there — has left the person with nothing to read.
  // That is never actually "done", auto mode or not, so the runner
  // quietly asks the model to try again rather than ending the turn on
  // it and making the person type "continue" themselves, turn after
  // turn. Bounded so a chat that never manages an answer does not loop
  // forever.
  let silentRetries = seed?.silentRetries ?? 0;

  const messages: LlmMessage[] = [...input.history];
  // The prefix of `messages` that is prior turns' history, and the system
  // prompt that goes with it: both are replaced when an overflow is recovered.
  let historyLength = input.history.length;
  let system = input.system;
  let contextRecoveries = 0;
  let assistant = input.assistantMessage;
  let blocks: LlmContentBlock[] = [];
  let dirty = false;
  let iterations = seed?.iterations ?? 0;
  // Grows as find_tools (tool-discovery.ts) surfaces more of the chat's
  // enabled connectors; every discovery is callable from the very next
  // model reply onward. Earlier turns' discoveries arrive already in
  // deps.tools (start-turn.ts recalls them from the history).
  const activeTools: LlmToolDef[] = [...deps.tools];
  const activeToolNames = new Set(activeTools.map((tool) => tool.name));
  const discoverableByName = new Map(
    (deps.discoverableTools ?? []).map((tool) => [tool.name, tool] as const)
  );
  const activate = (tool: LlmToolDef) => {
    if (activeToolNames.has(tool.name)) return;
    activeToolNames.add(tool.name);
    activeTools.push(tool);
  };
  // A model that takes deferred tools is sent the same tool list on every
  // request of the chat: what is offered up front, then every discoverable
  // tool deferred (find_tools surfaces them with tool_reference blocks).
  // Growing the list as tools are found would change what a thinking block
  // was signed against, and the models that check it refuse the request.
  // `activeTools` stays what may RUN; this is only what is SENT.
  const deferredTools = deps.llm.deferTools
    ? [...(deps.discoverableTools ?? [])]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((tool) => ({ ...tool, deferred: true }))
    : null;
  const requestTools: LlmToolDef[] = deferredTools
    ? [...deps.tools.filter((tool) => !discoverableByName.has(tool.name)), ...deferredTools]
    : activeTools;
  const totals = { inputTokens: seed?.inputTokens ?? 0, outputTokens: seed?.outputTokens ?? 0 };
  const attachmentBudget = { blocks: 0, base64Chars: 0 };
  let cancelRequested = false;
  // Shutdown: see the module doc. `suspended` settles when the signal
  // fires and is raced against every wait the loop has no other way out
  // of — a tool round, a prelude step, a permission ask; it never settles
  // without a signal, which a race with a promise that does is fine with.
  let suspendRequested = deps.suspendSignal?.aborted === true;
  const suspended = new Promise<'suspended'>((resolve) => {
    const signal = deps.suspendSignal;
    if (!signal) return;
    if (signal.aborted) {
      resolve('suspended');
      return;
    }
    signal.addEventListener(
      'abort',
      () => {
        suspendRequested = true;
        resolve('suspended');
      },
      { once: true }
    );
  });
  // What the loop is doing right now, for the heartbeat to persist — see
  // TurnStore.heartbeat. Read fresh on every tick, so it always reflects
  // the stage in flight when the tick fires, not the stage when the timer
  // was set up.
  let stage: string | null = null;

  const emit = (event: ChatStreamEvent) => channel.emit(event);

  // Saves land in the order they were made: the timer's save of what has
  // streamed so far can still be writing when the finished reply is saved,
  // and landing after it would put the streamed blocks back (a tool call's
  // `{}` placeholder in place of its arguments). Each save waits for the
  // one before it, whether that one worked or not.
  let saving: Promise<void> = Promise.resolve();
  const flush = (patch: Parameters<TurnStore['flushAssistant']>[2] = {}): Promise<void> => {
    dirty = false;
    const snapshot = blocks;
    const save = saving
      .catch(() => {})
      .then(() => store.flushAssistant(assistant.id, snapshot, patch));
    saving = save;
    return save;
  };

  // The heartbeat doubles as the flush timer: liveness and durability on
  // the same cadence, and a cancel from another replica read on the way.
  let tick = 0;
  const timer = setInterval(() => {
    tick += 1;
    if (dirty) flush().catch(() => {});
    if (tick % 8 === 0) {
      // A failed heartbeat is skipped, not thrown: the next tick tries again,
      // and an unhandled rejection here would take the server down.
      void store
        .heartbeat(iterations, stage)
        .then((requested) => {
          if (requested) {
            cancelRequested = true;
            channel.requestCancel();
          }
        })
        .catch(() => {});
    }
  }, limits.flushMs);
  channel.onCancel(() => {
    cancelRequested = true;
  });
  // What Stop and shutdown reach into: the signal every tool call of the
  // turn runs with (LocalToolContext.signal, the MCP client's own), so a
  // command on the sandbox or a sub-agent's loop actually stops rather
  // than running on after the turn has ended — and `canceled`, raced
  // against a round so the turn ends promptly even for a tool that does
  // not honour the signal (its work is orphaned, as a timed-out one's is).
  const turnAbort = new AbortController();
  const canceled = new Promise<'canceled'>((resolve) => {
    channel.onCancel(() => {
      turnAbort.abort();
      resolve('canceled');
    });
  });
  void suspended.then(() => turnAbort.abort());

  const finalize = async (
    status: TurnOutcome['status'],
    error: string | null,
    assistantStatus: MessageStatus
  ): Promise<TurnOutcome> => {
    clearInterval(timer);
    await flush({ status: assistantStatus, error });
    emit({
      type: 'message_end',
      messageId: assistant.id,
      status: assistantStatus,
      stopReason: null,
      usage: null,
      error,
    });
    const outcome: TurnOutcome = { status, error, iterations, ...totals };
    await store.finishTurn(outcome);
    emit({ type: 'turn_end', turnId: input.turnId, status, error });
    channel.close();
    return outcome;
  };

  /**
   * The way out on shutdown: what streamed so far is kept on the row (a
   * resume resets a half-streamed reply anyway), the turn row is marked
   * suspended, and no turn_end is announced — the turn is not over. The
   * channel closes so a stream watching it in this process falls back to
   * the rows, where the resumed turn's progress lands.
   */
  const finalizeSuspended = async (): Promise<SuspendedTurn> => {
    clearInterval(timer);
    if (dirty) {
      try {
        await flush();
      } catch (error) {
        log('chat turn flush on suspend failed: {message}', {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    await store.suspendTurn(iterations);
    log('chat turn suspended for another process to resume', { iterations });
    channel.close();
    return { status: 'suspended', error: null, iterations, ...totals };
  };

  const announceAssistant = () =>
    emit({
      type: 'message_start',
      messageId: assistant.id,
      turnId: input.turnId,
      seq: assistant.seq,
      role: 'assistant',
      kind: 'assistant',
      llmModelId: llm.modelConfigId,
      provider: llm.providerName,
      model: llm.model,
      createdAt: assistant.createdAt.toISOString(),
    });

  /**
   * The tool_results row after a round: stored, streamed, pushed into the
   * conversation, and the files it carried kept.
   */
  const appendResultsRow = async (resultBlocks: LlmContentBlock[], produced: ArtifactFile[]) => {
    const resultsRow = await store.appendMessage({
      role: 'user',
      kind: 'tool_results',
      status: 'complete',
      blocks: resultBlocks,
    });
    emit({
      type: 'message_start',
      messageId: resultsRow.id,
      turnId: input.turnId,
      seq: resultsRow.seq,
      role: 'user',
      kind: 'tool_results',
      llmModelId: null,
      provider: null,
      model: null,
      createdAt: resultsRow.createdAt.toISOString(),
    });
    resultBlocks.forEach((block, index) => {
      emit({ type: 'block_start', messageId: resultsRow.id, index, block: toChatBlock(block) });
      emit({ type: 'block_stop', messageId: resultsRow.id, index });
    });
    emit({
      type: 'message_end',
      messageId: resultsRow.id,
      status: 'complete',
      stopReason: null,
      usage: null,
      error: null,
    });
    messages.push({ role: 'user', content: resultBlocks });
    if (produced.length > 0) {
      try {
        for (const artifact of await store.storeArtifacts(resultsRow.id, produced)) {
          emit({ type: 'artifact', messageId: resultsRow.id, attachment: artifact });
        }
      } catch (error) {
        // A file that could not be kept is not a reason to stop answering.
        log('chat artifact not stored: {message}', {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  /**
   * Auto mode's word to carry on: a user-role row the runner writes in
   * the person's place, stored, streamed and pushed into the conversation
   * like a prompt — but of kind 'nudge', so the thread shows it as a
   * note rather than as something the person typed.
   */
  const appendNudgeRow = async (text: string) => {
    const block: LlmContentBlock = { type: 'text', text };
    const row = await store.appendMessage({
      role: 'user',
      kind: 'nudge',
      status: 'complete',
      blocks: [block],
    });
    emit({
      type: 'message_start',
      messageId: row.id,
      turnId: input.turnId,
      seq: row.seq,
      role: 'user',
      kind: 'nudge',
      llmModelId: null,
      provider: null,
      model: null,
      createdAt: row.createdAt.toISOString(),
    });
    emit({ type: 'block_start', messageId: row.id, index: 0, block: toChatBlock(block) });
    emit({ type: 'block_stop', messageId: row.id, index: 0 });
    emit({
      type: 'message_end',
      messageId: row.id,
      status: 'complete',
      stopReason: null,
      usage: null,
      error: null,
    });
    messages.push({ role: 'user', content: [block] });
  };

  /** A fresh assistant row for the next reply, announced. */
  const startNextAssistant = async () => {
    const nextRow = await store.appendMessage({
      role: 'assistant',
      kind: 'assistant',
      status: 'streaming',
      blocks: [],
    });
    assistant = nextRow;
    blocks = [];
    dirty = false;
    announceAssistant();
  };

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
      messageId: assistant.id,
      name: use.name,
      requestedAt: new Date().toISOString(),
      ...(locked.has(use.name) ? { locked: true } : {}),
    };
    stage = `permission:${use.name}`;
    await store.requestToolPermission({ ...ask, input: use.input });
    emit({ type: 'tool_permission_request', turnId: input.turnId, permission: ask });
    const startedAt = now();
    const budget = Math.max(0, limits.permissionWaitMs - permissionWaited);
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
        const unsubscribe = channel.onToolPermission((answered) => {
          if (answered.toolUseId === use.id) finish(answered.decision);
        });
        const timer = setTimeout(() => finish('timeout'), budget);
        const poll = setInterval(() => {
          void store
            .readToolPermission(use.id)
            .then((decision) => {
              if (decision) finish(decision);
            })
            .catch(() => {
              // A failed read is retried on the next tick; the channel
              // and the clock still end the wait.
            });
        }, limits.permissionPollMs);
        cleanup = () => {
          unsubscribe();
          clearTimeout(timer);
          clearInterval(poll);
        };
        // Registered last: a cancel already requested fires this at once.
        channel.onCancel(() => finish('canceled'));
        void suspended.then(() => finish('suspended'));
      }
    );
    const waited = now() - startedAt;
    permissionWaited += waited;
    deadline += waited;
    stage = null;
    // Suspended: the ask stays on the row as it is — the resume answers
    // the call as interrupted and clears it — and nothing is announced.
    if (answer === 'suspended') return answer;
    try {
      await store.clearToolPermission();
    } catch (error) {
      log('chat tool permission not cleared: {message}', {
        message: error instanceof Error ? error.message : String(error),
      });
    }
    if (answer !== 'canceled') {
      emit({
        type: 'tool_permission_decided',
        turnId: input.turnId,
        toolUseId: use.id,
        decision: answer,
      });
    }
    // The answers that outlast this call hold for the rest of the turn
    // too; the route has already stored them for the next one. A locked
    // tool keeps asking, whatever was answered.
    if ((answer === 'always' || answer === 'chat') && !locked.has(use.name)) {
      answeredAllowed.add(use.name);
    }
    if (answer === 'deny-chat' || answer === 'deny-always') denied.add(use.name);
    return answer;
  };

  announceAssistant();

  try {
    for (const step of input.prelude ?? []) {
      if (suspendRequested) return await finalizeSuspended();
      if (cancelRequested || channel.cancelRequested)
        return await finalize('canceled', null, 'canceled');
      const use: LlmContentBlock = {
        type: 'tool_use',
        id: `prelude_${randomUUID()}`,
        name: step.name,
        input: step.input,
      };
      blocks = [use];
      emit({ type: 'block_start', messageId: assistant.id, index: 0, block: toChatBlock(use) });
      emit({ type: 'block_stop', messageId: assistant.id, index: 0, block: toChatBlock(use) });
      await flush({ status: 'complete', stopReason: 'tool_use', usage: null, error: null });
      emit({
        type: 'message_end',
        messageId: assistant.id,
        status: 'complete',
        stopReason: 'tool_use',
        usage: null,
        error: null,
      });
      messages.push({ role: 'assistant', content: [use] });
      emit({ type: 'tool_call_start', messageId: assistant.id, toolUseId: use.id, name: use.name });
      const stepStartedAt = now();
      let outcome: McpToolResult;
      try {
        const raced = await Promise.race([step.run(), suspended, canceled]);
        // The step's tool_use is on the row without a result: the resume
        // answers it as interrupted and runs the step again if it must.
        if (raced === 'suspended') return await finalizeSuspended();
        if (raced === 'canceled') return await finalize('canceled', null, 'canceled');
        outcome = raced;
      } catch (error) {
        outcome = {
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
          isError: true,
          meta: {},
        };
      }
      const text = textOfResult(outcome);
      await appendResultsRow(
        [
          {
            type: 'tool_result',
            toolUseId: use.id,
            content: clip(
              text || (outcome.isError ? 'The step failed.' : '(no output)'),
              limits.toolResultMaxChars
            ),
            ...(outcome.isError ? { isError: true } : {}),
            durationMs: now() - stepStartedAt,
          },
        ],
        []
      );
      await startNextAssistant();
    }

    for (;;) {
      if (suspendRequested) return await finalizeSuspended();
      if (cancelRequested || channel.cancelRequested)
        return await finalize('canceled', null, 'canceled');
      if (now() > deadline) {
        return await finalize(
          'interrupted',
          'The reply exceeded its time budget and was stopped.',
          'interrupted'
        );
      }
      if (iterations >= limits.maxIterations) {
        return await finalize(
          'failed',
          'The reply made too many tool calls in one turn.',
          'failed'
        );
      }
      iterations += 1;

      // When the first block of this call opened: the wait before it is
      // the prefill-and-thinking pause the person sat through, kept on
      // the row apart from the call's whole duration.
      let firstTokenAt: number | null = null;
      // A block's final form (tool input parsed) is what the accumulator
      // holds; mirror it to the view on block_stop.
      const mirror = (event: LlmStreamEvent) => {
        switch (event.type) {
          case 'block_start':
            if (firstTokenAt === null) firstTokenAt = now();
            blocks[event.index] = { ...event.block };
            emit({
              type: 'block_start',
              messageId: assistant.id,
              index: event.index,
              block: toChatBlock(event.block),
            });
            break;
          case 'text_delta': {
            const block = blocks[event.index];
            if (block?.type === 'text')
              blocks[event.index] = { type: 'text', text: block.text + event.text };
            emit({
              type: 'text_delta',
              messageId: assistant.id,
              index: event.index,
              text: event.text,
            });
            break;
          }
          case 'thinking_delta': {
            const block = blocks[event.index];
            if (block?.type === 'thinking') {
              blocks[event.index] = { ...block, thinking: block.thinking + event.thinking };
            }
            emit({
              type: 'thinking_delta',
              messageId: assistant.id,
              index: event.index,
              thinking: event.thinking,
            });
            break;
          }
          case 'signature_delta': {
            const block = blocks[event.index];
            if (block?.type === 'thinking') {
              blocks[event.index] = {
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
            const block = blocks[event.index];
            if (block?.type === 'tool_use') {
              blocks[event.index] = {
                ...block,
                partialJson: (block.partialJson ?? '') + event.partialJson,
              };
            }
            emit({
              type: 'input_json_delta',
              messageId: assistant.id,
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
        dirty = true;
      };

      stage = 'model';
      // One turn can outgrow the model on its own — a dozen long reads in
      // a row — and the chat's compaction only folds between turns. What
      // is sent is fitted to the model's window (again after an overflow
      // recovery swaps the history in); what is kept is untouched.
      const fitted = () =>
        fitMessages(
          deferredTools ? referenceDiscoveries(messages, deferredTools) : messages,
          transcriptBudgetChars({
            contextWindowTokens: contextWindowOfLlm(llm),
            maxOutputTokens: llm.maxOutputTokens + (input.thinkingBudget ?? 0),
            fixedChars: system.length + JSON.stringify(activeTools).length,
          })
        ).messages;
      // Assigned unconditionally on every loop entry below, before any
      // break — never read until after that first assignment has run.
      let result!: Awaited<ReturnType<typeof streamOrComplete>>;
      const callStartedAt = now();
      for (let attempt = 0; ; attempt += 1) {
        const controller = new AbortController();
        channel.onCancel(() => controller.abort());
        // Shutdown aborts the call the same way Stop does; which of the two
        // it was is read off suspendRequested once the call has failed.
        deps.suspendSignal?.addEventListener('abort', () => controller.abort(), { once: true });
        result = await streamOrComplete(
          llm.provider,
          {
            system,
            messages: fitted(),
            tools: requestTools,
            ...(requestTools.length > 0 ? { toolChoice: 'auto' as const } : {}),
            maxTokens: llm.maxOutputTokens,
            ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
            ...(input.thinkingBudget ? { thinking: { budgetTokens: input.thinkingBudget } } : {}),
            promptCache: true,
            timeoutMs: 300_000,
          },
          { onEvent: mirror, signal: controller.signal }
        );
        if (result.ok) break;
        if (result.err.type === 'aborted' || cancelRequested) break;
        // The history outgrew the model's window (a model with no recorded
        // window, or an estimate that ran short): fold the older part and ask
        // again rather than failing the person's turn. Twice at most, so a
        // turn whose own tool output is the bulk fails instead of looping.
        if (
          result.err.type === 'context_length' &&
          blocks.length === 0 &&
          deps.recoverFromContextOverflow &&
          contextRecoveries < 2
        ) {
          contextRecoveries += 1;
          const recovered = await deps.recoverFromContextOverflow();
          if (recovered) {
            messages.splice(0, historyLength, ...recovered.history);
            historyLength = recovered.history.length;
            system = recovered.system;
            log('chat turn hit the context window; compacted and retrying', {});
            continue;
          }
        }
        // Nothing reached the channel for this attempt (blocks is still
        // whatever startNextAssistant left it as — see MAX_MODEL_CALL_RETRIES),
        // the failure is the transport's own kind, and there is budget left:
        // one more try on a fresh connection before this counts as a real
        // failure.
        if (
          blocks.length > 0 ||
          !RETRYABLE_MODEL_ERROR_KINDS.has(result.err.type) ||
          attempt >= MAX_MODEL_CALL_RETRIES
        ) {
          break;
        }
        log(
          'chat turn model call failed before any output; retrying ({attempt} of {max}): {kind}',
          {
            attempt: attempt + 1,
            max: MAX_MODEL_CALL_RETRIES,
            kind: result.err.type,
            message: result.err.message ?? '',
          }
        );
      }
      stage = null;
      // A retry on a fresh connection counts too: this is what the person
      // waited for the reply, not what the provider took once reached.
      const timing: MessageTiming = {
        durationMs: now() - callStartedAt,
        firstTokenMs: firstTokenAt === null ? null : firstTokenAt - callStartedAt,
      };

      if (!result.ok) {
        // A call cut short by shutdown: the half-streamed row stays as it
        // is; the resume resets it and asks the model again.
        if (suspendRequested) return await finalizeSuspended();
        if (result.err.type === 'aborted' || cancelRequested) {
          return await finalize('canceled', null, 'canceled');
        }
        {
          const cause = wireRequestCauseOf(result.err.cause);
          log(
            'chat turn model error: {kind} {message}',
            {
              kind: result.err.type,
              message: result.err.message ?? '',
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
        }
        return await finalize('failed', friendlyLlmError(result.err.type), 'failed');
      }

      const reply = result.val;
      totals.inputTokens += reply.usage.inputTokens;
      totals.outputTokens += reply.usage.outputTokens;
      await store.recordUsage(reply.usage, undefined, timing.durationMs);
      // The mirror's own blocks, one last time before they are replaced
      // below — its `partialJson` is the raw text `mirror` saw stream in
      // for each tool_use block, which is how a call cut off mid-argument
      // (ran out of output room) is told apart from one that legitimately
      // took no arguments: both parse to the assembled reply's `{}`, but
      // only the cut-off one fails to parse here. See `truncatedToolIds`.
      const streamedBlocks = blocks;
      // The assembled response is canonical: tool input parsed, nothing
      // the mirror might have missed.
      blocks = reply.content;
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
          emit({ type: 'block_stop', messageId: assistant.id, index, block: toChatBlock(block) });
        } else {
          emit({ type: 'block_stop', messageId: assistant.id, index });
        }
      });
      await flush({
        status: 'complete',
        stopReason: reply.stopReason,
        usage: reply.usage,
        timing,
        error: null,
      });
      emit({
        type: 'message_end',
        messageId: assistant.id,
        status: 'complete',
        stopReason: reply.stopReason,
        usage: reply.usage,
        timing,
        error: null,
      });
      messages.push({ role: 'assistant', content: reply.content });

      const toolUses = reply.content.filter(
        (block): block is Extract<LlmContentBlock, { type: 'tool_use' }> =>
          block.type === 'tool_use'
      );
      const subagentTool = deps.autoContinue?.subagentTool;
      if (subagentTool && toolUses.some((use) => use.name === subagentTool)) {
        spawnedSubagent = true;
      }
      // A thought and nothing else leaves nothing for the person to
      // read — that is not a finished reply in any chat, auto mode or
      // not, whatever stop reason came back with it. Try again a
      // bounded number of times before falling back to ending the turn
      // as it stands.
      const hasAnswer = reply.content.some(
        (block) => (block.type === 'text' && block.text.trim() !== '') || block.type === 'tool_use'
      );
      if (!hasAnswer && silentRetries < MAX_SILENT_RETRIES) {
        silentRetries += 1;
        log('chat turn said nothing; retrying ({count} of {max})', {
          count: silentRetries,
          max: MAX_SILENT_RETRIES,
        });
        await appendNudgeRow(SILENT_REPLY_NUDGE);
        await startNextAssistant();
        continue;
      }
      // Whether to run a tool round turns on toolUses itself, not
      // stopReason: the two agree for every normal reply (both providers
      // map "tool call(s) present, stream finished cleanly" to
      // stopReason 'tool_use' — openai.ts/anthropic.ts stopReasonOf), but
      // they diverge exactly when a call's own arguments were cut off by
      // running out of output room mid-stream — stopReason comes back
      // 'max_tokens' even though the truncated block is still sitting in
      // toolUses. Skipping the tool round there, as `stopReason !==
      // 'tool_use'` used to, silently ended the turn without ever
      // running or refusing that call — no error, no retry, nothing for
      // the person to see. It still gets refused below (truncatedToolIds
      // / refused), just no longer skipped outright.
      if (toolUses.length === 0) {
        // Auto mode: the model stopped, but the task is not marked done —
        // tell it to carry on and go again, within this same turn. Only
        // once a sub-agent has actually been spawned: see spawnedSubagent
        // above for why anything else needs no completion ceremony.
        const auto = deps.autoContinue;
        if (auto && !taskDone && spawnedSubagent && continues < auto.maxContinues) {
          continues += 1;
          log('chat auto mode: nudging the model on ({count} of {max})', {
            count: continues,
            max: auto.maxContinues,
          });
          await appendNudgeRow(auto.nudge);
          await startNextAssistant();
          continue;
        }
        clearInterval(timer);
        const outcome: TurnOutcome = { status: 'completed', error: null, iterations, ...totals };
        await store.finishTurn(outcome);
        emit({ type: 'turn_end', turnId: input.turnId, status: 'completed', error: null });
        channel.close();
        return outcome;
      }

      // A call to a tool the chat has enabled but did not offer this turn
      // is the model remembering it from a turn before, schema and all —
      // it gets the real schema from the next request on, so a retry after
      // a type mismatch is made against it rather than from memory again.
      for (const use of toolUses) {
        const discoverable = discoverableByName.get(use.name);
        if (discoverable) activate(discoverable);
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
      const refused = new Map<
        string,
        'deny' | 'timeout' | 'blocked' | 'truncated' | 'preview' | 'unavailable'
      >();
      // A call that suspends the chat (chat_task_wait, tasks/wake.ts): the
      // round's results are written, then the turn ends as a reply would.
      let endTurnAfterRound = false;
      for (const use of toolUses) {
        if (isBlocked(use.name)) refused.set(use.id, 'blocked');
        else if (unavailable.has(use.name)) refused.set(use.id, 'unavailable');
        else if (previewOnly.has(use.name)) refused.set(use.id, 'preview');
        else if (truncatedToolIds.has(use.id)) refused.set(use.id, 'truncated');
      }
      const runTool = async (use: (typeof toolUses)[number]): Promise<McpToolResult> => {
        const refusal = refused.get(use.id);
        if (refusal) {
          log(
            'chat tool call refused: {tool} {reason}',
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
                text:
                  refusal === 'deny'
                    ? PERMISSION_DENIED_RESULT
                    : refusal === 'blocked'
                      ? PERMISSION_BLOCKED_RESULT
                      : refusal === 'unavailable'
                        ? (unavailable.get(use.name) ?? PERMISSION_BLOCKED_RESULT)
                        : refusal === 'preview'
                          ? previewOnlyResult(previewOnly.get(use.name) ?? 'its preview tool')
                          : refusal === 'truncated'
                            ? TOOL_CALL_TRUNCATED_RESULT
                            : PERMISSION_TIMEOUT_RESULT,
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
        log(
          'chat tool call: {tool}',
          {
            tool: use.name,
            toolUseId: use.id,
            local: deps.localTools.has(use.name),
            input: JSON.stringify(use.input ?? {}),
          },
          'debug'
        );
        const logOutcome = (outcome: McpToolResult) => {
          // An MCP tool's error is logged where it ran (usage-tracking.ts);
          // a local tool's has no other line.
          const localError = outcome.isError === true && deps.localTools.has(use.name);
          log(
            localError
              ? 'chat tool call failed: {tool} {result}'
              : 'chat tool call outcome: {tool} {isError}',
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
          if (deps.localTools.has(use.name)) {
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
                deps.localTools.run(use.name, use.input, {
                  ...deps.localContext,
                  toolUseId: use.id,
                  signal: turnAbort.signal,
                  // A sub-agent (code_delegate) spends its own model calls
                  // through this sink rather than the loop above, so its
                  // usage never reaches `totals` on its own — fold it in
                  // here, once, so the turn's outcome (and chat_turns) count
                  // what delegation actually cost.
                  recordUsage: deps.localContext.recordUsage
                    ? async (usage: LlmUsage, model?: LlmCallModel | null) => {
                        totals.inputTokens += usage.inputTokens;
                        totals.outputTokens += usage.outputTokens;
                        await deps.localContext.recordUsage!(usage, model);
                      }
                    : undefined,
                }),
                use.name,
                deps.localTools.timeoutMsFor(use.name) ?? limits.toolTimeoutMs
              )
            );
          }
          if (deps.mcp) {
            return logOutcome(
              await deps.mcp.callTool(
                use.name,
                argsOf(use.input),
                limits.toolTimeoutMs,
                turnAbort.signal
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
          log('chat tool call failed: {tool} {message}', {
            tool: use.name,
            message: error instanceof Error ? error.message : String(error),
          });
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
        (use) => readOnlyTools.has(use.name),
        limits.toolConcurrency,
        (use) => concurrentTools.has(use.name)
      );
      for (const group of groups) {
        if (cancelRequested || channel.cancelRequested) break;
        // A call that acts is alone in its group (toolGroups) unless it is
        // one of several concurrent ones (sub-agents), which are asked for
        // one after another — all before the group's calls are announced
        // as running, since a refused one never runs.
        let canceledWhileAsking = false;
        for (const use of group) {
          if (refused.has(use.id)) continue;
          // Blocked by an answer earlier in this round ("block in this chat").
          if (isBlocked(use.name)) {
            refused.set(use.id, 'blocked');
            continue;
          }
          if (!needsPermission(use.name)) continue;
          const answer = await askPermission(use);
          if (answer === 'suspended') return await finalizeSuspended();
          if (answer === 'canceled') {
            canceledWhileAsking = true;
            break;
          }
          if (answer === 'timeout') refused.set(use.id, 'timeout');
          else if (isRefusal(answer)) refused.set(use.id, 'deny');
        }
        if (canceledWhileAsking || cancelRequested || channel.cancelRequested) break;
        for (const use of group) {
          if (refused.has(use.id)) continue;
          emit({
            type: 'tool_call_start',
            messageId: assistant.id,
            toolUseId: use.id,
            name: use.name,
          });
        }
        stage = `tool:${group.map((use) => use.name).join(',')}`;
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
        const outcomes = await Promise.race([
          Promise.all(
            group.map(async (use) => {
              const startedAt = now();
              const outcome = await runTool(use);
              return { outcome, durationMs: now() - startedAt };
            })
          ),
          suspended,
          canceled,
        ]);
        if (outcomes === 'suspended') return await finalizeSuspended();
        if (outcomes === 'canceled') break;
        stage = null;
        for (const [index, use] of group.entries()) {
          const { outcome, durationMs } = outcomes[index];
          if (deps.autoContinue && use.name === deps.autoContinue.doneTool && !outcome.isError) {
            taskDone = true;
          }
          if (!refused.has(use.id) && endsTurn(outcome)) endTurnAfterRound = true;
          const text = textOfResult(outcome);
          // A call whose tool declared a widget (tools/list's
          // _meta.ui.resourceUri, carried here as widgetResourceUris) gets
          // that binding stamped on its result whether or not the call
          // itself errored — the card template renders its own error
          // state from `structuredContent`/`isError` (issue-preview.ts and
          // friends), same as an external MCP Apps host would route it.
          const resourceUri = widgetResourceUris.get(use.name);
          results.push({
            type: 'tool_result',
            toolUseId: use.id,
            content: clip(
              text || (outcome.isError ? 'The tool failed.' : '(no output)'),
              limits.toolResultMaxChars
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
          attachments.push(...attachmentBlocksOfMeta(outcome.meta, attachmentBudget, limits));
          produced.push(...artifactsOfMeta(outcome.meta, use.name, iterations));
          for (const discovered of discoveredToolsOfMeta(outcome.meta)) activate(discovered);
        }
      }
      if (cancelRequested || channel.cancelRequested) {
        // Whatever ran, ran; the transcript keeps the calls without answers
        // and the history builder drops the dangling tool_use next time.
        clearInterval(timer);
        const outcome: TurnOutcome = { status: 'canceled', error: null, iterations, ...totals };
        await store.finishTurn(outcome);
        emit({ type: 'turn_end', turnId: input.turnId, status: 'canceled', error: null });
        channel.close();
        return outcome;
      }
      // Every tool_use must be answered; a break above cannot leave one
      // unanswered because we returned.
      await appendResultsRow([...results, ...attachments], produced);
      if (endTurnAfterRound) {
        clearInterval(timer);
        const outcome: TurnOutcome = { status: 'completed', error: null, iterations, ...totals };
        await store.finishTurn(outcome);
        emit({ type: 'turn_end', turnId: input.turnId, status: 'completed', error: null });
        channel.close();
        return outcome;
      }
      await startNextAssistant();
    }
  } catch (error) {
    log(
      'chat turn crashed: {message}',
      {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'error'
    );
    try {
      return await finalize('failed', 'Something went wrong while answering.', 'failed');
    } catch (finalizeError) {
      log(
        'chat turn failure could not be recorded: {message}',
        {
          message: finalizeError instanceof Error ? finalizeError.message : String(finalizeError),
          stack: finalizeError instanceof Error ? finalizeError.stack : undefined,
        },
        'error'
      );
      clearInterval(timer);
      channel.close();
      return {
        status: 'failed',
        error: 'Something went wrong while answering.',
        iterations,
        ...totals,
      };
    }
  }
}
