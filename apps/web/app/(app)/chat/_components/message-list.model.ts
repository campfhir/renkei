import { friendlyToolName } from '@/lib/tool-name';
import type { CompactionProgress, SubagentProgress } from '@/lib/chat/stream-events';
import type { Segment, ToolResult, WorkStep } from '@/lib/chat/segment';
import { contextCopyText, promptText, replyCalls, replyCopyText } from '@/lib/chat/copy-text';
import { IMAGE_TOOL } from '@/lib/chat/image-size';
import { imageArtifactFor } from '@/lib/chat/image-artifact';
import type {
  AttachmentView,
  ChatBlock,
  ChatMessageView,
  ToolPermissionDecision,
  TurnView,
} from '@/lib/chat/views';
import { formatDurationMs } from '@/lib/duration';
import { parseCommitResult } from '@/lib/code/chat-commits';
import {
  milestoneSentence,
  milestoneSummary,
  type MilestoneLink,
  type MilestoneState,
} from '@/lib/code/milestones';
import { codeToolLabel, gitGlyphFor } from '@/lib/code/tool-labels';
import { parseTaskCompletion, TASK_COMPLETE_TOOL } from '@/lib/chat/auto-mode';
import { CHAT_RENAME_TOOL } from '@/lib/chat/titles';
import { CHAT_DELEGATE_TOOL, CODE_ASK_BOT_TOOL, isSubagentTool } from '@/lib/chat/subagent-tools';

export type Call = Extract<WorkStep, { kind: 'call' }>;
export type ToolUseBlock = Extract<ChatBlock, { type: 'tool_use' }>;

export interface TurnGroup {
  key: string;
  prompts: ChatMessageView[];
  replies: ChatMessageView[];
}

export function groupTurns(messages: ChatMessageView[]): TurnGroup[] {
  const groups: TurnGroup[] = [];
  for (const message of messages) {
    const key = message.turnId ?? message.id;
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, prompts: [], replies: [] };
      groups.push(group);
    }
    if (message.kind === 'prompt') group.prompts.push(message);
    else group.replies.push(message);
  }
  return groups;
}

export function resultsById(messages: ChatMessageView[]): Map<string, ToolResult> {
  const map = new Map<string, ToolResult>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_result') map.set(block.toolUseId, block);
    }
  }
  return map;
}

/**
 * why: the file a call kept carries its tool_results row's id, which is how
 * its picture is found again (lib/chat/image-artifact.ts).
 */
export function resultRowsById(messages: ChatMessageView[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_result') map.set(block.toolUseId, message.id);
    }
  }
  return map;
}

/**
 * invariant: pixels. This close to the foot still counts as reading the
 * latest.
 */
export const PIN_SLACK_PX = 48;

export function isAtBottom(box: {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight < PIN_SLACK_PX;
}

/**
 * invariant: counts the agent's own words, never a tool call, a thought or a
 * note. One per block of prose, which is how the thread draws them
 * (lib/chat/segment.ts), so the nth passage here is the nth one on screen.
 */
export function replyTextCount(messages: ChatMessageView[]): number {
  let count = 0;
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const block of message.blocks) {
      if (block.type === 'text' && block.text.trim()) count += 1;
    }
  }
  return count;
}

/**
 * invariant: 'none' while the reader is at the bottom; 'latest' once they
 * have scrolled up; 'message' when the agent has written since they left.
 *
 * why: 'message' goes to the new message's top, so they read it from the
 * start rather than land on its end.
 */
export type JumpOffer = 'none' | 'latest' | 'message';

/**
 * invariant: `leftAt` is how many passages the agent had written when the
 * reader left the bottom; null while they are there.
 */
export function jumpOffer(messages: ChatMessageView[], leftAt: number | null): JumpOffer {
  if (leftAt === null) return 'none';
  return replyTextCount(messages) > leftAt ? 'message' : 'latest';
}

/**
 * invariant: counts from 0. It is the first passage written since the reader
 * left.
 */
export function jumpAnchor(messages: ChatMessageView[], leftAt: number | null): number | null {
  return jumpOffer(messages, leftAt) === 'message' ? leftAt : null;
}

export function jumpLabel(offer: JumpOffer): string {
  return offer === 'message' ? 'Jump to the new message' : 'Jump to latest';
}

