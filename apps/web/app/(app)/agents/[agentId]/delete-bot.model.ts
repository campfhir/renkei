/**
 * why: deleting takes the bot's task history with it and cannot be undone,
 * so the menu's row only asks; the press that deletes is in a dialog that
 * names the bot.
 *
 * invariant: once the delete is sent the dialog cannot be closed and neither
 * button answers, so a second press cannot send it twice. A refused delete
 * keeps the dialog open and says why, with both buttons back, so the person
 * can try again or back out.
 */

export interface DeleteBotState {
  asking: boolean;

  sending: boolean;
  /** invariant: null before a try and while one is sent. */
  error: string | null;

  deleted: boolean;
}

export type DeleteBotAction =
  | { type: 'asked' }
  | { type: 'cancelled' }
  | { type: 'sent' }
  | { type: 'answered'; error: string | null };

export const initialDeleteBot: DeleteBotState = {
  asking: false,
  sending: false,
  error: null,
  deleted: false,
};

export function deleteBotReducer(state: DeleteBotState, action: DeleteBotAction): DeleteBotState {
  switch (action.type) {
    case 'asked':
      return { ...initialDeleteBot, asking: true };
    case 'cancelled':
      // invariant: a delete already sent is not taken back by closing the dialog.
      return state.sending || state.deleted ? state : initialDeleteBot;
    case 'sent':
      return state.asking && !state.sending ? { ...state, sending: true, error: null } : state;
    case 'answered':
      if (!state.sending) return state;
      return action.error === null
        ? { ...state, sending: false, deleted: true }
        : { ...state, sending: false, error: action.error };
  }
}

export function canPress(state: DeleteBotState): boolean {
  return state.asking && !state.sending && !state.deleted;
}

export function confirmLabel(state: DeleteBotState): string {
  return state.sending || state.deleted ? 'Deleting…' : 'Delete bot';
}

export const DELETE_WARNING = 'Its task history is deleted with it. This cannot be undone.';
