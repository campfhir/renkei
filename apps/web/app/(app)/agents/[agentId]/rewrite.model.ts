/**
 * Changing a bot's job, on its own page: "Its job" in the About card
 * (job-editor.tsx) and "Write them again from its job" over its
 * instructions (instructions-editor.tsx).
 *
 * A bot works from its instructions; its job is those in a sentence or
 * two. So saving a new job is not a change of label: the instructions are
 * written again for it, from the job as typed, the instructions it has
 * now and what it watches, and then saved. The summary shown as its job
 * is written from the new instructions by that save, as after any save of
 * them.
 *
 * The writing is a job of its own on the server (POST /api/agents/draft)
 * that this asks about until it is done. Unlike a new bot, which is saved
 * with the job as its instructions when no draft comes, a bot that exists
 * keeps what it has: when the writing fails or takes too long, nothing is
 * changed and the screen says so.
 *
 * Tested in rewrite.model.test.ts.
 */

import { triggerVariableDescriptors, type TriggerDraft } from '@renkei/agents';
import { isRecord, isString } from '@renkei/guards';
import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

/** The fewest characters a job can be described in; the drafting route refuses less. */
export const MIN_JOB_LENGTH = 10;
/** How many times the draft is asked about before giving up (about 90 seconds). */
export const MAX_DRAFT_POLLS = 45;
/** How long to wait between asks. */
export const DRAFT_POLL_MS = 2_000;

export type RewritePhase =
  /** The job is only shown. */
  | 'reading'
  /** The person is typing a new one. */
  | 'editing'
  /** The instructions are being written. */
  | 'drafting'
  /** They are written and on their way to be saved. */
  | 'saving';

export interface RewriteState {
  phase: RewritePhase;
  /** The job as typed. */
  text: string;
  /** How many times the draft has been asked about. */
  polls: number;
  /** The instructions the draft came back with, until they are saved. */
  instructions: string | null;
  /** Why the last try changed nothing. */
  error: string | null;
  /** The last try rewrote the instructions. */
  done: boolean;
}

export type RewriteAction =
  | { type: 'editStarted'; job: string }
  | { type: 'typed'; text: string }
  | { type: 'cancelled' }
  /** Save pressed, or "Write them again" with the job as it stands. */
  | { type: 'submitted'; job?: string }
  | { type: 'draftRefused'; message: string }
  | { type: 'draftPending' }
  | { type: 'draftFailed' }
  | { type: 'draftArrived'; result: unknown }
  | { type: 'saved' }
  | { type: 'saveFailed'; message: string };

export const INITIAL: RewriteState = {
  phase: 'reading',
  text: '',
  polls: 0,
  instructions: null,
  error: null,
  done: false,
};

const NOT_WRITTEN = 'Its instructions could not be written again just now.';

/** Back to where the person can try again: typing if they were, reading if not. */
function stopped(state: RewriteState, message: string): RewriteState {
  return {
    ...state,
    phase: state.text.trim() ? 'editing' : 'reading',
    polls: 0,
    instructions: null,
    error: message,
  };
}

export function reducer(state: RewriteState, action: RewriteAction): RewriteState {
  const busy = state.phase === 'drafting' || state.phase === 'saving';
  switch (action.type) {
    case 'editStarted':
      return busy ? state : { ...INITIAL, phase: 'editing', text: action.job };
    case 'typed':
      return state.phase === 'editing' ? { ...state, text: action.text, error: null } : state;
    case 'cancelled':
      return busy ? state : INITIAL;
    case 'submitted': {
      if (busy) return state;
      const text = action.job ?? state.text;
      if (text.trim().length < MIN_JOB_LENGTH) return state;
      return { ...INITIAL, phase: 'drafting', text };
    }
    case 'draftRefused':
      return state.phase === 'drafting' ? stopped(state, action.message) : state;
    case 'draftPending': {
      if (state.phase !== 'drafting') return state;
      const polls = state.polls + 1;
      return polls >= MAX_DRAFT_POLLS ? stopped(state, NOT_WRITTEN) : { ...state, polls };
    }
    case 'draftFailed':
      return state.phase === 'drafting' ? stopped(state, NOT_WRITTEN) : state;
    case 'draftArrived': {
      if (state.phase !== 'drafting') return state;
      const written =
        isRecord(action.result) && isString(action.result.instructions)
          ? action.result.instructions
          : '';
      return written.trim()
        ? { ...state, phase: 'saving', polls: 0, instructions: written }
        : stopped(state, NOT_WRITTEN);
    }
    case 'saved':
      return state.phase === 'saving' ? { ...INITIAL, done: true } : state;
    case 'saveFailed':
      return state.phase === 'saving' ? stopped(state, action.message) : state;
  }
}

/** Save is there to press once the job says something. */
export function canSubmit(state: RewriteState): boolean {
  return state.phase === 'editing' && state.text.trim().length >= MIN_JOB_LENGTH;
}

export function isBusy(state: RewriteState): boolean {
  return state.phase === 'drafting' || state.phase === 'saving';
}

/** What the screen says while it works. */
export function progressLine(state: RewriteState): string | null {
  if (state.phase === 'drafting') return 'Writing its instructions again for this job…';
  if (state.phase === 'saving') return 'Saving…';
  return null;
}

/** The line when a try changed nothing. */
export function errorLine(state: RewriteState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}

/** What the bot watches, as the drafting request says it. */
function watchWords(watchLines: readonly string[]): string {
  return watchLines.length > 0
    ? `It starts by itself on: ${watchLines.join('; ')}. It is handed each one as it comes in and starts work only when its job applies.`
    : 'It watches nothing: it works when a person, or a bot it works with, asks it.';
}

/** The watches that are on, as the save and the draft read them. */
function watchedDrafts(agent: StoredAgent): TriggerDraft[] {
  return agent.triggers.filter((trigger) => trigger.enabled).map((trigger) => trigger.draft);
}

/**
 * What is sent to `POST /api/agents/draft`: the job as typed, with the
 * bot's name and what it watches in words, and the instructions and tools
 * it has now, so they are revised and not written from nothing.
 * `watchLines` is each watch that is on, in a few words (watches.model.ts).
 */
export function draftRequestOf(
  agent: StoredAgent,
  state: RewriteState,
  watchLines: readonly string[]
): Record<string, unknown> {
  return {
    text: [
      `A bot called "${agent.name}".`,
      `Its job: ${state.text.trim()}`,
      watchWords(watchLines),
    ].join('\n\n'),
    current: { instructions: agent.instructions, tools: agent.tools },
    guardrails: agent.guardrails,
    triggerVars: triggerVariableDescriptors(watchedDrafts(agent)).map(({ name, description }) => ({
      name,
      description,
    })),
    agentId: agent.id,
  };
}

/**
 * What is then saved: the bot as it stands with the new instructions.
 * Its tools, limits and watches are left alone: what it may do is its
 * owner's to give on "What it may do", not the draft's.
 */
export function saveBodyOf(agent: StoredAgent, state: RewriteState): AgentSaveBody | null {
  if (state.instructions === null) return null;
  return savePayloadOf(agent, { instructions: state.instructions, refreshDescription: true });
}