export function turnErrorLine(turn: TurnView | null): string | null {
  if (!turn || turn.status === 'running' || turn.status === 'completed') return null;
  return turn.error || null;
}

/** invariant: a null `percent` means there is no count to show. */
export function compactionView(progress: CompactionProgress): {
  label: string;
  percent: number | null;
} {
  const { status, foldedSoFar, totalToFold } = progress;
  const percent = totalToFold > 0 ? Math.round((foldedSoFar / totalToFold) * 100) : null;
  const label =
    status === 'running'
      ? percent !== null
        ? `Compacting the conversation… ${foldedSoFar} of ${totalToFold}`
        : 'Compacting the conversation…'
      : status === 'failed'
        ? 'Compaction failed.'
        : totalToFold > 0
          ? `Compacted ${totalToFold} earlier message${totalToFold === 1 ? '' : 's'} into a summary.`
          : 'Nothing to compact — the conversation is already tight.';
  return { label, percent };
}

/**
 * why: while the turn runs these are still in flight, whatever the stream
 * said. A snapshot (a reconnect, a phone coming back to the tab) clears
 * `pendingToolCalls`, and only the last segment counts as the tail, so an
 * earlier sub-agent card, still working beside a later one, would otherwise
 * read "failed".
 *
 * invariant: calls of an earlier row always have their results by the time
 * the model went on, so only the latest row can hold any that are open.
 */
export function openCallsOfLatestRow(
  messages: ChatMessageView[],
  results: ReadonlyMap<string, ToolResult>
): Set<string> {
  let open = new Set<string>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    const uses = message.blocks.filter((block) => block.type === 'tool_use');
    if (uses.length === 0) continue;
    open = new Set(uses.filter((block) => !results.has(block.id)).map((block) => block.id));
  }
  return open;
}

export function askedCall(messages: ChatMessageView[], toolUseId: string): ToolUseBlock | null {
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_use' && block.id === toolUseId) return block;
    }
  }
  return null;
}

export interface CallContext {
  /**
   * invariant: the tool_use id the turn is parked behind, waiting for
   * permission.
   */
  waitingOn: string | null;

  pendingToolCalls: readonly string[];
  /** invariant: the step is at the live end of a streaming reply. */
  live: boolean;
}

/**
 * why: a call with no result that is neither waiting nor running reads as
 * done ("Called X"): in a fold, the run went on.
 */
export function foldCallState(step: Call, context: CallContext): MilestoneState {
  if (step.result) return step.result.isError ? 'failed' : 'done';
  if (context.waitingOn === step.block.id) return 'waiting';
  if (context.live || context.pendingToolCalls.includes(step.block.id)) return 'pending';
  return 'done';
}

/**
 * why: unlike a fold's step, a call left with no result at all failed: a card
 * (a sub-agent, a milestone, an image) stands for the call alone, and nothing
 * came back. One still open in the latest row of a streaming reply is
 * running.
 */
export function cardState(
  step: Call,
  context: CallContext & { streaming: boolean; inFlight: ReadonlySet<string> }
): MilestoneState {
  const state = foldCallState(step, {
    ...context,
    live: context.live || (context.streaming && context.inFlight.has(step.block.id)),
  });
  return state === 'done' && !step.result ? 'failed' : state;
}

export function toolLabel(name: string): string {
  return codeToolLabel(name)?.label ?? friendlyToolName(name, null);
}

/**
 * invariant: `code` marks a label that is a path or a command, set in
 * monospace. `subject` is what the call is about, carried after the tool's
 * name.
 *
 * example: "Read lib/config.ts" (a verb and a code label); "Search issues ·
 * project = OPS" (a label and a subject).
 */
export type CallLine =
  | { kind: 'sentence'; text: string }
  | { kind: 'verb'; verb: string; label: string; subject?: string; code?: boolean };

/**
 * why: the whole input is a fold away, so the line carries no more than this
 * many characters of it.
 */
const SUBJECT_MAX = 80;
/** invariant: most telling first. */
const SUBJECT_KEYS = [
  'path',
  'command',
  'pattern',
  'query',
  'q',
  'jql',
  'search',
  'url',
  'title',
  'name',
  'subject',
  'key',
  'issueKey',
  'issue_key',
  'note',
  'summary',
  'id',
];

