/**
 * "Send a copy" in a chat's Share dialog (share-chat-copy.tsx): the chat
 * as a Markdown file handed to the device's share sheet, with or without
 * its tool calls. The sheet opens only from the press itself, so the
 * file is fetched ahead (the export route) and the button waits for it.
 * Tested in share-chat-copy.model.test.ts.
 */

export interface ShareCopyState {
  toolCalls: boolean;
  /** The Markdown in hand for `toolCalls` as it stands; null while it is fetched. */
  text: string | null;
  error: string | null;
}

export const initialShareCopy: ShareCopyState = { toolCalls: false, text: null, error: null };

export type ShareCopyAction =
  | { type: 'toolCallsSet'; on: boolean }
  /** `toolCalls`: what the fetch that answered was for. */
  | { type: 'loaded'; toolCalls: boolean; text: string }
  | { type: 'loadFailed'; toolCalls: boolean }
  | { type: 'shareFailed' };

export function shareCopyReducer(state: ShareCopyState, action: ShareCopyAction): ShareCopyState {
  switch (action.type) {
    case 'toolCallsSet':
      if (action.on === state.toolCalls) return state;
      return { toolCalls: action.on, text: null, error: null };
    case 'loaded':
      // An answer for the other setting came back late: not the file on offer.
      if (action.toolCalls !== state.toolCalls) return state;
      return { ...state, text: action.text, error: null };
    case 'loadFailed':
      if (action.toolCalls !== state.toolCalls) return state;
      return { ...state, text: null, error: 'The chat could not be read.' };
    case 'shareFailed':
      return { ...state, error: 'The chat could not be shared.' };
  }
}

/** The button is off until the file is in hand. */
export function canSendCopy(state: ShareCopyState): boolean {
  return state.text !== null;
}

/**
 * What the share sheet is handed: the file where the device shares files
 * of this kind, else the Markdown as text under the chat's name.
 */
export function shareKind(canShareFile: boolean): 'file' | 'text' {
  return canShareFile ? 'file' : 'text';
}
