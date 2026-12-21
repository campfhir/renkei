/**
 * "Change what it does" on a bot's own page (change-what-it-does.tsx):
 * under the summary beneath its name, and over its instructions on "What
 * it knows".
 *
 * A bot works from its instructions; the summary under its name is those
 * in a sentence or two, written by the save and never typed. To change
 * the bot a person says what should be different, the way they would to
 * a coworker ("anything over $5,000 goes to Dana"). The instructions are
 * revised for that, from what was asked, the instructions it has now and
 * what it watches, and shown part by part with what was put in and taken
 * out. Nothing is saved until the person says so: they can save the
 * revision, ask for something else, or leave the bot as it is.
 *
 * The revising is a job of its own on the server (POST /api/agents/draft)
 * that this asks about until it is done. When it fails or takes too long
 * nothing is changed and the screen says so.
 *
 * Tested in change.model.test.ts.
 */

import { triggerVariableDescriptors, type TriggerDraft } from '@renkei/agents';
import { isRecord, isString } from '@renkei/guards';
import { savePayloadOf, type AgentSaveBody } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';
import { diffWords, type DiffPiece } from '@/lib/text-diff';
import { sectionsOf } from './instructions.model';

/** The fewest characters a change can be asked in; the drafting route refuses less. */
export const MIN_CHANGE_LENGTH = 10;
/** How many times the draft is asked about before giving up (about 90 seconds). */
export const MAX_DRAFT_POLLS = 45;
/** How long to wait between asks. */
export const DRAFT_POLL_MS = 2_000;

export type ChangePhase =
  /** Only the button shows. */
  | 'closed'
  /** The person is saying what should change. */
  | 'asking'
  /** The instructions are being revised. */
  | 'drafting'
  /** The revision is shown, and nothing is saved yet. */
  | 'reviewing'
  /** The revision is on its way to be saved. */
  | 'saving';

export interface ChangeState {
  phase: ChangePhase;
  /** What should change, as typed. */
  text: string;
  /** How many times the draft has been asked about. */
  polls: number;
  /** The revised instructions, while they are reviewed and saved. */
  instructions: string | null;
  /** Why the last try changed nothing. */
  error: string | null;
  /** The last try was saved. */
  done: boolean;
}

export type ChangeAction =
  | { type: 'opened' }
  | { type: 'typed'; text: string }
  /** Cancel while asking, or Discard while reviewing: the bot stays as it is. */
  | { type: 'closed' }
  /** Update pressed. */
  | { type: 'submitted' }
  | { type: 'draftRefused'; message: string }
  | { type: 'draftPending' }
  | { type: 'draftFailed' }
  | { type: 'draftArrived'; result: unknown }
  /** "Ask for something else": back to the box, with what was asked still in it. */
  | { type: 'askedAgain' }
  | { type: 'saveStarted' }
  | { type: 'saved' }
  | { type: 'saveFailed'; message: string };

export const INITIAL: ChangeState = {
  phase: 'closed',
  text: '',
  polls: 0,
  instructions: null,
  error: null,
  done: false,
};

const NOT_REVISED = 'Its instructions could not be revised just now.';

/** Back to the box with what was asked still in it, and why nothing came of it. */
function stopped(state: ChangeState, message: string): ChangeState {
  return { ...state, phase: 'asking', polls: 0, instructions: null, error: message };
}

export function reducer(state: ChangeState, action: ChangeAction): ChangeState {
  const busy = state.phase === 'drafting' || state.phase === 'saving';
  switch (action.type) {
    case 'opened':
      return state.phase === 'closed' ? { ...INITIAL, phase: 'asking' } : state;
    case 'typed':
      return state.phase === 'asking' ? { ...state, text: action.text, error: null } : state;
    case 'closed':
      return busy ? state : INITIAL;
    case 'submitted':
      return canSubmit(state) ? { ...state, phase: 'drafting', polls: 0, error: null } : state;
    case 'draftRefused':
      return state.phase === 'drafting' ? stopped(state, action.message) : state;
    case 'draftPending': {
      if (state.phase !== 'drafting') return state;
      const polls = state.polls + 1;
      return polls >= MAX_DRAFT_POLLS ? stopped(state, NOT_REVISED) : { ...state, polls };
    }
    case 'draftFailed':
      return state.phase === 'drafting' ? stopped(state, NOT_REVISED) : state;
    case 'draftArrived': {
      if (state.phase !== 'drafting') return state;
      const written =
        isRecord(action.result) && isString(action.result.instructions)
          ? action.result.instructions
          : '';
      return written.trim()
        ? { ...state, phase: 'reviewing', polls: 0, instructions: written }
        : stopped(state, NOT_REVISED);
    }
    case 'askedAgain':
      return state.phase === 'reviewing'
        ? { ...state, phase: 'asking', instructions: null, error: null }
        : state;
    case 'saveStarted':
      return state.phase === 'reviewing' ? { ...state, phase: 'saving', error: null } : state;
    case 'saved':
      return state.phase === 'saving' ? { ...INITIAL, done: true } : state;
    case 'saveFailed':
      // The revision stays on screen, so the person can try the save again.
      return state.phase === 'saving'
        ? { ...state, phase: 'reviewing', error: action.message }
        : state;
  }
}