function oneLine(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const line = value.replace(/\s+/g, ' ').trim();
  if (!line) return null;
  return line.length <= SUBJECT_MAX ? line : `${line.slice(0, SUBJECT_MAX - 1)}…`;
}

/**
 * invariant: null when the input does not say, or has not arrived yet while
 * the call is still streaming.
 */
export function callSubject(name: string, input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const record: Record<string, unknown> = { ...input };
  if (name === 'code_move_file') {
    const from = oneLine(record.from);
    const to = oneLine(record.to);
    return from && to ? `${from} → ${to}` : (from ?? to);
  }
  if (name === 'code_grep') {
    const pattern = oneLine(record.pattern);
    const where = oneLine(record.path);
    return pattern && where ? `${pattern} in ${where}` : pattern;
  }
  for (const key of SUBJECT_KEYS) {
    const found = oneLine(record[key]);
    if (found) return found;
  }
  return null;
}

export function callLine(name: string, state: MilestoneState, input?: unknown): CallLine {
  const own = codeToolLabel(name);
  const sentence =
    own &&
    state !== 'waiting' &&
    (state === 'pending' ? own.pending : state === 'done' ? own.done : own.failed);
  if (sentence) return { kind: 'sentence', text: sentence };
  const subject = callSubject(name, input);
  if (own?.act && (state === 'pending' || state === 'done')) {
    const verb = state === 'pending' ? own.act.doing : own.act.done;
    return subject
      ? { kind: 'verb', verb: `${verb} `, label: subject, code: true }
      : { kind: 'sentence', text: `${verb} ${own.act.object}` };
  }
  const verb =
    // why: a tool's name says what is happening ("Send email", "Create
    // request"), so under way or done the line is the name and no more.
    state === 'failed' ? 'Failed: ' : state === 'waiting' ? 'Waiting for permission to call ' : '';
  return { kind: 'verb', verb, label: toolLabel(name), ...(subject ? { subject } : {}) };
}

export type ToolIcon =
  | 'package'
  | 'check'
  | 'pencil'
  | 'memory'
  | 'gitClone'
  | 'gitCommit'
  | 'gitPush'
  | 'gitPull'
  | 'gitBranch'
  | 'gitCheckout'
  | 'gitMerge'
  | 'gitRebase'
  | 'gitStash'
  | 'gitPullRequest'
  | 'diff'
  | 'terminal'
  | 'group'
  | 'file'
  | 'history'
  | 'image'
  | 'tool';

const GIT_ICONS = {
  clone: 'gitClone',
  commit: 'gitCommit',
  push: 'gitPush',
  pull: 'gitPull',
  branch: 'gitBranch',
  checkout: 'gitCheckout',
  merge: 'gitMerge',
  rebase: 'gitRebase',
  stash: 'gitStash',
  pullRequest: 'gitPullRequest',
} as const;

/**
 * why: memory tools and recalling another chat get glyphs of their own, so
 * the two verbs a person actually cares about (something was remembered, an
 * old chat was reached into) stand out from the general run of tool calls at
 * a glance.
 */
export function toolIconFor(name: string): ToolIcon {
  if (name === 'chat_compact') return 'package';
  if (name === TASK_COMPLETE_TOOL) return 'check';
  if (name === CHAT_RENAME_TOOL) return 'pencil';
  if (name.startsWith('space_memory_') || name.startsWith('chat_memory_')) return 'memory';
  const git = gitGlyphFor(name);
  if (git) return GIT_ICONS[git];
  if (name === 'code_write_file' || name === 'code_edit_file') return 'diff';
  if (name === 'code_run') return 'terminal';
  if (isSubagentTool(name)) return 'group';
  if (name.startsWith('code_')) return 'file';
  if (name === 'chat_recall_chats') return 'history';
  if (name === IMAGE_TOOL) return 'image';
  return 'tool';
}

export function callInputText(block: ToolUseBlock): string {
  return block.partialJson ?? JSON.stringify(block.input, null, 2);
}

/**
 * why: one is picked per run and kept for it (`thinkingWord`), so a long
 * think reads as one thing and the next as another.
 *
 * invariant: none carries dots of its own; the line already draws them.
 */
export const THINKING_WORDS = [
  'Thinking',
  'Pondering',
  'Mulling it over',
  'Working it out',
  'Chewing on it',
  'Connecting the dots',
  'Weighing it up',
  'Puzzling it out',
] as const;

