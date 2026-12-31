/**
 * How a chat thread's messages read, with no React and no DOM: which rows
 * make one turn, what each tool call's line and card say and in which
 * state, what a run of work folds into, what a sub-agent's or a
 * milestone's card shows, what Copy offers, what the permission card's
 * buttons say while an answer is on its way, and when the reader counts
 * as "at the bottom". message-list.tsx renders from these and keeps the
 * scroller, the clipboard and the timers. Tested in
 * message-list.model.test.ts.
 *
 * What a reply is cut into (text, folds, cards) is segment()'s
 * (lib/chat/segment.ts); what Copy puts on the clipboard is
 * lib/chat/copy-text.ts's. This module decides what the screen makes of
 * those.
 */

import { friendlyToolName } from '@/lib/tool-name';
import type { BackgroundAgentView } from '@/lib/chat/background-view';
import type { CompactionProgress, SubagentProgress } from '@/lib/chat/stream-events';
import type { SubagentRunView } from '@/lib/chat/subagent-runs';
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
import {
  CHAT_DELEGATE_TOOL,
  CODE_ASK_BOT_TOOL,
  EXECUTE_TOOLS_TOOL,
  isSubagentTool,
} from '@/lib/chat/subagent-tools';

export type Call = Extract<WorkStep, { kind: 'call' }>;
export type ToolUseBlock = Extract<ChatBlock, { type: 'tool_use' }>;

// ── The thread ──────────────────────────────────────────────────────────

export interface TurnGroup {
  key: string;
  prompts: ChatMessageView[];
  replies: ChatMessageView[];
}

/**
 * Consecutive rows of one turn, prompts apart from the reply's rows.
 *
 * A card's decision that opened no turn (another card of the same reply was
 * still waiting on its own) is a row the thread draws nothing for, with no
 * reply to come: it gets no group, or each one would be an empty exchange
 * taking a gap of the thread, ten cards decided leaving ten gaps.
 */
