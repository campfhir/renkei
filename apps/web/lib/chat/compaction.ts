/**
 * Chat compaction — keeps a long chat's history EXPRESSIBLE within a
 * model's context, the same problem agent memory solves (@renkei/agents,
 * apps/worker-agents/src/memory-compaction.ts) applied to chat_messages
 * instead of agent_memories.
 *
 * A pass folds the oldest messages that sit outside the always-verbatim
 * recent window — and every tool result inside it — into one new
 * chat_summaries row, merging in the previous
 * summary's text (if any) so the chain never needs replaying — only the
 * newest summary is ever read back (latestChatSummary). The folded
 * messages are attributed to the summary that read them (summary_id) and
 * never sent again: buildHistory (request-builder.ts) excludes any message
 * with a summary_id set.
 *
 * Three ways a pass starts, all going through compactChat:
 *  - auto: start-turn.ts checks needsCompaction before every turn's
 *    buildHistory and compacts first when the unfolded history has grown
 *    past the threshold — the guarantee that a turn's own request stays
 *    bounded, not a background sweep. Progress rides the reply turn's own
 *    (already open) channel, ahead of the model's own reply.
 *  - tool: the model calls the chat_compact local tool (compaction-tools.ts)
 *    when it judges the conversation is getting long — the fold itself is
 *    visible on the reply turn's channel as it runs, but its EFFECT (a
 *    smaller history) starts the NEXT turn, since the turn already in
 *    flight built its history before the call.
 *  - user: a person asks in chat, or types /compact — startCompactionTurn
 *    below, which runs the pass on a turn of its own so the person watches
 *    it happen the same way they watch a reply stream in.
 *
 * A pass folds in batches of CHAT_COMPACT_BATCH_MESSAGES rather than one
 * call over the whole fold set: smaller prompts, and — the reason it is
 * batched at all — a real fold-count progress a caller can show, not a
 * simulated one. Batches commit together, not one at a time: a failure
 * partway through throws and nothing is written, so a retry starts over
 * clean rather than compounding a half-applied summary.
 *
 * The recent window keeps the conversation, not the tool output: a pass
 * folds every unfolded tool-results row, however recent, along with the
 * older messages, so what stays verbatim is what the person and the model
 * said. The assistant rows that made those calls stay, and buildHistory
 * drops their now-unanswered tool_use blocks. Keeping the window's raw
 * tool output instead is what made a tool-heavy chat compact sooner and
 * sooner: that output alone could sit near the threshold, so every few
 * new rows started another pass that could never bring the size down.
 *
 * Failure posture matches memory-compaction.ts: a failed or unavailable
 * model leaves every message as it was, for the next check to retry —
 * never a reason to fail the turn that triggered the check.
 */

import { after } from 'next/server';
import { getDataStore } from '@renkei/db';
import { recordLlmCall } from '@renkei/agents/runs';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import {
  ESTIMATE_CHARS_PER_TOKEN as CHARS_PER_TOKEN,
  overCompactionThreshold,
  resolveAgentLlm,
  type LlmContentBlock,
  type ResolvedLlm,
} from '@renkei/agent-llm';
import { resolveChatAccess } from './access';
import { listMessages, type StoredMessage } from './messages';
import { openText, sealText, type ContentCipher } from './content-crypto';
import { createTurn, finishTurn } from './turns';
import { openTurnChannel } from './turn-events';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

/** A chat is compacted once its unfolded history passes this many characters. */
export const CHAT_COMPACT_CHAR_THRESHOLD = 320_000;
/** Messages always sent verbatim, whatever else is folded. */
export const CHAT_COMPACT_KEEP_RECENT = 20;
/** Below this many foldable messages, a pass is not worth the model call. */
export const CHAT_COMPACT_MIN_FOLD = 6;
/** Folded per pass — bounds the summarization call; a backlog drains over several passes. */
const CHAT_COMPACT_MAX_FOLD_MESSAGES = 200;
/** Folded per model call within a pass — small prompts, and real progress between them. */
const CHAT_COMPACT_BATCH_MESSAGES = 25;
/** The ceiling on what one batch's prompt carries, whatever the batch's raw size. */
const CHAT_COMPACT_MAX_TRANSCRIPT_CHARS = 60_000;
/** Per message, inside that transcript — one giant tool result should not crowd out the rest. */
const CHAT_COMPACT_PER_MESSAGE_MAX_CHARS = 4_000;
/** The rolling summary's ceiling, enforced after every batch. */
export const CHAT_SUMMARY_MAX_CHARS = 12_000;