/**
 * invariant: the seed is the reply and the run's place in it, so the same run
 * always reads the same, across renders and reloads.
 */
export function thinkingWord(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return THINKING_WORDS[hash % THINKING_WORDS.length] ?? THINKING_WORDS[0];
}

export type FoldLabel =
  | { kind: 'waiting'; name: string; line: CallLine }
  | { kind: 'pending'; name: string; line: CallLine }
  | { kind: 'thinking'; word: string }
  | { kind: 'summary'; text: string };

export interface WorkFoldView {
  /** invariant: leaves out thinking with no text, which has nothing to show. */
  shown: WorkStep[];
  callCount: number;
  /** invariant: the most recently resolved call failed. */
  failed: boolean;
  icon: 'brain' | 'tool';
  label: FoldLabel;
  /**
   * invariant: false when there is nothing to unfold; the fold is then a
   * plain line.
   */
  foldable: boolean;
}

/**
 * why: only the most recently resolved call decides the error styling, so an
 * early failure a later call superseded does not paint the whole group red.
 */
export function workFoldView(
  steps: WorkStep[],
  context: CallContext & { modelMs: number; seed?: string }
): WorkFoldView {
  const shown = steps.filter((step) => step.kind !== 'thinking' || step.text.trim() !== '');
  const calls = shown.filter((step): step is Call => step.kind === 'call');
  const thought = shown.some((step) => step.kind !== 'call');
  const lastResolvedCall = [...calls].reverse().find((step) => step.result);
  const failed = lastResolvedCall?.result?.isError ?? false;
  const current = steps[steps.length - 1];

  let label: FoldLabel;
  if (context.live && current) {
    const state = current.kind === 'call' ? foldCallState(current, context) : null;
    label =
      current.kind === 'call' && state === 'waiting'
        ? {
            kind: 'waiting',
            name: current.block.name,
            line: callLine(current.block.name, 'waiting', current.block.input),
          }
        : current.kind === 'call' && state === 'pending'
          ? {
              kind: 'pending',
              name: current.block.name,
              line: callLine(current.block.name, 'pending', current.block.input),
            }
          : { kind: 'thinking', word: thinkingWord(context.seed ?? '') };
  } else {
    const parts: string[] = [];
    if (thought) parts.push('Thought');
    if (calls.length > 0) parts.push(`${calls.length} tool call${calls.length === 1 ? '' : 's'}`);
    // why: the model's own calls are timed apart from the tools they waited
    // on, so a slow reply can be read as "thinking" or "a slow tool" from the
    // line itself.
    const toolMs = calls.reduce((sum, step) => sum + (step.result?.durationMs ?? 0), 0);
    const timing: string[] = [];
    if (context.modelMs > 0) timing.push(`${formatDurationMs(context.modelMs)} thinking`);
    if (toolMs > 0) timing.push(`${formatDurationMs(toolMs)} in tools`);
    if (timing.length > 0) parts.push(timing.join(', '));
    label = { kind: 'summary', text: parts.length > 0 ? parts.join(' · ') : 'Thought' };
  }
  return {
    shown,
    callCount: calls.length,
    failed,
    icon: calls.length === 0 ? 'brain' : 'tool',
    label,
    foldable: shown.length > 0,
  };
}

/** why: a wake note ends on this for the model; the person has no use for it. */
const CARRY_ON = /\s*Carry on from here[^\n]*$/;

/**
 * why: a note the app wrote to wake the chat (a task wait finishing, a sleep
 * ending, a pull request's update) is written for the model, with every
 * task's result or a review's words in it. The thread shows its first line
 * and folds the rest under it.
 *
 * invariant: a null `detail` means the note is that one line.
 */
export function wakeNoteView(text: string): { headline: string; detail: string | null } {
  const lines = text.replace(CARRY_ON, '').trim().split('\n');
  const headline = (lines[0] ?? '').trim().replace(/:$/, '.');
  const detail = lines.slice(1).join('\n').trim();
  return { headline, detail: detail || null };
}

export function replyEndNote(
  last: ChatMessageView
): { tone: 'error' | 'quiet'; text: string } | null {
  if (last.status === 'failed' && last.error) return { tone: 'error', text: last.error };
  if (last.status === 'canceled') return { tone: 'quiet', text: 'Stopped.' };
  if (last.status === 'interrupted') return { tone: 'quiet', text: 'Interrupted.' };
  return null;
}