export function groupTurns(messages: ChatMessageView[]): TurnGroup[] {
  const groups: TurnGroup[] = [];
  for (const message of messages) {
    if (message.kind === 'decision' && !message.turnId) continue;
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

/** Every tool result in the thread, by the call it answers. */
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
 * Which tool_results row answered each call: the file a call kept carries
 * that row's id, which is how its picture is found again (image-artifact.ts).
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

/** How close to the foot, in pixels, still counts as reading the latest. */
export const PIN_SLACK_PX = 48;

/**
 * Whether the reader is at the bottom of the thread — and so whether the
 * thread keeps following the stream for them, or offers "Jump to latest".
 */
export function isAtBottom(box: {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight < PIN_SLACK_PX;
}

/**
 * How many passages the agent has written in the thread: its own words,
 * never a tool call, a thought or a note. One per block of prose, which is
 * how the thread draws them (lib/chat/segment.ts) — so the nth passage
 * here is the nth one on screen.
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
 * What the way back offers a reader: nothing while they are at the bottom;
 * the latest message once they have scrolled up; and, when the agent has
 * written since they left, that new message — its top, so they read it
 * from the start rather than land on its end.
 */
export type JumpOffer = 'none' | 'latest' | 'message';

/** `leftAt`: how many passages the agent had written when the reader left the bottom; null while they are there. */
export function jumpOffer(messages: ChatMessageView[], leftAt: number | null): JumpOffer {
  if (leftAt === null) return 'none';
  return replyTextCount(messages) > leftAt ? 'message' : 'latest';
}

/** Which passage a press on "new message" goes to, counting from 0: the first one written since the reader left. */
export function jumpAnchor(messages: ChatMessageView[], leftAt: number | null): number | null {
  return jumpOffer(messages, leftAt) === 'message' ? leftAt : null;
}

/** What the press is called, for a screen reader and the button's words. */
export function jumpLabel(offer: JumpOffer): string {
  return offer === 'message' ? 'Jump to the new message' : 'Jump to latest';
}

/** The line under the thread when a turn ended badly, if it says why. */
export function turnErrorLine(turn: TurnView | null): string | null {
  if (!turn || turn.status === 'running' || turn.status === 'completed') return null;
  return turn.error || null;
}

/** What a compaction card says, and how far along its bar is (null: no count to show). */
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

// ── A reply ─────────────────────────────────────────────────────────────

/**
 * The calls of the latest tool-calling row that have not been answered.
 * While the turn runs these are still in flight, whatever the stream
 * said: a snapshot (a reconnect, a phone coming back to the tab) clears
 * `pendingToolCalls`, and only the LAST segment counts as the tail — so
 * an earlier sub-agent card, still working beside a later one, would
 * otherwise read "failed". Calls of an earlier row always have their
 * results by the time the model went on, so only the latest row can hold
 * any that are open.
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

/** The call a permission ask is about, for the card to show its input. */
export function askedCall(messages: ChatMessageView[], toolUseId: string): ToolUseBlock | null {
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_use' && block.id === toolUseId) return block;
    }
  }
  return null;
}

/** What decides a call's state while a reply is on screen. */
export interface CallContext {
  /** The tool_use id the turn is parked behind, waiting for permission. */
  waitingOn: string | null;
  /** Calls the stream says are running right now. */
  pendingToolCalls: readonly string[];
  /** The step is at the live end of a streaming reply. */
  live: boolean;
}

/**
 * A call's state as a step inside a work fold: waiting on the person,
 * running, failed, or done. A call with no result that is neither waiting
 * nor running reads as done ("Called X"): in a fold, the run went on.
 */
export function foldCallState(step: Call, context: CallContext): MilestoneState {
  if (step.result) return step.result.isError ? 'failed' : 'done';
  if (context.waitingOn === step.block.id) return 'waiting';
  if (context.live || context.pendingToolCalls.includes(step.block.id)) return 'pending';
  return 'done';
}

/**
 * A card's state (a sub-agent, a milestone, an image): the same as a
 * fold's, except that a call still open in the latest row of a streaming
 * reply is running, and one left with no result at all failed — a card
 * stands for the call alone, and nothing came back.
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

/** The tool's name as shown: the code tools' own, else the generic one. */
export function toolLabel(name: string): string {
  return codeToolLabel(name)?.label ?? friendlyToolName(name, null);
}

/**
 * One tool call's line: the tool's name — "Failed: X" when it failed,
 * "Waiting for permission to call X" while it is asked about — or, for a
 * step that reads as a sentence (the clone), that sentence. Where the call's input says what it is about,
 * the line says so: a tool that acts on something leads with it ("Read
 * lib/config.ts", `code`: a path or a command, set in monospace), any
 * other carries it after its name (`subject`: "Search issues ·
 * project = OPS").
 */
export type CallLine =
  | { kind: 'sentence'; text: string }
  | { kind: 'verb'; verb: string; label: string; subject?: string; code?: boolean };

/** The longest subject a line carries; the whole input is a fold away. */
const SUBJECT_MAX = 80;
/** The inputs that say what a call is about, most telling first. */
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
 * What a call is about, from its input: the file, the command, the
 * search, the thing named — one short line, or null when the input does
 * not say (or has not arrived yet, while the call is still streaming).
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
    // A tool's name says what is happening ("Send email", "Create
    // request"): under way or done, the line is the name and no more.
    state === 'failed' ? 'Failed: ' : state === 'waiting' ? 'Waiting for permission to call ' : '';
  return { kind: 'verb', verb, label: toolLabel(name), ...(subject ? { subject } : {}) };
}

/** The icon a tool call gets: a name in message-list.tsx's icon set. */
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
 * A tool call's icon, by name: memory tools get the bookmark, recalling
 * another chat gets the history glyph, everything else the plain wrench —
 * so the two verbs a person actually cares about (something was
 * remembered, an old chat was reached into) stand out from the general
 * run of tool calls at a glance.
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
  if (name === EXECUTE_TOOLS_TOOL) return 'tool';
  if (name.startsWith('code_')) return 'file';
  if (name === 'chat_recall_chats') return 'history';
  if (name === IMAGE_TOOL) return 'image';
  return 'tool';
}

/** A call's input as the fold shows it: the streaming JSON as it came, else the input pretty-printed. */
export function callInputText(block: ToolUseBlock): string {
  return block.partialJson ?? JSON.stringify(block.input, null, 2);
}

/**
 * What the thinking line may say. One is picked per run and kept for it
 * (`thinkingWord`), so a long think reads as one thing and the next as
 * another. Each ends in the dots the line already draws.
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
 * The word for one run of thinking, chosen by its seed (the reply and the
 * run's place in it): the same run always reads the same, across renders
 * and reloads, and no seed reads "Thinking".
 */