/** Update is there to press once the change says something. */
export function canSubmit(state: ChangeState): boolean {
  return state.phase === 'asking' && state.text.trim().length >= MIN_CHANGE_LENGTH;
}

export function isBusy(state: ChangeState): boolean {
  return state.phase === 'drafting' || state.phase === 'saving';
}

/** What the screen says while it works. */
export function progressLine(state: ChangeState): string | null {
  if (state.phase === 'drafting') return 'Working out what that changes…';
  if (state.phase === 'saving') return 'Saving…';
  return null;
}

/** The line when a try changed nothing. */
export function errorLine(state: ChangeState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}

/** A part of the instructions the revision changes. */
export interface ChangedPart {
  /** The part's heading; "Instructions" for what comes before the first. */
  heading: string;
  pieces: DiffPiece[];
}

/** What a revision would do to the instructions the bot has now. */
export interface Revision {
  /** The parts that differ, in the order the revision has them, then any it drops. */
  changed: ChangedPart[];
  /** How many parts the revision has. */
  parts: number;
}

/**
 * The revision beside the stored instructions, part by part (their `## `
 * headings): only parts whose words differ are listed, a new part all
 * put in and a dropped one all taken out. Null while there is none.
 */
export function revisionOf(state: ChangeState, stored: string): Revision | null {
  if (state.instructions === null) return null;
  const name = (heading: string | null) => heading ?? 'Instructions';
  const before = new Map(sectionsOf(stored).map((part) => [name(part.heading), part.body]));
  const after = sectionsOf(state.instructions);
  const changed: ChangedPart[] = [];
  for (const part of after) {
    const heading = name(part.heading);
    const was = before.get(heading) ?? '';
    before.delete(heading);
    if (was !== part.body) changed.push({ heading, pieces: diffWords(was, part.body) });
  }
  for (const [heading, was] of before) {
    if (was) changed.push({ heading, pieces: diffWords(was, '') });
  }
  return { changed, parts: after.length };
}

/** "2 of 7 parts change." under the parts. */
export function revisionLine(revision: Revision): string {
  const count = revision.changed.length;
  if (count === 0) return 'Its instructions already say that: nothing would change.';
  const total = Math.max(revision.parts, count);
  return `${count} of ${total} ${total === 1 ? 'part' : 'parts'} ${count === 1 ? 'changes' : 'change'}. The summary under its name is written again when you save.`;
}

/** Save is there to press when the revision changes something. */
export function canSave(state: ChangeState, stored: string): boolean {
  const revision = state.phase === 'reviewing' ? revisionOf(state, stored) : null;
  return revision !== null && revision.changed.length > 0;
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
 * What is sent to `POST /api/agents/draft`: the change as typed, with the
 * bot's name and what it watches in words, and the instructions and tools
 * it has now, so they are revised and not written from nothing.
 * `watchLines` is each watch that is on, in a few words (watches.model.ts).
 */
export function draftRequestOf(
  agent: StoredAgent,
  state: ChangeState,
  watchLines: readonly string[]
): Record<string, unknown> {
  return {
    text: [
      `A bot called "${agent.name}".`,
      `The change its owner asks for: ${state.text.trim()}`,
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
 * What "Save changes" sends: the bot as it stands with the revised
 * instructions. Its tools, limits and watches are left alone: what it
 * may do is its owner's to give on "What it may do", not the draft's.
 */
export function saveBodyOf(agent: StoredAgent, state: ChangeState): AgentSaveBody | null {
  if (state.instructions === null) return null;
  return savePayloadOf(agent, { instructions: state.instructions, refreshDescription: true });
}