/**
 * invariant: a file belongs to the reply whose tool_results row carried it. A
 * picture already drawn in its image call's own card is not drawn twice.
 */
export function inlineArtifacts(
  messages: ChatMessageView[],
  segments: Segment[],
  artifacts: readonly AttachmentView[],
  resultRows: ReadonlyMap<string, string>
): AttachmentView[] {
  const rows = new Set(messages.map((message) => message.id));
  const produced = artifacts.filter(
    (artifact) => artifact.messageId && rows.has(artifact.messageId)
  );
  const drawn = new Set<string>();
  for (const part of segments) {
    if (part.kind !== 'image') continue;
    const image = imageArtifactFor(
      part.step.block.id,
      resultRows,
      artifacts,
      part.step.result?.content ?? ''
    );
    if (image) drawn.add(image.id);
  }
  return produced.filter((artifact) => !drawn.has(artifact.id));
}

export interface CopyChoice {
  label: string;
  text: string;
}

/**
 * why: the prose alone is what most people copy a reply for. The fuller
 * copies (lib/chat/copy-text.ts) sit behind the chevron, each offered only
 * when it differs: with calls only when there were calls, with the prompt
 * only when there is one.
 */
export function replyCopies(
  segments: Segment[],
  prompts: ChatMessageView[]
): { text: string; more: CopyChoice[] } {
  const more: CopyChoice[] = [];
  if (replyCalls(segments).length > 0) {
    more.push({
      label: 'Copy with tool calls',
      text: replyCopyText(segments, { toolCalls: true }),
    });
  }
  if (prompts.some((prompt) => promptText(prompt) !== '')) {
    more.push({ label: 'Copy with context', text: contextCopyText(prompts, segments) });
  }
  return { text: replyCopyText(segments), more };
}

export function showsReplyActions(copyText: string, streaming: boolean): boolean {
  return copyText !== '' && !streaming;
}

export function copyMenu(text: string, more: CopyChoice[]): CopyChoice[] {
  return more.length > 0 ? [{ label: 'Copy text only', text }, ...more] : [];
}

export interface CopyState {
  copied: boolean;
  menuOpen: boolean;
}

export type CopyAction =
  | { type: 'toggle-menu' }
  | { type: 'close-menu' }
  | { type: 'picked' }
  | { type: 'copied' }
  | { type: 'copied-expired' };

export const COPIED_MS = 1500;

export const initialCopyState: CopyState = { copied: false, menuOpen: false };

export function copyReducer(state: CopyState, action: CopyAction): CopyState {
  switch (action.type) {
    case 'toggle-menu':
      return { ...state, menuOpen: !state.menuOpen };
    case 'close-menu':
    case 'picked':
      return state.menuOpen ? { ...state, menuOpen: false } : state;
    case 'copied':
      return { ...state, copied: true };
    case 'copied-expired':
      return state.copied ? { ...state, copied: false } : state;
  }
}

export function listenState(
  playingKey: string | null,
  paused: boolean,
  key: string
): 'idle' | 'paused' | 'playing' {
  if (playingKey !== key) return 'idle';
  return paused ? 'paused' : 'playing';
}

/** invariant: the first line that is not blank. */
function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim()) ?? '';
}

export interface SubagentCardView {
  task: string;
  instructions: string;
  /**
   * invariant: an ordinary chat's sub-agent only ever reads; a code space's
   * says so per task.
   */
  readOnly: boolean;
  /** invariant: the model the orchestrator picked; empty when it picked none. */
  model: string;
  sentence: string;
  running: boolean;
  /** invariant: the stream's progress, only while it works. */
  live: SubagentProgress | null;
  /**
   * invariant: the folded line after the sentence: progress, the report's
   * first line, or the task's.
   */
  inline: string;
  /**
   * invariant: the task of the chat's list it was handed, as "#3"; null when
   * it was handed none.
   */
  taskRef: string | null;
  /** example: "2 of 8 model calls · 1 tool call", while it works. */
  liveCounts: string | null;
  /** invariant: what it last reached for, only while it works. */
  lastTool: string | null;
  transcriptLabel: string;
}

