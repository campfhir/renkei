/**
 * "How it did it" on a task's page, read the way a chat reads
 * (task-transcript.tsx draws it): the bot's own words between its steps,
 * each tool it called as one line — what it did, by plain name, and who or
 * what it was about — with what it asked for folded under the line, and
 * what came back as a bubble beneath. The changes it staged are drawn
 * where it staged them, with what became of them.
 *
 * Built from the run's turns in order. A turn's reply is a list of blocks
 * as the provider returned them (its thinking, its words, its tool calls),
 * so the words and the calls are laid out in the order the bot wrote them;
 * a turn recorded before the reply was kept shows its words first. What a
 * tool returned is shown as the model read it with the `<untrusted>` frame
 * taken out (lib/agents/tool-result.ts), JSON laid out, and anything long
 * clamped behind "Show all".
 *
 * Which results are opened past their clamp is this model's state: the
 * component dispatches `toggle` and reads `isOpen`. Tested in
 * task-transcript.model.test.ts.
 */

import { isRecord, isString } from '@renkei/guards';
import { friendlyToolName, stripUntrustedFences } from '@renkei/agents';
import { proposedCallView, type ProposedCallView } from '@/app/(app)/cards.model';
import type { ActionBatchView, AttemptView, RunDetail } from '@/lib/agents/runs-view';
import { toolResultText } from '@/lib/agents/tool-result';
import { aboutOf } from '@/lib/bots/pending-ask';
import { callViewOf, type TaskStep } from '@/lib/bots/task-story';
import {
  batchHeading,
  batchVerdict,
  compactionHeading,
  finishWording,
  reviewReasonWording,
} from './run-timeline.model';

/** What came back from a call, as its bubble shows it. */
export interface TranscriptResult {
  /** The text to show: JSON laid out, fences taken out. */
  text: string;
  /** The call did not work: the bubble reads as an error. */
  error: boolean;
  /** Drawn as Markdown, as preformatted JSON, or as plain lines. */
  shape: 'markdown' | 'json' | 'text';
  /** Long enough to be clamped behind "Show all", and what that says. */
  clamp: Clamp | null;
}

export interface Clamp {
  showAll: string;
}

/** One tool the bot called, or one change it staged. */
export interface TranscriptCall {
  kind: 'call';
  key: string;
  /** The tool's own name: the line's icon and its hover. */
  tool: string;
  /** What it did, by the tool's plain name: "Send mail". */
  what: string;
  /** Who or what it was about, when its arguments say. */
  about: string | null;
  /** A change is something it did to the world; the rest it only read. */
  change: boolean;
  /** One of the bot's own tools (remembering, date arithmetic): not a step. */
  builtIn: boolean;
  /** How it went, in the words a step uses (lib/bots/task-story.ts). */
  state: TaskStep['state'];
  /** Its arguments laid out for a person; null when they were not kept whole. */
  call: ProposedCallView | null;
  /** The arguments as recorded, for when they could not be laid out. */
  raw: string | null;
  /** Why it staged this change, in its own words. */
  reason: string | null;
  durationMs: number | null;
  result: TranscriptResult | null;
}

/** A batch of changes it staged, where it staged them; its changes follow it. */
export interface TranscriptBatch {
  kind: 'batch';
  key: string;
  status: string;
  /** "Proposed 2 changes". */
  heading: string;
  /** What it said the changes were for; null when this viewer may not read it. */
  summary: string | null;
  /** Who let it through, or why it never ran. */
  verdict: string;
  /** Why it needed a person, when that is worth saying. */
  reason: string | null;
  /** What the person who decided said about it. */
  comment: string | null;
  /** Its content is not shown to this viewer. */
  hidden: boolean;
}

export type TranscriptEntry =
  /** The bot's own words: Markdown. */
  | { kind: 'words'; key: string; text: string }
  /** What it thought before it acted. */
  | { kind: 'thinking'; key: string; text: string; clamp: Clamp | null }
  /** A note on the side: what it was told on a later turn, its notes on earlier turns, what it asked. */
  | { kind: 'note'; key: string; label: string; text: string; clamp: Clamp | null }
  | TranscriptCall
  | TranscriptBatch
  /** A turn whose content this viewer may not see: how many calls it made. */
  | { kind: 'hidden'; key: string; calls: number }
  /** How the bot said the task ended. */
  | { kind: 'finish'; key: string; text: string; failed: boolean };

/** A bubble longer than this many characters or lines is clamped. */
export const CLAMP_CHARS = 600;
export const CLAMP_LINES = 12;

export function clampOf(text: string): Clamp | null {
  const lines = text.split('\n').length;
  if (text.length <= CLAMP_CHARS && lines <= CLAMP_LINES) return null;
  return {
    showAll:
      lines > CLAMP_LINES
        ? `Show all (${lines.toLocaleString('en-US')} lines)`
        : `Show all (${text.length.toLocaleString('en-US')} characters)`,
  };
}

