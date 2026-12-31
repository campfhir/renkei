/**
 * The questions about you, asked outside the thread: the offer above a
 * chat's message box (about-offer.tsx) and the short conversation it opens
 * in a sheet (about-sheet.tsx), in which the model asks with forms,
 * follows up, and saves what it learned to the person's document
 * (lib/context/interview.ts).
 *
 * What the offer shows and when, what opening the sheet starts, what a
 * send adds to its thread and what counts as saved are decided here, and
 * tested in about-interview.model.test.ts.
 */

import {
  applyStreamEvent,
  initialThreadState,
  type ChatStreamEvent,
  type ThreadState,
} from '@/lib/chat/stream-events';
import type { AttachmentView, ChatMessageView, TurnView } from '@/lib/chat/views';
import { INTERVIEW_OPENER } from '@/lib/context/interview-opener';
import { SET_MY_CONTEXT_TOOL } from '@/lib/context/tool-names';

/* ───────────────────────────── the offer ───────────────────────────── */

export interface AboutOfferState {
  /** The person has been offered the questions and has neither answered nor turned them down. */
  offered: boolean;
  /** The sheet is open. */
  open: boolean;
  /** The conversation saved their document while this page was up. */
  saved: boolean;
}

export type AboutOfferAction =
  /** What the server says of the offer, read when the page opens and after each reply. */
  | { type: 'read'; offered: boolean }
  | { type: 'opened' }
  | { type: 'closed' }
  /** "Not now": turned down until the server offers them again, many prompts on. */
  | { type: 'dismissed' }
  | { type: 'saved' };

export const NO_ABOUT_OFFER: AboutOfferState = { offered: false, open: false, saved: false };

export function aboutOfferReducer(
  state: AboutOfferState,
  action: AboutOfferAction
): AboutOfferState {
  switch (action.type) {
    case 'read':
      // A late answer does not bring the bar back over "Saved". After
      // "Not now" the server says no until it offers them again.
      return state.saved ? state : { ...state, offered: action.offered };
    case 'opened':
      return { ...state, open: true };
    case 'closed':
      return { ...state, open: false };
    case 'dismissed':
      return { ...state, offered: false, open: false };
    case 'saved':
      return { ...state, offered: false, saved: true };
  }
}

/** The bar above the message box: while the offer stands and the sheet is shut. */
export function offerShown(state: AboutOfferState): boolean {
  return state.offered && !state.open && !state.saved;
}

/** "Saved to About you", where the bar was: once the sheet that saved is shut. */
export function savedShown(state: AboutOfferState): boolean {
  return state.saved && !state.open;
}

/* ─────────────────────────── the conversation ─────────────────────────── */

export interface InterviewState {
  phase: 'opening' | 'ready' | 'failed';
  chatId: string | null;
  thread: ThreadState;
  /** The turn whose stream the sheet follows. */
  activeTurnId: string | null;
  /** A request of the sheet's own is out: the opening line or a message. */
  busy: boolean;
  problem: string | null;
  /** What is typed in the sheet's box. */
  draft: string;
  /** How many times the document had been saved here when the sheet opened. */
  savesAtOpen: number;
}

/** What the server answers a send with: the turn and the row it made for the person's words. */
export interface InterviewTurn {
  turnId: string;
  userMessageId: string;
  userMessageSeq: number;
}

export type InterviewAction =
  | {
      type: 'opened';
      chatId: string;
      messages: ChatMessageView[];
      activeTurn: TurnView | null;
      artifacts: AttachmentView[];
    }
  | { type: 'openFailed' }
  /** The opening line or a message went out. */
  | { type: 'asked' }
  /** It opened a turn: the row goes in the thread and the reply is followed. `at` is now. */
  | { type: 'begun'; turn: InterviewTurn; text: string; kind: 'prompt' | 'note'; at: string }
  | { type: 'refused'; problem: string }
  | { type: 'event'; event: ChatStreamEvent }
  | { type: 'typed'; text: string };

export const INTERVIEW_START: InterviewState = {
  phase: 'opening',
  chatId: null,
  thread: initialThreadState([], null),
  activeTurnId: null,
  busy: false,
  problem: null,
  draft: '',
  savesAtOpen: 0,
};