/**
 * example: "Reading a file", "Pushing to the remote". A tool with no words of
 * its own reads as its name.
 */
export function toolDoing(name: string): string {
  const own = codeToolLabel(name);
  if (own?.doing) return own.doing;
  if (own?.act) return `${own.act.doing} ${own.act.object}`;
  // invariant: a step with words of its own (a push, a pull request) says
  // them; any other is named.
  const sentence = milestoneSentence(name, 'pending');
  return sentence.startsWith('Calling ') ? toolLabel(name) : sentence;
}

/**
 * why: the run puts a line of counts before a bot's answer
 * (lib/chat/subagent.ts); what the bot said is the answer without it.
 */
export function botReply(content: string): string {
  const at = content.indexOf('\nReport:\n');
  return at < 0 ? content : content.slice(at + '\nReport:\n'.length);
}

/** example: 3 and "#3" read "#3"; an id reads as null. */
function taskRefOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return `#${value}`;
  if (typeof value === 'string' && /^#?\d+$/.test(value.trim()))
    return `#${value.trim().replace(/^#/, '')}`;
  return null;
}

/**
 * invariant: `elapsed` is how long it has been (or was) at work, already
 * formatted; null when unknown.
 */
export function subagentCardView(
  step: Call,
  state: MilestoneState,
  progress: SubagentProgress | null,
  elapsed: string | null
): SubagentCardView {
  const input =
    typeof step.block.input === 'object' && step.block.input !== null ? step.block.input : {};
  const record: {
    task?: unknown;
    readOnly?: unknown;
    instructions?: unknown;
    model?: unknown;
    background?: unknown;
    task_id?: unknown;
    name?: unknown;
  } = input;
  // why: one of the person's bots, asked in a code space
  // (lib/code/bot-ask.ts), reads under its name, not as a helper bot.
  const bot =
    step.block.name === CODE_ASK_BOT_TOOL && typeof record.name === 'string'
      ? record.name.trim().slice(0, 80)
      : '';
  const task = typeof record.task === 'string' ? record.task.trim() : '';
  const instructions = typeof record.instructions === 'string' ? record.instructions.trim() : '';
  const readOnly = record.readOnly === true || step.block.name === CHAT_DELEGATE_TOOL;
  const model = typeof record.model === 'string' ? record.model.trim() : '';
  // why: a bot's card leads with what the bot said, not with the run's
  // counts.
  const reportLine = step.result
    ? firstLine(bot ? botReply(step.result.content) : step.result.content)
    : '';
  const running = state === 'pending' || state === 'waiting';
  const background = record.background === true;
  const taskRef = taskRefOf(record.task_id);
  // why: a background sub-agent's call answers as it starts
  // (lib/chat/chat-delegate.ts), so the card knows how it is doing only from
  // the stream, while there is one.
  const backgroundSentence =
    progress?.status === 'running'
      ? 'Helper bot working in the background'
      : progress?.status === 'completed'
        ? 'Background helper bot finished'
        : progress?.status === 'failed'
          ? 'Background helper bot failed'
          : progress?.status === 'interrupted'
            ? 'Background helper bot stopped'
            : 'Helper bot sent to work in the background';
  const sentence =
    state === 'waiting'
      ? bot
        ? `Waiting for permission to ask ${bot}`
        : 'Waiting for permission to start a helper bot'
      : state === 'pending'
        ? bot
          ? `${bot} is working`
          : readOnly
            ? 'Helper bot investigating'
            : 'Helper bot working'
        : state === 'failed'
          ? bot
            ? `${bot} could not finish`
            : 'The helper bot failed'
          : // why: its report completes its task in the chat's task list, not
            // this card.
            background
            ? backgroundSentence
            : bot
              ? `${bot} replied`
              : 'Helper bot reported';
  const live = progress && progress.status === 'running' ? progress : null;
  const plural = (n: number) => (n === 1 ? '' : 's');
  // why: folded, the line says what matters now: what it is doing and how far
  // it is while it works; its report once back; before that, what it was
  // asked. A background one names its task, where its report will land.
  const onTask = taskRef ? `on task ${taskRef}` : null;
  const inline = live
    ? [
        ...(background && onTask ? [onTask] : []),
        live.lastTool ? toolDoing(live.lastTool) : 'Starting',
        `step ${live.steps} of ${live.maxSteps}`,
        ...(elapsed ? [elapsed] : []),
      ].join(' · ')
    : !running && reportLine && !background
      ? reportLine
      : background && onTask
        ? `${onTask} · ${firstLine(task)}`
        : firstLine(task);
  return {
    task,
    instructions,
    readOnly,
    model,
    sentence,
    running,
    live,
    inline,
    taskRef,
    liveCounts: live
      ? `${live.steps} of ${live.maxSteps} model call${plural(live.maxSteps)} · ${live.toolCalls} tool call${plural(live.toolCalls)}`
      : null,
    lastTool: live?.lastTool ? toolDoing(live.lastTool) : null,
    transcriptLabel: running
      ? bot
        ? `Follow ${bot}`
        : 'Follow the helper bot'
      : 'View transcript',
  };
}