export function thinkingWord(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return THINKING_WORDS[hash % THINKING_WORDS.length] ?? THINKING_WORDS[0];
}

/** What a work fold's line says. */
export type FoldLabel =
  | { kind: 'waiting'; name: string; line: CallLine }
  | { kind: 'pending'; name: string; line: CallLine }
  | { kind: 'thinking'; word: string }
  | { kind: 'summary'; text: string };

export interface WorkFoldView {
  /** The steps listed inside: thinking with no text has nothing to show. */
  shown: WorkStep[];
  callCount: number;
  /** The most recently resolved call failed — the fold reads as an error. */
  failed: boolean;
  icon: 'brain' | 'tool';
  label: FoldLabel;
  /** There is something to unfold; otherwise the fold is a plain line. */
  foldable: boolean;
}

/**
 * One collapsed line for a run of thinking and tool calls. While the run
 * is live the line says what is happening right now; once it is over,
 * what the run was ("Thought · 3 tool calls · 2s model, 1s tools"). Only
 * the most recently resolved call decides the error styling — an early
 * failure a later call superseded doesn't paint the whole group red.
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
    // Where the time went, when the rows kept it: the model's own calls
    // apart from the tools they waited on, so a slow reply can be read as
    // "thinking" or "a slow tool" from the line itself.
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

/** What a wake note ends on for the model; the person has no use for it. */
const CARRY_ON = /\s*Carry on from here[^\n]*$/;

/**
 * A note row the app wrote to wake the chat (a task wait finishing, a
 * sleep ending, a pull request's update): its text is written for the
 * model, with every task's result or a review's words in it. The thread
 * shows its first line; the rest folds under it. Null `detail`: the note
 * is that one line.
 */
export function wakeNoteView(text: string): { headline: string; detail: string | null } {
  const lines = text.replace(CARRY_ON, '').trim().split('\n');
  const headline = (lines[0] ?? '').trim().replace(/:$/, '.');
  const detail = lines.slice(1).join('\n').trim();
  return { headline, detail: detail || null };
}

/** How a reply's last row ended, when that is worth a line. */
export function replyEndNote(
  last: ChatMessageView
): { tone: 'error' | 'quiet'; text: string } | null {
  if (last.status === 'failed' && last.error) return { tone: 'error', text: last.error };
  if (last.status === 'canceled') return { tone: 'quiet', text: 'Stopped.' };
  if (last.status === 'interrupted') return { tone: 'quiet', text: 'Interrupted.' };
  return null;
}

/**
 * The files this reply's tool calls kept, each with its Download: each
 * hangs off the tool_results row that carried it. A picture already
 * drawn in its image call's own card is not drawn twice.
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

/**
 * Where each of a reply's files is drawn: after the part of the reply
 * whose call made it, so a file sits where the reply made it and the
 * words that follow come after it. A tool_results row can answer several
 * calls: its files go after the last of them. `rest` are the files no
 * call drawn here accounts for; they go under the reply.
 */
export function placedArtifacts(
  messages: ChatMessageView[],
  segments: Segment[],
  artifacts: readonly AttachmentView[],
  resultRows: ReadonlyMap<string, string>
): { after: Map<number, AttachmentView[]>; rest: AttachmentView[] } {
  // The last part of the reply that holds a call answered in each row.
  const partOfRow = new Map<string, number>();
  segments.forEach((part, index) => {
    const calls =
      part.kind === 'work'
        ? part.steps.flatMap((step) => (step.kind === 'call' ? [step] : []))
        : 'step' in part
          ? [part.step]
          : [];
    for (const step of calls) {
      const row = resultRows.get(step.block.id);
      if (row) partOfRow.set(row, index);
    }
  });
  const after = new Map<number, AttachmentView[]>();
  const rest: AttachmentView[] = [];
  for (const artifact of inlineArtifacts(messages, segments, artifacts, resultRows)) {
    const index = artifact.messageId ? partOfRow.get(artifact.messageId) : undefined;
    if (index === undefined) rest.push(artifact);
    else after.set(index, [...(after.get(index) ?? []), artifact]);
  }
  return { after, rest };
}

// ── Copy ────────────────────────────────────────────────────────────────

export interface CopyChoice {
  label: string;
  text: string;
}

