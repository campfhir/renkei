/**
 * "Send a copy" in a chat's Share dialog (share-chat-copy.tsx): the chat
 * as Markdown, with or without its tool calls — copied, downloaded, or
 * handed to the device's share sheet. The clipboard and the sheet take
 * it only in the press itself, so the Markdown is fetched ahead (the
 * export route) and Copy and Share wait for it. What the Markdown holds
 * is lib/chat/export-markdown.ts's. Tested in share-chat-copy.model.test.ts.
 */

export interface ShareCopyState {
  toolCalls: boolean;
  /** The Markdown in hand for `toolCalls` as it stands; null while it is fetched. */
  text: string | null;
  /** The last Copy reached the clipboard, and nothing was changed since. */
  copied: boolean;
  error: string | null;
}

export const initialShareCopy: ShareCopyState = {
  toolCalls: false,
  text: null,
  copied: false,
  error: null,
};

export type ShareCopyAction =
  | { type: 'toolCallsSet'; on: boolean }
  /** `toolCalls`: what the fetch that answered was for. */
  | { type: 'loaded'; toolCalls: boolean; text: string }
  | { type: 'loadFailed'; toolCalls: boolean }
  | { type: 'copied' }
  | { type: 'copyFailed' }
  | { type: 'shareFailed' };

export function shareCopyReducer(state: ShareCopyState, action: ShareCopyAction): ShareCopyState {
  switch (action.type) {
    case 'toolCallsSet':
      if (action.on === state.toolCalls) return state;
      return { toolCalls: action.on, text: null, copied: false, error: null };
    case 'loaded':
      // An answer for the other setting came back late: not the file on offer.
      if (action.toolCalls !== state.toolCalls) return state;
      return { ...state, text: action.text, error: null };
    case 'loadFailed':
      if (action.toolCalls !== state.toolCalls) return state;
      return { ...state, text: null, error: 'The chat could not be read.' };
    case 'copied':
      return { ...state, copied: true, error: null };
    case 'copyFailed':
      return { ...state, copied: false, error: 'The chat could not be copied.' };
    case 'shareFailed':
      return { ...state, error: 'The chat could not be shared.' };
  }
}

/** Copy and Share are off until the Markdown is in hand. */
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

/** Where the Markdown is fetched from, and what Download links to. */
export function exportHref(chatId: string, toolCalls: boolean): string {
  return `/api/chat/chats/${chatId}/export${toolCalls ? '?tools=1' : ''}`;
}