export interface MilestoneCardView {
  sentence: string;
  /**
   * invariant: the tool's first line, a commit's sha and subject, or the
   * task's summary.
   */
  headline: string | null;
  commit: { sha: string; branch: string; subject: string } | null;
  /** invariant: a failed call's first line; null when it did not fail. */
  failLine: string | null;
  /**
   * invariant: the folded line after the sentence: the failure, else the
   * headline.
   */
  inline: string | null;
  tone: 'failed' | 'busy' | 'needs-input' | 'complete' | 'done';
  link: MilestoneLink | null;

  canShowCommit: boolean;
}

/**
 * invariant: a milestone's actions (the host's link, a commit's View diff)
 * show only once it is done.
 */
export function milestoneCardView(
  step: Call,
  state: MilestoneState,
  canOpenCommits: boolean
): MilestoneCardView {
  const name = step.block.name;
  const isTaskEnd = name === TASK_COMPLETE_TOOL;
  const completion = isTaskEnd ? parseTaskCompletion(step.block.input) : null;
  const resultText = step.result?.content ?? '';
  const ok = step.result !== null && !step.result.isError;
  const summary = ok ? milestoneSummary(resultText) : null;
  const commit = name === 'code_git_commit' && ok ? parseCommitResult(resultText) : null;
  const sentence = isTaskEnd
    ? state === 'done'
      ? completion?.outcome === 'needs_input'
        ? 'Needs your input'
        : 'Task complete'
      : state === 'failed'
        ? 'The task could not be marked complete'
        : 'Marking the task complete'
    : milestoneSentence(name, state);
  const headline = isTaskEnd
    ? completion?.summary || null
    : commit
      ? `${commit.sha} ${commit.subject}`.trim()
      : (summary?.headline ?? null);
  const tone =
    state === 'failed'
      ? 'failed'
      : state === 'pending' || state === 'waiting'
        ? 'busy'
        : isTaskEnd
          ? completion?.outcome === 'needs_input'
            ? 'needs-input'
            : 'complete'
          : 'done';
  const failLine = step.result?.isError ? firstLine(resultText) || 'The call failed.' : null;
  const done = state === 'done';
  return {
    sentence,
    headline,
    commit: commit ? { sha: commit.sha, branch: commit.branch, subject: commit.subject } : null,
    failLine,
    inline: failLine ?? headline,
    tone,
    link: done ? (summary?.link ?? null) : null,
    canShowCommit: done && commit !== null && canOpenCommits,
  };
}

/**
 * invariant: one menu open at a time; choosing from it, or pressing a main
 * button, closes it. While an answer is on its way every button is off and
 * the one pressed says so; a refused answer puts the buttons back and says
 * why. On success the stream takes the card away.
 *
 * security: a tool the organization locks as high risk can only be allowed
 * once, so its allow arrow is gone and the card says why. "Block in this
 * chat" and "Block always" also keep the tool from being offered again.
 */
export type PermissionSide = 'allow' | 'deny';

export interface PermissionCardState {
  busy: ToolPermissionDecision | null;
  error: string | null;
  menu: PermissionSide | null;
}

export type PermissionCardAction =
  | { type: 'decide'; decision: ToolPermissionDecision }
  | { type: 'refused'; error: string }
  | { type: 'toggle-menu'; side: PermissionSide }
  | { type: 'close-menu' };

export const initialPermissionCardState: PermissionCardState = {
  busy: null,
  error: null,
  menu: null,
};