/**
 * A reply's Copy: the prose alone, which is what most people copy a reply
 * for, and behind the chevron the fuller copies (lib/chat/copy-text.ts) —
 * with each call between the prose only when there were calls, with the
 * prompt only when there is a prompt to copy with it.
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

/**
 * The reply's row of actions (Copy, Listen): shown once the reply has
 * prose to copy and has finished streaming.
 */
export function showsReplyActions(copyText: string, streaming: boolean): boolean {
  return copyText !== '' && !streaming;
}

/** The chevron's menu: the plain copy again first, then the fuller ones. */
export function copyMenu(text: string, more: CopyChoice[]): CopyChoice[] {
  return more.length > 0 ? [{ label: 'Copy text only', text }, ...more] : [];
}

/** The Copy button's own state: the brief "Copied", and whether its menu is open. */
export interface CopyState {
  copied: boolean;
  menuOpen: boolean;
}

export type CopyAction =
  | { type: 'toggle-menu' }
  | { type: 'close-menu' }
  /** A menu item was picked: the menu shuts while its copy is made. */
  | { type: 'picked' }
  /** The clipboard took the text. */
  | { type: 'copied' }
  /** The "Copied" confirmation has been up long enough. */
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

// ── Speech ──────────────────────────────────────────────────────────────

/** The Listen button's state for one reply, given what is playing. */
export function listenState(
  playingKey: string | null,
  paused: boolean,
  key: string
): 'idle' | 'paused' | 'playing' {
  if (playingKey !== key) return 'idle';
  return paused ? 'paused' : 'playing';
}

// ── Cards ───────────────────────────────────────────────────────────────

/** The first line of a text that says something. */
function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim()) ?? '';
}

/** How far a run is, as its row in the database says: read for a card opened, or by the background indicator. */
export function progressOf(run: SubagentRunView | BackgroundAgentView): SubagentProgress {
  return {
    toolUseId: run.toolUseId,
    status: run.status,
    steps: run.steps,
    maxSteps: run.maxSteps,
    toolCalls: run.toolCalls,
    lastTool: run.lastTool,
    startedAt: Date.parse(run.startedAt),
    finishedAt: run.finishedAt ? Date.parse(run.finishedAt) : null,
  };
}

/**
 * The later of two accounts of one run. The reply's stream and the run's
 * row each lag the other at times: an end is later than any work, and of
 * two still at work the one further along is.
 */
export function laterProgress(
  a: SubagentProgress | null,
  b: SubagentProgress | null
): SubagentProgress | null {
  if (!a || !b) return a ?? b;
  if (a.status !== 'running') return a;
  if (b.status !== 'running') return b;
  return a.steps > b.steps ? a : b;
}

/**
 * Each sub-agent's state for its card: what the reply's stream told, and
 * for one working in the background — whose reply, and with it the
 * stream, may be long over — what the background indicator last read.
 */
export function subagentsShown(
  streamed: Record<string, SubagentProgress>,
  background: readonly BackgroundAgentView[]
): Record<string, SubagentProgress> {
  const shown = { ...streamed };
  for (const agent of background) {
    const later = laterProgress(streamed[agent.toolUseId] ?? null, progressOf(agent));
    if (later) shown[agent.toolUseId] = later;
  }
  return shown;
}

export interface SubagentCardView {
  task: string;
  instructions: string;
  /** An ordinary chat's sub-agent only ever reads; a code space's says so per task. */
  readOnly: boolean;
  /** The model the orchestrator picked, when it picked one. */
  model: string;
  sentence: string;
  running: boolean;
  /** The progress the stream gives while it works. */
  live: SubagentProgress | null;
  /** The folded line after the sentence: progress, the report's first line, or the task's. */
  inline: string;
  /** The task of the chat's list it was handed, as "#3"; null when it was handed none. */
  taskRef: string | null;
  /** "2 of 8 model calls · 1 tool call", while it works. */
  liveCounts: string | null;
  /** What it last reached for, while it works. */
  lastTool: string | null;
  /** What the call's answer is headed: a background one's only says it was sent off. */
  resultLabel: string;
  /** What the button that opens the whole run says; null where the card itself is the whole of it. */
  transcriptLabel: string | null;
  /**
   * A tool script's own code (execute_tools), for the card of one: shown
   * last and folded, for whoever wants to see how the steps were made.
   * Null on a sub-agent's card.
   */
  script: string | null;
}

