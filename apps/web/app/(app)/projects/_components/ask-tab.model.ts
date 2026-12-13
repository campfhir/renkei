/**
 * The Ask tab of a project: a question for the project's assistant, and
 * the conversations already had with it. A question is asked as a quick
 * one (nothing is kept: only the asker reads it, and it is cleared
 * after a day) or in a conversation that is kept, which the asker and
 * the project manager can read.
 */

export interface AskChat {
  id: string;
  title: string | null;
  ownerSubject: string;
  /** A quick question: the asker's alone, cleared after a day. */
  temporary: boolean;
  updatedAt: string;
}

export interface AskState {
  question: string;
  /** Ask without keeping it. */
  quick: boolean;
  sending: boolean;
  error: string | null;
  /** The conversations the person may read, newest first; null until loaded. */
  chats: AskChat[] | null;
}

export type AskAction =
  | { type: 'typed'; question: string }
  | { type: 'quickSet'; quick: boolean }
  | { type: 'sent' }
  | { type: 'failed'; error: string }
  | { type: 'loaded'; chats: AskChat[] };

export const initAsk = (): AskState => ({
  question: '',
  quick: false,
  sending: false,
  error: null,
  chats: null,
});

export function askReducer(state: AskState, action: AskAction): AskState {
  switch (action.type) {
    case 'typed':
      return { ...state, question: action.question, error: null };
    case 'quickSet':
      return { ...state, quick: action.quick };
    case 'sent':
      return { ...state, sending: true, error: null };
    case 'failed':
      // What was typed stays, to send again.
      return { ...state, sending: false, error: action.error };
    case 'loaded':
      return { ...state, chats: action.chats };
  }
}

export const canAsk = (state: AskState): boolean =>
  !state.sending && state.question.trim().length > 0;

/** What starting the chat sends, and the question that follows as its first message. */
export function askCalls(
  state: AskState,
  projectId: string
): { chat: { projectId: string; temporary: boolean }; turn: { text: string } } | null {
  if (!canAsk(state)) return null;
  return {
    chat: { projectId, temporary: state.quick },
    turn: { text: state.question.trim() },
  };
}

/** What the person is told about the way they are asking. */
export const keptLine = (state: AskState, isManager: boolean): string =>
  state.quick
    ? 'Not kept: only you see this, and it is cleared after a day.'
    : isManager
      ? 'Kept under your conversations here.'
      : 'Kept: you and the project manager can read it later.';

/** The person's own conversations, then (for the project manager) what others asked. */
export function askLists(state: AskState, me: string): { mine: AskChat[]; theirs: AskChat[] } {
  const chats = state.chats ?? [];
  return {
    mine: chats.filter((chat) => chat.ownerSubject === me),
    theirs: chats.filter((chat) => chat.ownerSubject !== me),
  };
}

export const chatTitle = (chat: AskChat): string =>
  chat.title ?? (chat.temporary ? 'Quick question' : 'Conversation');