export type ChatSummaryCreator = 'auto' | 'tool' | 'user';

export interface ChatSummaryRow {
  id: string;
  content: string;
  throughSeq: number;
  foldedCount: number;
  createdBy: ChatSummaryCreator;
  createdAt: Date;
}

function creatorOf(value: string): ChatSummaryCreator {
  return value === 'tool' || value === 'user' ? value : 'auto';
}

/** The newest summary — the only one a prompt ever reads (see file header). */
export async function latestChatSummary(
  chatId: string,
  cipher: ContentCipher
): Promise<ChatSummaryRow | null> {
  const row = await getDataStore().chatThreads.latestSummary(chatId);
  if (!row) return null;
  return {
    id: row.id,
    content: openText(row.content, cipher),
    throughSeq: row.throughSeq,
    foldedCount: row.foldedCount,
    createdBy: creatorOf(row.createdBy),
    createdAt: row.createdAt,
  };
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…[clipped]` : text;
}

function blockChars(block: LlmContentBlock): number {
  switch (block.type) {
    case 'text':
      return block.text.length;
    case 'thinking':
      return block.thinking.length;
    case 'redacted_thinking':
      return block.data.length;
    case 'tool_use':
      return block.name.length + JSON.stringify(block.input ?? {}).length;
    case 'tool_result':
      return block.content.length;
    // Bytes ride as base64 but are not text the model reads as context in
    // the same sense; excluded so a legitimate image or PDF attachment
    // never trips the threshold on its own.
    case 'document':
    case 'image':
      return 0;
  }
}

function messageChars(message: StoredMessage): number {
  return message.blocks.reduce((sum, block) => sum + blockChars(block), 0);
}

/** Unfolded, ordered — what a prompt would still send in full right now. */
function unfoldedOf(messages: StoredMessage[]): StoredMessage[] {
  return messages
    .filter((message) => message.summaryId === null && message.status !== 'failed')
    .sort((a, b) => a.seq - b.seq);
}

/** A row that carries tool output — folded by every pass, wherever it sits. */
function isToolResults(message: StoredMessage): boolean {
  return (
    message.kind === 'tool_results' || message.blocks.some((block) => block.type === 'tool_result')
  );
}

/**
 * Where the always-verbatim window starts: the CHAT_COMPACT_KEEP_RECENT-th
 * newest row of conversation, tool-results rows not counted — they fold
 * regardless, so counting them would let a tool-heavy turn crowd what the
 * person and the model actually said out of the window.
 */
function keepFrom(unfolded: StoredMessage[]): number {
  let kept = 0;
  for (let i = unfolded.length - 1; i >= 0; i -= 1) {
    if (isToolResults(unfolded[i])) continue;
    kept += 1;
    if (kept === CHAT_COMPACT_KEEP_RECENT) return i;
  }
  return 0;
}

/**
 * This pass's fold set, in seq order: every row before the verbatim
 * window, plus every tool-results row inside it (see file header).
 *
 * Capped at CHAT_COMPACT_MAX_FOLD_MESSAGES, oldest first, with a backlog
 * draining over later passes. A cap that lands inside the older rows never
 * cuts between a call and its results: a boundary that leaves an
 * assistant row's tool_use folded and the tool_results row after it
 * unfolded hands the next request a result with no call before it, which
 * every provider rejects (request-builder.ts settles the head defensively
 * too; this keeps the boundary clean at the source).
 */
export function foldCandidates(unfolded: StoredMessage[]): StoredMessage[] {
  const start = keepFrom(unfolded);
  const older = unfolded.slice(0, start);
  const toolOutput = unfolded.slice(start).filter(isToolResults);
  if (older.length + toolOutput.length < CHAT_COMPACT_MIN_FOLD) return [];
  if (older.length >= CHAT_COMPACT_MAX_FOLD_MESSAGES) {
    let end = CHAT_COMPACT_MAX_FOLD_MESSAGES;
    while (end < unfolded.length && endsMidRound(unfolded, end)) end += 1;
    return unfolded.slice(0, end);
  }
  return [...older, ...toolOutput.slice(0, CHAT_COMPACT_MAX_FOLD_MESSAGES - older.length)];
}

/** The row before `end` made tool calls, and the row at `end` carries their results. */
function endsMidRound(unfolded: StoredMessage[], end: number): boolean {
  const last = unfolded[end - 1];
  const next = unfolded[end];
  if (!last || !next || last.role !== 'assistant' || next.role !== 'user') return false;
  const calls = new Set(
    last.blocks.flatMap((block) => (block.type === 'tool_use' ? [block.id] : []))
  );
  if (calls.size === 0) return false;
  return next.blocks.some((block) => block.type === 'tool_result' && calls.has(block.toolUseId));
}

/** What the system prompt and tool schemas add to a request, until a turn has measured them. */
const REQUEST_OVERHEAD_TOKENS = 8_000;

/** Tokens of a request's system prompt and tool definitions, from their serialized size. */
export function overheadTokensOf(system: string, tools: unknown): number {
  return Math.ceil((system.length + JSON.stringify(tools).length) / CHARS_PER_TOKEN);
}

export async function getRequestOverhead(chatId: string): Promise<number | null> {
  return getDataStore().chats.getRequestOverhead(chatId);
}

export async function setRequestOverhead(chatId: string, tokens: number): Promise<void> {
  await getDataStore().chats.setRequestOverhead(chatId, tokens);
}

/** What a model can hold, when the operator recorded it (llm_model_configs.settings). */
export interface CompactionBudget {
  /** Context window in tokens; null falls back to the character threshold. */
  contextWindow: number | null;
  /** Room the reply itself needs inside that window. */
  maxOutputTokens: number;
  /** The newest summary, when there is one: a measurement older than it predates the fold. */
  summary?: { createdAt: Date; chars: number } | null;
  /** System prompt plus tool definitions as the chat's last turn built them; null = unknown. */
  overheadTokens?: number | null;
}

/**
 * Tokens the next request will carry. The last finished reply's usage is a
 * measurement, not a guess — everything that call read, plus what it wrote —
 * so only the rows added since are estimated. A measurement taken before
 * the newest fold no longer describes the history, so that case (and a chat
 * with no measured reply yet) estimates from the unfolded text alone.
 */
export function estimateRequestTokens(
  messages: StoredMessage[],
  summary: { createdAt: Date; chars: number } | null,
  overheadTokens: number | null = null
): number {
  const unfolded = unfoldedOf(messages);
  const summaryAt = summary?.createdAt ?? null;
  for (let index = unfolded.length - 1; index >= 0; index -= 1) {
    const message = unfolded[index];
    if (message.role !== 'assistant' || !message.usage || message.status !== 'complete') continue;
    // updatedAt, not createdAt: a reply row opens before a turn's own auto-compaction runs.
    if (summaryAt !== null && message.updatedAt <= summaryAt) break;
    const since = unfolded.slice(index + 1).reduce((sum, later) => sum + messageChars(later), 0);
    return message.usage.inputTokens + message.usage.outputTokens + since / CHARS_PER_TOKEN;
  }
  const chars = unfolded.reduce((sum, message) => sum + messageChars(message), 0);
  return (
    (overheadTokens ?? REQUEST_OVERHEAD_TOKENS) + (chars + (summary?.chars ?? 0)) / CHARS_PER_TOKEN
  );
}

/**
 * Whether a turn about to build its history should compact first. With the
 * model's context window known, it waits until the next request would use
 * most of the room left after the reply — a large-window model is left
 * alone, a small one is caught before it overflows. Without a window it
 * falls back to the fixed character threshold. Either way a pass needs
 * enough foldable messages to be worth its own model call.
 */
export function needsCompaction(messages: StoredMessage[], budget?: CompactionBudget): boolean {
  const unfolded = unfoldedOf(messages);
  if (foldCandidates(unfolded).length < CHAT_COMPACT_MIN_FOLD) return false;
  if (budget?.contextWindow) {
    return overCompactionThreshold(
      estimateRequestTokens(messages, budget.summary ?? null, budget.overheadTokens ?? null),
      { contextWindow: budget.contextWindow, maxOutputTokens: budget.maxOutputTokens }
    );
  }
  const chars = unfolded.reduce((sum, message) => sum + messageChars(message), 0);
  return chars > CHAT_COMPACT_CHAR_THRESHOLD;
}

/** A call, as a transcript names it next to its result. */
function describeCall(block: Extract<LlmContentBlock, { type: 'tool_use' }>): string {
  return `${block.name}(${clip(JSON.stringify(block.input ?? {}), 1_000)})`;
}

/**
 * Every call among `messages`, by id — a tool-results row folded out of
 * the recent window is summarized without the assistant row that made its
 * calls, so its results name the call themselves.
 */
function callsById(messages: StoredMessage[]): Map<string, string> {
  return new Map(
    messages.flatMap((message) =>
      message.blocks.flatMap((block) =>
        block.type === 'tool_use' ? [[block.id, describeCall(block)] as const] : []
      )
    )
  );
}

function renderMessage(message: StoredMessage, calls: Map<string, string>): string {
  const who =
    message.role === 'assistant'
      ? 'Assistant'
      : message.kind === 'tool_results'
        ? 'Tool results'
        : 'Person';
  const parts = message.blocks.flatMap((block): string[] => {
    switch (block.type) {
      case 'text':
        return block.text.trim() ? [block.text] : [];
      case 'tool_use':
        return [`called ${describeCall(block)}`];
      case 'tool_result': {
        const call = calls.get(block.toolUseId);
        return [
          `${block.isError ? 'error result' : 'result'}${call ? ` of ${call}` : ''}: ${clip(block.content, CHAT_COMPACT_PER_MESSAGE_MAX_CHARS)}`,
        ];
      }
      case 'document':
        return [`[attached document: ${block.title ?? block.mediaType}]`];
      case 'image':
        return ['[attached image]'];
      case 'thinking':
      case 'redacted_thinking':
        return [];
    }
  });
  if (parts.length === 0) return '';
  return `${who}: ${clip(parts.join('\n'), CHAT_COMPACT_PER_MESSAGE_MAX_CHARS)}`;
}

function renderTranscript(messages: StoredMessage[], calls: Map<string, string>): string {
  const text = messages
    .map((message) => renderMessage(message, calls))
    .filter((line) => line.length > 0)
    .join('\n\n');
  return clip(text, CHAT_COMPACT_MAX_TRANSCRIPT_CHARS);
}

const COMPACTION_SYSTEM_PROMPT =
  'You are compacting the earlier part of a long chat so it can continue without resending it in full. Merge the ' +
  'earlier summary (if any) and the conversation that follows into ONE updated summary a continuation of this chat ' +
  'can rely on in place of the original messages. Preserve, exactly: file paths created, edited or read; commands ' +
  'run and their outcomes, including errors and how they were fixed; decisions made and why; the current state of ' +
  'any task or plan, including what is still open; identifiers a later turn would need (ids, URLs, branch names, ' +
  'ticket keys, variable or function names). Collapse exploratory back-and-forth and anything with no future value. ' +
  'Write plain compact prose or short bullet lines, oldest first. ' +
  `Stay under ${CHAT_SUMMARY_MAX_CHARS} characters. Reply with the summary text only.`;

export interface CompactProgress {
  foldedSoFar: number;
  totalToFold: number;
}

export interface CompactChatInput {
  chatId: string;
  /** Whose chat it is: the pass's own model calls go on the ledger as theirs. */
  subject: string;
  llm: ResolvedLlm;
  createdBy: ChatSummaryCreator;
  /** The chat's cipher: the rows it reads and the summary it writes. */
  cipher: ContentCipher;
  /** Already-fetched rows, when the caller has them (start-turn.ts does). */
  messages?: StoredMessage[];
  /** Called after each batch — real counts, since a batch is a real unit of work. */
  onProgress?: (progress: CompactProgress) => void;
}

export interface CompactChatResult {
  summaryId: string;
  foldedCount: number;
  throughSeq: number;
}

/** One batch's fold: the running summary in, the updated one out. */
async function foldBatch(
  subject: string,
  llm: ResolvedLlm,
  runningSummary: string | null,
  batch: StoredMessage[],
  calls: Map<string, string>
): Promise<string> {
  const prompt =
    (runningSummary
      ? `Earlier summary:\n${runningSummary}\n\n`
      : 'Earlier summary: (none yet)\n\n') +
    `Conversation to fold in, oldest first:\n${renderTranscript(batch, calls)}`;
  const completion = await llm.provider.complete({
    system: COMPACTION_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    tools: [],
    maxTokens: llm.maxOutputTokens,
    ...(llm.temperature !== undefined ? { temperature: llm.temperature } : {}),
  });
  if (!completion.ok) {
    throw new Error(completion.err.message ?? `model failed (${completion.err.type})`);
  }
  // A fold is a model call like any other: on the ledger under its own
  // purpose, so what keeping a long chat going costs can be told apart
  // from the turns themselves. Best effort, like every ledger write.
  await recordLlmCall({
    subject,
    agentId: null,
    purpose: 'compaction',
    inputTokens: completion.val.usage.inputTokens,
    outputTokens: completion.val.usage.outputTokens,
    ...(completion.val.usage.cacheReadInputTokens !== undefined
      ? { cacheReadInputTokens: completion.val.usage.cacheReadInputTokens }
      : {}),
    ...(completion.val.usage.cacheWriteInputTokens !== undefined
      ? { cacheWriteInputTokens: completion.val.usage.cacheWriteInputTokens }
      : {}),
    model: { provider: llm.providerName, model: llm.model, llmModelId: llm.modelConfigId },
  });
  const summary = completion.val.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
  if (!summary) throw new Error('the model returned an empty summary');
  return clip(summary, CHAT_SUMMARY_MAX_CHARS);
}

/**
 * Runs one compaction pass, or returns null when there is nothing worth
 * folding (fewer than CHAT_COMPACT_MIN_FOLD messages outside the keep-recent
 * window) — distinct from a failure, which throws. Batches run one after
 * another (each reads the previous batch's summary), reporting progress as
 * they go; nothing is written to the database until every batch succeeds.
 */
export async function compactChat(input: CompactChatInput): Promise<CompactChatResult | null> {
  const messages = input.messages ?? (await listMessages(input.chatId, input.cipher));
  const unfolded = unfoldedOf(messages);
  const candidates = foldCandidates(unfolded);
  const calls = callsById(unfolded);
  const total = candidates.length;
  // Reported even for a no-op pass, so a caller watching this turn's
  // channel (startCompactionTurn) always sees at least one update — "there
  // was nothing to fold" is a real outcome, not silence.
  input.onProgress?.({ foldedSoFar: 0, totalToFold: total });
  if (candidates.length < CHAT_COMPACT_MIN_FOLD) return null;

  let runningSummary = (await latestChatSummary(input.chatId, input.cipher))?.content ?? null;
  for (let start = 0; start < candidates.length; start += CHAT_COMPACT_BATCH_MESSAGES) {
    const batch = candidates.slice(start, start + CHAT_COMPACT_BATCH_MESSAGES);
    runningSummary = await foldBatch(input.subject, input.llm, runningSummary, batch, calls);
    input.onProgress?.({ foldedSoFar: Math.min(start + batch.length, total), totalToFold: total });
  }

  // candidates.length >= CHAT_COMPACT_MIN_FOLD (> 0) guarantees the loop
  // above ran at least once, so foldBatch's return replaced the null.
  if (runningSummary === null) throw new Error('unreachable: no batch ran');
  // Candidates are in seq order, so the last is the highest folded.
  const throughSeq = candidates[candidates.length - 1].seq;
  const sealed = sealText(runningSummary, input.cipher);
  if (!sealed.ok) throw new Error(sealed.err.message ?? 'the content key is not configured');
  // The summary, then the folded messages attributed to it (the store
  // writes them in that order).
  const summaryId = await getDataStore().chatThreads.insertSummary({
    chatId: input.chatId,
    content: sealed.val,
    throughSeq,
    foldedCount: candidates.length,
    createdBy: input.createdBy,
    messageIds: candidates.map((message) => message.id),
  });

  return { summaryId, foldedCount: candidates.length, throughSeq };
}

export type StartCompactionError =
  'NOT_FOUND' | 'FORBIDDEN' | 'ALREADY_RUNNING' | 'NO_MODEL' | 'MODEL_ERROR' | 'DB_ERROR';

export interface StartedCompactionTurn {
  turnId: string;
}

/**
 * A compaction pass a PERSON asked for directly (chat text, /compact, or a
 * future button), run on a turn of its own so it streams the same way a
 * reply does: the one-running-turn-per-chat constraint (chat_turns' partial
 * unique index) serializes it against a reply exactly as it would two
 * replies, and the browser's existing turn/EventSource machinery needs no
 * special case to watch it.
 */
export async function startCompactionTurn(input: {
  session: { subject: string; roles: string[] };
  chatId: string;
  /** See StartTurnInput.sendId: a retried /compact gets the pass it started. */
  sendId?: string | null;
  defer?: (task: () => Promise<void>) => void;
}): Promise<Result<StartedCompactionTurn, StartCompactionError>> {
  const defer = input.defer ?? ((task) => after(task));
  const access = await resolveChatAccess(input.session.subject, input.chatId);
  if (!access) return err('NOT_FOUND' as const);
  if (access.role !== 'owner') return err('FORBIDDEN' as const);
  const chat = access.chat;
  const sent = async () =>
    input.sendId ? await getDataStore().chatThreads.turnForSend(chat.id, input.sendId) : null;
  const already = await sent();
  if (already) return ok({ turnId: already.turnId });

  const llmResult = await resolveAgentLlm(chat.llmModelId ?? null);
  if (!llmResult.ok) {
    if (llmResult.err.type !== 'NO_MODEL') {
      logger.warn(
        '{actor} asked to compact the chat "{chat}", but its model could not be resolved ({kind}); nothing was compacted: {error}',
        {
          component: 'chat/compaction',
          ...(await whoIs(input.session.subject)),
          chatId: chat.id,
          chat: chat.title || 'New chat',
          kind: llmResult.err.type,
          error: llmResult.err.message ?? '',
        }
      );
    }
    return err(
      llmResult.err.type === 'NO_MODEL' ? ('NO_MODEL' as const) : ('MODEL_ERROR' as const),
      {
        message: llmResult.err.message,
      }
    );
  }
  const llm = llmResult.val;

  const turn = await createTurn({
    chatId: chat.id,
    llmModelId: llm.modelConfigId,
    thinkingBudget: null,
    kind: 'compaction',
    sendId: input.sendId ?? null,
  });
  if (!turn.ok) {
    // Two tries of one /compact at once: the other started it.
    const raced = turn.err.type === 'ALREADY_RUNNING' ? await sent() : null;
    if (raced) return ok({ turnId: raced.turnId });
    return err(
      turn.err.type === 'ALREADY_RUNNING' ? ('ALREADY_RUNNING' as const) : ('DB_ERROR' as const),
      {
        message: turn.err.message,
      }
    );
  }
  const turnId = turn.val;
  defer(() =>
    runCompactionTurn({
      subject: input.session.subject,
      chatId: chat.id,
      turnId,
      llm,
      cipher: access.cipher,
    })
  );
  return ok({ turnId });
}

async function runCompactionTurn(input: {
  subject: string;
  chatId: string;
  turnId: string;
  llm: ResolvedLlm;
  cipher: ContentCipher;
}): Promise<void> {
  const channel = openTurnChannel(input.turnId);
  let status: 'completed' | 'failed' = 'completed';
  let error: string | null = null;
  try {
    await compactChat({
      chatId: input.chatId,
      subject: input.subject,
      llm: input.llm,
      createdBy: 'user',
      cipher: input.cipher,
      onProgress: (progress) =>
        channel.emit({ type: 'compaction_progress', turnId: input.turnId, ...progress }),
    });
  } catch (caught) {
    status = 'failed';
    error = caught instanceof Error ? caught.message : String(caught);
    logger.warn(
      'the compaction {actor} asked for failed; the chat is left as it was and the turn shows the error: {message}',
      {
        component: 'chat/compaction',
        ...(await whoIs(input.subject)),
        chatId: input.chatId,
        turnId: input.turnId,
        message: error,
      }
    );
  }
  await finishTurn(input.turnId, {
    status,
    error,
    iterations: 0,
    inputTokens: 0,
    outputTokens: 0,
  });
  channel.emit({ type: 'turn_end', turnId: input.turnId, status, error });
  channel.close();
}