export function permissionCardReducer(
  state: PermissionCardState,
  action: PermissionCardAction
): PermissionCardState {
  switch (action.type) {
    case 'decide':
      // invariant: one answer at a time. A second press while one is in
      // flight is nothing.
      return state.busy ? state : { busy: action.decision, error: null, menu: null };
    case 'refused':
      return { busy: null, error: action.error, menu: null };
    case 'toggle-menu':
      if (state.busy) return state;
      return { ...state, menu: state.menu === action.side ? null : action.side };
    case 'close-menu':
      return state.menu === null ? state : { ...state, menu: null };
  }
}

const DECISION_LABELS: Record<ToolPermissionDecision, [idle: string, busy: string]> = {
  once: ['Allow once', 'Allowing…'],
  chat: ['Allow in this chat', 'Allowing…'],
  always: ['Always allow', 'Allowing…'],
  deny: ['Deny', 'Denying…'],
  'deny-chat': ['Block in this chat', 'Blocking…'],
  'deny-always': ['Block always', 'Blocking…'],
};

export const DECISION_HINTS: Partial<Record<ToolPermissionDecision, string>> = {
  chat: 'Only here',
  always: 'Every chat · change in Preferences',
  'deny-chat': 'Only here · undo in Tools',
  'deny-always': 'Every chat · change in Preferences',
};

/**
 * why: one tick here, two ticks everywhere; a do-not-enter sign here, and the
 * solid raised hand, the loudest of the four, for blocking everywhere.
 */
export type PermissionGlyph = 'check' | 'double-check' | 'hand' | 'ban';

const DECISION_GLYPHS: Partial<Record<ToolPermissionDecision, PermissionGlyph>> = {
  chat: 'check',
  always: 'double-check',
  'deny-chat': 'ban',
  'deny-always': 'hand',
};

export interface PermissionChoice {
  decision: ToolPermissionDecision;
  label: string;
  hint: string | null;
  glyph: PermissionGlyph;
}

export interface PermissionSplitButton {
  side: PermissionSide;
  main: { decision: ToolPermissionDecision; label: string };
  /** invariant: empty when there is no arrow. */
  more: PermissionChoice[];
  menuOpen: boolean;
  disabled: boolean;
}

export function permissionButtons(
  state: PermissionCardState,
  locked = false
): PermissionSplitButton[] {
  const label = (decision: ToolPermissionDecision) =>
    DECISION_LABELS[decision][state.busy === decision ? 1 : 0];
  const choice = (decision: ToolPermissionDecision): PermissionChoice => ({
    decision,
    label: label(decision),
    hint: DECISION_HINTS[decision] ?? null,
    glyph: DECISION_GLYPHS[decision] ?? 'check',
  });
  const disabled = state.busy !== null;
  // why: the lasting answers live in the menus, and the menu that held one
  // has closed while it is on its way, so the main button says so.
  const mainLabel = (main: ToolPermissionDecision, side: ToolPermissionDecision[]) => {
    const pressed = side.find((decision) => decision === state.busy);
    return pressed ? DECISION_LABELS[pressed][1] : label(main);
  };
  const allowMore: ToolPermissionDecision[] = locked ? [] : ['chat', 'always'];
  const denyMore: ToolPermissionDecision[] = ['deny-chat', 'deny-always'];
  return [
    {
      side: 'allow',
      main: { decision: 'once', label: mainLabel('once', ['once', ...allowMore]) },
      more: allowMore.map(choice),
      menuOpen: !disabled && state.menu === 'allow' && allowMore.length > 0,
      disabled,
    },
    {
      side: 'deny',
      main: { decision: 'deny', label: mainLabel('deny', ['deny', ...denyMore]) },
      more: denyMore.map(choice),
      menuOpen: !disabled && state.menu === 'deny',
      disabled,
    },
  ];
}

export function permissionCardText(
  name: string,
  canDecide: boolean,
  call: ToolUseBlock | null,
  locked = false
): { lead: string; action: string; input: string | null; locked: string | null } {
  return {
    lead: canDecide ? 'Allow this?' : 'Waiting for the owner',
    action: toolLabel(name).toLowerCase(),
    input: call ? JSON.stringify(call.input, null, 2) : null,
    locked: locked ? 'Locked by your organization: asks every time' : null,
  };
}