/** Text with something Markdown draws: a heading, a list, a table, a fence, a link, bold. */
const MARKDOWN_HINT =
  /^\s{0,3}(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|\|.*\|\s*$)|```|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)/m;

/** What came back, made ready for its bubble. */
export function resultOf(text: string, error: boolean): TranscriptResult {
  const trimmed = text.trim();
  if (/^[[{]/.test(trimmed)) {
    try {
      const laid = JSON.stringify(JSON.parse(trimmed), null, 2);
      return { text: laid, error, shape: 'json', clamp: clampOf(laid) };
    } catch {
      // A result cut short is no longer JSON: shown as it came.
    }
  }
  return {
    text: trimmed,
    error,
    shape: MARKDOWN_HINT.test(trimmed) ? 'markdown' : 'text',
    clamp: clampOf(trimmed),
  };
}

const words = (value: unknown): string | null =>
  isString(value) && value.trim() ? value.trim() : null;

/** The bookkeeping calls: finishing is the outcome, staging is drawn as its batch. */
const UNSHOWN_TOOLS = new Set(['finish_run', 'stage_actions']);

function readCall(
  key: string,
  detail: Record<string, unknown>,
  record: Record<string, unknown>
): TranscriptCall {
  const tool = isString(record.tool) ? record.tool : 'tool';
  const args = isString(record.argsPreview) ? record.argsPreview : null;
  const call = args && args !== '{}' ? callViewOf(tool, args) : null;
  const empty = call !== null && call.kind === 'fields' && call.rows.length === 0;
  const failed = record.isError === true;
  const text = toolResultText(detail, record);
  return {
    kind: 'call',
    key,
    tool,
    what: friendlyToolName(tool, null),
    about: call ? aboutOf(call) : null,
    change: false,
    builtIn: record.free === true,
    state: failed ? 'failed' : 'done',
    call: empty ? null : call,
    raw: call === null && args !== '{}' ? args : null,
    reason: null,
    durationMs: typeof record.durationMs === 'number' ? record.durationMs : null,
    result: text ? resultOf(text, failed) : null,
  };
}

/** What a turn's reply said and called, in the order it said it. */
function replyEntries(turn: AttemptView, detail: Record<string, unknown>): TranscriptEntry[] {
  const pause = isRecord(detail.pause) ? detail.pause : null;
  const asked = pause?.kind === 'question' && isString(pause.toolUseId) ? pause.toolUseId : null;
  const records = (Array.isArray(detail.toolCalls) ? detail.toolCalls : []).filter(
    (record): record is Record<string, unknown> =>
      isRecord(record) &&
      !(isString(record.tool) && UNSHOWN_TOOLS.has(record.tool)) &&
      !(asked !== null && record.toolUseId === asked)
  );
  const byId = new Map(
    records.flatMap((record) => (isString(record.toolUseId) ? [[record.toolUseId, record]] : []))
  );
  const placed = new Set<Record<string, unknown>>();
  const entries: TranscriptEntry[] = [];
  const at = `${turn.stepId}-${turn.attempt}`;
  const blocks = Array.isArray(detail.assistant) ? detail.assistant : null;
  if (blocks) {
    blocks.forEach((block, index) => {
      if (!isRecord(block)) return;
      const key = `${at}-${index}`;
      if (block.type === 'thinking') {
        const text = words(block.thinking);
        if (text) entries.push({ kind: 'thinking', key, text, clamp: clampOf(text) });
      } else if (block.type === 'text') {
        const text = words(block.text);
        // The stand-in an empty reply is stored with is not something it said.
        if (text && text !== '(no reply)') entries.push({ kind: 'words', key, text });
      } else if (block.type === 'tool_use' && isString(block.id)) {
        const record = byId.get(block.id);
        if (!record) return;
        placed.add(record);
        entries.push(readCall(key, detail, record));
      }
    });
  } else if (detail.finish === undefined) {
    // A turn kept before its reply was: its words, then its calls.
    const text = words(detail.llmSummary);
    if (text) entries.push({ kind: 'words', key: `${at}-said`, text });
  }
  records.forEach((record, index) => {
    if (!placed.has(record)) entries.push(readCall(`${at}-call-${index}`, detail, record));
  });
  return entries;
}

/** A batch it staged, then each change in it with how it went. */
function batchEntries(batch: ActionBatchView): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [
    {
      kind: 'batch',
      key: `batch-${batch.id}`,
      status: batch.status,
      heading: batchHeading(batch),
      summary: words(batch.summary),
      verdict: batchVerdict(batch),
      reason: reviewReasonWording(batch.reviewReason),
      comment: words(batch.comment),
      hidden: batch.summary === undefined,
    },
  ];
  // A change not made yet is not one turned down: the batch says whether
  // it still waits, or is being carried out.
  const unmade: TaskStep['state'] =
    batch.status === 'proposed'
      ? 'asked'
      : batch.status === 'accepted' || batch.status === 'executing'
        ? 'under-way'
        : 'not-made';
  (batch.actions ?? []).forEach((action, index) => {
    const result = batch.results?.[index];
    const failed = result?.outcome === 'failed';
    const call = proposedCallView(action.tool, action.args);
    const text = result?.text ? stripUntrustedFences(result.text) : null;
    entries.push({
      kind: 'call',
      key: `batch-${batch.id}-${index}`,
      tool: action.tool,
      what: friendlyToolName(action.tool, null),
      about: call ? aboutOf(call) : null,
      change: true,
      builtIn: false,
      state: failed ? 'failed' : result?.outcome === 'succeeded' ? 'done' : unmade,
      call,
      raw: null,
      reason: words(action.reason),
      durationMs: result ? result.durationMs : null,
      result: text ? resultOf(text, failed) : null,
    });
  });
  return entries;
}

/**
 * The run, start to end, as one conversation. `outcome` is what the page's
 * own outcome card already says: a finishing summary that only repeats it
 * is not said twice.
 */
export function taskTranscript(run: RunDetail, outcome: string | null): TranscriptEntry[] {
  const batchesByTurn = new Map<number, ActionBatchView[]>();
  for (const batch of run.batches) {
    batchesByTurn.set(batch.turn, [...(batchesByTurn.get(batch.turn) ?? []), batch]);
  }
  const entries: TranscriptEntry[] = [];
  for (const turn of run.attempts) {
    const at = `${turn.stepId}-${turn.attempt}`;
    const batches = batchesByTurn.get(turn.attempt) ?? [];
    if (turn.redacted || !isRecord(turn.detail)) {
      if (turn.toolCallCount > 0) {
        entries.push({ kind: 'hidden', key: `${at}-hidden`, calls: turn.toolCallCount });
      }
      for (const batch of batches) entries.push(...batchEntries(batch));
      continue;
    }
    const detail = turn.detail;
    // The first turn opens with what was asked, which the page shows above.
    const told = turn.attempt > 1 ? words(detail.opening) : null;
    const opening = told ? stripUntrustedFences(told) : null;
    if (opening) {
      entries.push({
        kind: 'note',
        key: `${at}-opening`,
        label: 'Told the bot',
        text: opening,
        clamp: clampOf(opening),
      });
    }
    const compaction = isRecord(detail.compaction) ? detail.compaction : null;
    if (compaction && isString(compaction.summary) && typeof compaction.through === 'number') {
      entries.push({
        kind: 'note',
        key: `${at}-compaction`,
        label: compactionHeading(compaction.through),
        text: compaction.summary,
        clamp: clampOf(compaction.summary),
      });
    }
    entries.push(...replyEntries(turn, detail));
    for (const batch of batches) entries.push(...batchEntries(batch));
    const pause = isRecord(detail.pause) ? detail.pause : null;
    const question = pause?.kind === 'question' ? words(pause.message) : null;
    if (question) {
      entries.push({
        kind: 'note',
        key: `${at}-asked`,
        label: 'Asked you',
        text: question,
        clamp: clampOf(question),
      });
    }
    const finish = finishWording(detail.finish);
    if (finish) {
      const summary = words(detail.llmSummary);
      const said = entries.some((entry) => entry.kind === 'words' && entry.text === summary);
      if (summary && summary !== outcome?.trim() && !said) {
        entries.push({ kind: 'words', key: `${at}-summary`, text: summary });
      }
      entries.push({
        kind: 'finish',
        key: `${at}-finish`,
        text: finish,
        failed: detail.finish === 'failed',
      });
    }
  }
  // A batch whose turn is not among the turns read still shows, at the end.
  const turns = new Set(run.attempts.map((turn) => turn.attempt));
  for (const [turn, batches] of batchesByTurn) {
    if (!turns.has(turn)) for (const batch of batches) entries.push(...batchEntries(batch));
  }
  return entries;
}

/** Which clamped bubbles are open: the one thing on the transcript a press changes. */
export interface TranscriptState {
  open: readonly string[];
}

export type TranscriptAction = { type: 'toggle'; key: string };

export const initialTranscriptState: TranscriptState = { open: [] };

export function transcriptReducer(
  state: TranscriptState,
  action: TranscriptAction
): TranscriptState {
  switch (action.type) {
    case 'toggle':
      return {
        open: state.open.includes(action.key)
          ? state.open.filter((key) => key !== action.key)
          : [...state.open, action.key],
      };
  }
}

export function isOpen(state: TranscriptState, key: string): boolean {
  return state.open.includes(key);
}
