/**
 * invariant: inside, a task is a run: model turns, tool calls with JSON
 * arguments, batches of staged actions. None of those words reach the
 * page. What was asked is the message the task started from. The outcome
 * is the bot's own answer, or in plain words why there is none yet. A step
 * is one thing the bot read or changed, named by what it does ("Send
 * mail") with who or what it was about, and its arguments laid out the way
 * an approval card lays them out, not printed as JSON.
 *
 * invariant: pure. The task's page and a bot's Tasks tab draw from it.
 */

import { isRecord, isString } from '@renkei/guards';
import { friendlyToolName } from '@renkei/agents';
import { proposedCallView, type ProposedCallView } from '@/app/(app)/cards.model';
import { errorSummary } from '@/lib/agents/run-labels';
import { runActivity } from '@/lib/agents/run-actions';
import type { RunDetail } from '@/lib/agents/runs-view';
import { replyOfAttempts } from '@/lib/chat/agent-ask-view';
import { aboutOf } from './pending-ask';

export interface TaskAsk {
  /** invariant: as it was written; null for a task nothing was said to start. */
  text: string | null;
  /** example: as the bot was told, "Ada Lovelace (ada@example.com)". */
  from: string | null;
  /** invariant: the chat it was asked in, by its title. */
  chat: string | null;
}

const words = (value: unknown): string | null =>
  isString(value) && value.trim() ? value.trim() : null;

export function taskAsk(run: Pick<RunDetail, 'initialState'>): TaskAsk {
  const state = isRecord(run.initialState) ? run.initialState : {};
  return { text: words(state.message), from: words(state.from), chat: words(state.chat) };
}

export interface TaskOutcome {
  /** invariant: "Outcome" for work that ended well, "What happened" otherwise. */
  heading: string;
  /** invariant: the bot's answer is markdown; null while a card of its own says it. */
  text: string | null;
  tone: 'done' | 'failed' | 'quiet';
}

export const NO_ANSWER = 'It finished without saying anything more.';
export const FOUND_NOTHING = 'It looked at this and found nothing to do.';
export const STILL_WORKING = 'It is still working on this.';
export const NOT_STARTED = 'It has not started on this yet.';
export const STOPPED_EARLY =
  'It was stopped before it finished. What it had already done stays done.';

/**
 * invariant: a finished task's outcome is the bot's own answer. A failed
 * one is why, in the words its error was recorded in, else the short
 * reason for that kind of failure. One waiting on a person says nothing
 * here: the ask has a card of its own.
 */
export function taskOutcome(
  run: Pick<RunDetail, 'status' | 'errorKind' | 'error'> & {
    /** invariant: oldest first; the last turn alone is enough. */
    attempts: readonly { detail?: unknown }[];
  }
): TaskOutcome {
  const answer = replyOfAttempts(run.attempts);
  switch (run.status) {
    case 'succeeded':
      return { heading: 'Outcome', text: answer ?? NO_ANSWER, tone: 'done' };
    case 'stopped':
      return { heading: 'Outcome', text: answer ?? FOUND_NOTHING, tone: 'quiet' };
    case 'failed':
      return {
        heading: 'What happened',
        text:
          words(run.error) ??
          (run.errorKind ? `${errorSummary(run.errorKind)}.` : 'It could not finish this.'),
        tone: 'failed',
      };
    case 'canceled':
      return { heading: 'What happened', text: STOPPED_EARLY, tone: 'quiet' };
    case 'waiting':
      // why: waiting on a sign-in or a teammate has no card, so it is said here.
      return {
        heading: 'What happened',
        text:
          run.errorKind === 'needs-sign-in' || run.errorKind === 'awaiting-teammate'
            ? `${errorSummary(run.errorKind)}.`
            : null,
        tone: 'quiet',
      };
    case 'queued':
      return { heading: 'Outcome', text: NOT_STARTED, tone: 'quiet' };
    default:
      return { heading: 'Outcome', text: STILL_WORKING, tone: 'quiet' };
  }
}

/** invariant: one line for a row of a list: the first lines of it, markdown marks dropped. */
export function outcomeLine(text: string | null, max = 220): string | null {
  if (text === null) return null;
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`>]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return null;
  return plain.length <= max ? plain : `${plain.slice(0, max - 1).trimEnd()}…`;
}

export interface TaskStep {
  /** invariant: from 1. */
  ordinal: number;
  /** example: the tool's plain name, "Send mail". */
  what: string;
  /** invariant: null when its arguments do not say. */
  about: string | null;
  /** invariant: a change is something it did to the world; the rest it only read. */
  change: boolean;
  /**
   * invariant: a change the bot has prepared and not yet made is `asked`
   * while it waits for a go-ahead and `under-way` once it has one.
   */
  state: 'done' | 'failed' | 'not-made' | 'asked' | 'under-way';
  /** invariant: null when the arguments were not kept whole. */
  call: ProposedCallView | null;
  /** invariant: the arguments as recorded, for when they could not be laid out. */
  raw: string | null;

  result: string | null;
}

/** invariant: null when the record is not whole JSON. */
export function callViewOf(tool: string, argsPreview: string | null): ProposedCallView | null {
  if (!argsPreview) return null;
  try {
    const parsed: unknown = JSON.parse(argsPreview);
    return isRecord(parsed) ? proposedCallView(tool, parsed) : null;
  } catch {
    // why: a long call is recorded cut short, which is no longer JSON.
    return null;
  }
}

export interface TaskSteps {
  steps: TaskStep[];
  /** security: steps whose content this viewer may not see: counted, not listed. */
  hidden: number;
}

export function taskSteps(run: RunDetail): TaskSteps {
  const activity = runActivity(run);
  // why: a change that has not been made yet is not one that was turned
  // down. Its batch says whether it still waits, or is being carried out.
  const batchByTurn = new Map(run.batches.map((batch) => [batch.turn, batch.status]));
  const unmade = (turn: number): TaskStep['state'] => {
    const batch = batchByTurn.get(turn);
    if (batch === 'proposed') return 'asked';
    return batch === 'accepted' || batch === 'executing' ? 'under-way' : 'not-made';
  };
  const steps = activity.actions.map((action): TaskStep => {
    const call = callViewOf(action.tool, action.argsPreview);
    const empty = call !== null && call.kind === 'fields' && call.rows.length === 0;
    return {
      ordinal: action.ordinal,
      what: friendlyToolName(action.tool, null),
      about: call ? aboutOf(call) : null,
      change: action.kind === 'change',
      state: action.failed ? 'failed' : action.notMade ? unmade(action.turn) : 'done',
      call: empty ? null : call,
      raw: call === null ? action.argsPreview : null,
      result: action.resultPreview,
    };
  });
  return { steps, hidden: activity.totalCalls - steps.length };
}

/** invariant: null for a step that went through. */
export function stepNote(state: TaskStep['state']): string | null {
  switch (state) {
    case 'failed':
      return 'did not work';
    case 'not-made':
      return 'not done: declined or skipped';
    case 'asked':
      return 'waiting for a go-ahead';
    case 'under-way':
      return 'being done';
    case 'done':
      return null;
  }
}

/** example: "4 steps", beside "How it did it"; a task that touched nothing says so. */
export function stepsLine(story: TaskSteps): string {
  const count = story.steps.length + story.hidden;
  if (count === 0) return 'it used no tools';
  return `${count} ${count === 1 ? 'step' : 'steps'}`;
}
