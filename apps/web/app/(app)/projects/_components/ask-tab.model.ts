/**
 * invariant: a quick question is not kept: only the asker reads it, and it is
 * cleared after a day. A conversation is kept, and the asker and the project
 * manager can read it.
 */

export interface AskChat {
  id: string;
  title: string | null;
  ownerSubject: string;
  /** invariant: true for a quick question: the asker's alone, cleared after a day. */
  temporary: boolean;
  updatedAt: string;
}

export interface AskState {
  question: string;
  /** invariant: ask without keeping it. */
  quick: boolean;
  sending: boolean;
  error: string | null;
  /** invariant: newest first; null until loaded. */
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
      // why: what was typed stays, to send again.
      return { ...state, sending: false, error: action.error };
    case 'loaded':
      return { ...state, chats: action.chats };
  }
}

export const canAsk = (state: AskState): boolean =>
  !state.sending && state.question.trim().length > 0;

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

export const keptLine = (state: AskState, isManager: boolean): string =>
  state.quick
    ? 'Not kept: only you see this, and it is cleared after a day.'
    : isManager
      ? 'Kept under your conversations here.'
      : 'Kept: you and the project manager can read it later.';

export function askLists(state: AskState, me: string): { mine: AskChat[]; theirs: AskChat[] } {
  const chats = state.chats ?? [];
  return {
    mine: chats.filter((chat) => chat.ownerSubject === me),
    theirs: chats.filter((chat) => chat.ownerSubject !== me),
  };
}

export const chatTitle = (chat: AskChat): string =>
  chat.title ?? (chat.temporary ? 'Quick question' : 'Conversation');
