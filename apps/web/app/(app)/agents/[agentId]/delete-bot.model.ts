/**
 * Deleting a bot from its own page: the Delete row in the page's "more"
 * menu (bot-actions.tsx). Deleting takes the bot's task history with it
 * and cannot be undone, so the row only asks; a dialog names the bot and
 * the press that deletes is in the dialog.
 *
 * - Asking opens the dialog. Backing out closes it and nothing is sent.
 * - Once the delete is sent the dialog cannot be closed and neither
 *   button answers, so a second press cannot send it twice.
 * - A delete that went through leaves the page: the bot is gone, and the
 *   person lands on their list of bots.
 * - A refused delete keeps the dialog open and says why, with both
 *   buttons back, so the person can try again or back out.
 *
 * Tested in delete-bot.model.test.ts.
 */

export interface DeleteBotState {
  /** Whether the dialog is up. */
  asking: boolean;
  /** The delete is on its way to the server. */
  sending: boolean;
  /** Why the last try was refused; null before a try and while one is sent. */
  error: string | null;
  /** The bot was deleted: leave its page. */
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
      // A delete already sent is not taken back by closing the dialog.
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

/** Whether Cancel, Delete and the dialog's own close answer a press. */
export function canPress(state: DeleteBotState): boolean {
  return state.asking && !state.sending && !state.deleted;
}

/** What the confirming button reads. */
export function confirmLabel(state: DeleteBotState): string {
  return state.sending || state.deleted ? 'Deleting…' : 'Delete bot';
}

/** What the dialog tells the person before they confirm. */
export const DELETE_WARNING = 'Its task history is deleted with it. This cannot be undone.';