/**
 * A tool script's card (lib/chat/execute-tools.ts): several of the chat's
 * tools called from one program. Most people need none of that, so the
 * line says only that steps are being worked through and what for, in the
 * model's own few words; the steps and the program are a fold away.
 */
function scriptCardView(
  step: Call,
  state: MilestoneState,
  progress: SubagentProgress | null,
  elapsed: string | null
): SubagentCardView {
  const input =
    typeof step.block.input === 'object' && step.block.input !== null ? step.block.input : {};
  const record: { summary?: unknown; code?: unknown; background?: unknown; task_id?: unknown } =
    input;
  const summary = typeof record.summary === 'string' ? record.summary.trim() : '';
  const code = typeof record.code === 'string' ? record.code : '';
  // Sent to the background, its call answered at once: the card follows
  // the run, not the call, which only says it was started.
  const taskRef = taskRefOf(record.task_id);
  const background = record.background === true && taskRef !== null;
  const sentOff = background && state === 'done';
  const live = progress && progress.status === 'running' ? progress : null;
  const running = state === 'pending' || state === 'waiting' || (sentOff && live !== null);
  // "Steps" is kept for the stages the program named (script-steps.model.ts);
  // what is counted here is the tool calls it made.
  const steps = (n: number) => `${n} tool call${n === 1 ? '' : 's'}`;
  const counted = progress && progress.toolCalls > 0 ? steps(progress.toolCalls) : null;
  const ended = progress && progress.status !== 'running' ? progress.status : null;
  const sentence =
    state === 'waiting'
      ? 'Waiting for permission to work through several steps'
      : state === 'pending'
        ? 'Working through several steps'
        : ended === 'interrupted'
          ? counted
            ? `Stopped after ${counted}`
            : 'Stopped before it finished'
          : state === 'failed' || ended === 'failed'
            ? 'Some steps did not finish'
            : sentOff && live
              ? 'Working through several steps in the background'
              : sentOff && ended === null
                ? 'Steps sent to work in the background'
                : counted
                  ? `Finished after ${counted}`
                  : 'Worked through several steps';
  return {
    task: summary,
    instructions: '',
    readOnly: false,
    model: '',
    sentence,
    running,
    live,
    inline: live
      ? [
          ...(live.lastTool ? [toolDoing(live.lastTool)] : []),
          ...(live.toolCalls > 0 ? [`${steps(live.toolCalls)} so far`] : []),
          ...(elapsed ? [elapsed] : []),
        ].join(' · ') || firstLine(summary)
      : firstLine(summary),
    taskRef: background ? taskRef : null,
    liveCounts: live ? `${steps(live.toolCalls)} so far` : null,
    lastTool: live?.lastTool ? toolDoing(live.lastTool) : null,
    resultLabel: step.result?.isError ? 'Error' : sentOff ? 'Sent off' : 'Result',
    transcriptLabel: null,
    script: code || null,
  };
}

/**
 * What someone on this tool is doing right now, for a sub-agent's line:
 * the tool's own words where it has them ("Reading a file", "Pushing to
 * the remote"), else its name.
 */
export function toolDoing(name: string): string {
  const own = codeToolLabel(name);
  if (own?.doing) return own.doing;
  if (own?.act) return `${own.act.doing} ${own.act.object}`;
  // A step with words of its own (a push, a pull request) says them; any other is named.
  const sentence = milestoneSentence(name, 'pending');
  return sentence.startsWith('Calling ') ? toolLabel(name) : sentence;
}

/**
 * What a bot asked in a code space said: its call's answer without the
 * line of counts the run puts first (lib/chat/subagent.ts).
 */
export function botReply(content: string): string {
  const at = content.indexOf('\nReport:\n');
  return at < 0 ? content : content.slice(at + '\nReport:\n'.length);
}

/** The task a delegation names, as the list numbers it: 3 and "#3" read "#3"; an id reads as nothing. */
function taskRefOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return `#${value}`;
  if (typeof value === 'string' && /^#?\d+$/.test(value.trim()))
    return `#${value.trim().replace(/^#/, '')}`;
  return null;
}

/**
 * A sub-agent's card: the task it was given, how far it is while it
 * works, and its report once it is back. `elapsed` is how long it has been
 * (or was) at work, already formatted, or null when unknown.
 */