export function interviewReducer(state: InterviewState, action: InterviewAction): InterviewState {
  switch (action.type) {
    case 'opened': {
      const running = action.activeTurn?.status === 'running' ? action.activeTurn : null;
      return {
        ...state,
        phase: 'ready',
        chatId: action.chatId,
        thread: initialThreadState(action.messages, running, action.artifacts),
        activeTurnId: running?.id ?? null,
        problem: null,
        savesAtOpen: savesIn(action.messages),
      };
    }
    case 'openFailed':
      return { ...state, phase: 'failed' };
    case 'asked':
      return { ...state, busy: true, problem: null };
    case 'begun':
      return {
        ...state,
        busy: false,
        // What they typed is sent: the box empties. An answered form leaves it alone.
        draft: action.text === state.draft.trim() ? '' : state.draft,
        activeTurnId: action.turn.turnId,
        thread: applyStreamEvent(state.thread, {
          type: 'snapshot',
          turn: {
            id: action.turn.turnId,
            status: 'running',
            kind: 'reply',
            error: null,
            startedAt: action.at,
            finishedAt: null,
          },
          messages: [
            {
              id: action.turn.userMessageId,
              turnId: action.turn.turnId,
              seq: action.turn.userMessageSeq,
              role: 'user',
              kind: action.kind,
              status: 'complete',
              blocks: [{ type: 'text', text: action.text }],
              llmModelId: null,
              provider: null,
              model: null,
              stopReason: null,
              usage: null,
              error: null,
              createdAt: action.at,
              attachments: [],
            },
          ],
        }),
      };
    case 'refused':
      return { ...state, busy: false, problem: action.problem };
    case 'event':
      return {
        ...state,
        thread: applyStreamEvent(state.thread, action.event),
        activeTurnId:
          action.event.type === 'turn_end' && action.event.turnId === state.activeTurnId
            ? null
            : state.activeTurnId,
      };
    case 'typed':
      return { ...state, draft: action.text };
  }
}

/** A reply is being written. */
export function interviewRunning(state: InterviewState): boolean {
  return state.activeTurnId !== null;
}

/** The successful saves of the person's document among these rows. */
export function savesIn(messages: readonly ChatMessageView[]): number {
  const calls = new Set<string>();
  let saves = 0;
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'tool_use' && block.name === SET_MY_CONTEXT_TOOL) calls.add(block.id);
      if (block.type === 'tool_result' && calls.has(block.toolUseId) && !block.isError) saves += 1;
    }
  }
  return saves;
}

/** How many times the document has been saved since the sheet opened. */
export function savesSinceOpen(state: InterviewState): number {
  return Math.max(0, savesIn(state.thread.messages) - state.savesAtOpen);
}

/**
 * Whether the conversation so far has run its course: nothing said yet, a
 * round that ended in a save, or a reply that did not finish. Opening the
 * sheet then starts a new round; anything else is a round still open — a
 * form waiting, a question asked — and is picked up where it stood.
 */
export function roundOver(messages: readonly ChatMessageView[]): boolean {
  const last = messages.at(-1);
  if (!last) return true;
  if (last.role === 'assistant' && last.status !== 'complete' && last.status !== 'streaming') {
    return true;
  }
  const started = messages.findLastIndex(
    (message) => message.role === 'user' && (message.kind === 'prompt' || message.kind === 'note')
  );
  // The reply to the person's last words was never begun.
  if (started === messages.length - 1) return true;
  return savesIn(messages.slice(Math.max(started, 0))) > 0;
}

/** Opening the sheet says the opening line for the person: when there is no round to pick up. */
export function opensRound(state: InterviewState): boolean {
  return (
    state.phase === 'ready' &&
    !state.busy &&
    !interviewRunning(state) &&
    state.problem === null &&
    roundOver(state.thread.messages)
  );
}

/** The line that opens a round, as the server words it (the sheet never sends its own). */
export const OPENING_LINE = INTERVIEW_OPENER;

/** The box takes words once the conversation is there. */
export function canType(state: InterviewState): boolean {
  return state.phase === 'ready';
}

/** Send is for something typed, between replies. */
export function canSend(state: InterviewState): boolean {
  return (
    state.phase === 'ready' &&
    !state.busy &&
    !interviewRunning(state) &&
    state.draft.trim().length > 0
  );
}

/** A form's Send works under the same conditions, with the form's own text. */
export function canAnswer(state: InterviewState): boolean {
  return state.phase === 'ready' && !state.busy && !interviewRunning(state);
}

/** What a refused send says, from the server's own words where it gave some. */
export function refusalWords(message: string | null | undefined): string {
  return message?.trim() || 'That could not be sent. Try again.';
}