export function subagentCardView(
  step: Call,
  state: MilestoneState,
  progress: SubagentProgress | null,
  elapsed: string | null
): SubagentCardView {
  if (step.block.name === EXECUTE_TOOLS_TOOL) return scriptCardView(step, state, progress, elapsed);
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
  // One of the person's bots, asked in a code space (lib/code/bot-ask.ts):
  // the card reads under its name, not as a helper bot.
  const bot =
    step.block.name === CODE_ASK_BOT_TOOL && typeof record.name === 'string'
      ? record.name.trim().slice(0, 80)
      : '';
  const task = typeof record.task === 'string' ? record.task.trim() : '';
  const instructions = typeof record.instructions === 'string' ? record.instructions.trim() : '';
  const readOnly = record.readOnly === true || step.block.name === CHAT_DELEGATE_TOOL;
  const model = typeof record.model === 'string' ? record.model.trim() : '';
  // A bot's card leads with what the bot said, not with the run's counts.
  const reportLine = step.result
    ? firstLine(bot ? botReply(step.result.content) : step.result.content)
    : '';
  const running = state === 'pending' || state === 'waiting';
  const background = record.background === true;
  const taskRef = taskRefOf(record.task_id);
  // A background sub-agent's call answers as it starts (chat-delegate.ts):
  // how it is doing since comes from the stream and the background
  // indicator (subagentsShown).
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
          : // Its report completes its task in the chat's task list, not this card.
            background
            ? backgroundSentence
            : bot
              ? `${bot} replied`
              : 'Helper bot reported';
  const live = progress && progress.status === 'running' ? progress : null;
  const plural = (n: number) => (n === 1 ? '' : 's');
  // Folded, the line says what matters now: what it is doing and how far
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
    resultLabel: step.result?.isError ? 'Error' : background ? 'Sent off' : 'Report',
    transcriptLabel:
      running || live ? (bot ? `Follow ${bot}` : 'Follow the helper bot') : 'View transcript',
    script: null,
  };
}

export interface MilestoneCardView {
  sentence: string;
  /** The tool's first line, a commit's sha and subject, or the task's summary. */
  headline: string | null;
  commit: { sha: string; branch: string; subject: string } | null;
  /** A failed call's first line. */
  failLine: string | null;
  /** The folded line after the sentence: the failure, else the headline. */
  inline: string | null;
  tone: 'failed' | 'busy' | 'needs-input' | 'complete' | 'done';
  link: MilestoneLink | null;
  /** View diff, when the chat can open a commit. */
  canShowCommit: boolean;
}

/**
 * A milestone, lifted out of the fold: a commit, a push, a pull request,
 * or auto mode's task_complete, which reads as the end of the task with
 * the model's summary as its headline. Its actions (the host's link, a
 * commit's View diff) show only once it is done.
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

// ── The permission card ─────────────────────────────────────────────────

/**
 * The ask, inline where the reply stopped, as two split buttons. "Allow
 * once" is the plain yes; its arrow opens "Allow in this chat" (stop
 * asking about this tool here) and "Always allow" (stop asking anywhere).
 * "Deny" hands the model a refusal; its arrow opens "Block in this chat"
 * and "Block always", which also keep the tool from being offered again.
 * A tool the organization locks as high risk can only be allowed once,
 * so its allow arrow is gone and the card says why.
 *
 * One menu open at a time; choosing from it, or pressing a main button,
 * closes it. While an answer is on its way every button is off and the
 * one pressed says so; a refused answer puts the buttons back and says
 * why. On success the stream takes the card away.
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
      // One answer at a time: a second press while one is in flight is nothing.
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

/** What each lasting answer does, for its menu line. */
export const DECISION_HINTS: Partial<Record<ToolPermissionDecision, string>> = {
  chat: 'Only here',
  always: 'Every chat · change in Preferences',
  'deny-chat': 'Only here · undo in Tools',
  'deny-always': 'Every chat · change in Preferences',
};

/**
 * Each lasting answer's glyph: one tick here, two ticks everywhere; a
 * do-not-enter sign here, and the solid raised hand — the loudest of the
 * four — for blocking everywhere.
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
  /** What the arrow opens; empty when there is no arrow. */
  more: PermissionChoice[];
  menuOpen: boolean;
  disabled: boolean;
}

/** The two split buttons, each with what its main button and its menu say right now. */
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
  // The lasting answers live in the menus; while one is on its way the
  // main button says so, since the menu that held it has closed.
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

/** The card's words: the owner is asked; anyone else is told who decides. */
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
