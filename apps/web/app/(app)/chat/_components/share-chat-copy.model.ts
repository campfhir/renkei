/**
 * "Send a copy" in a chat's Share dialog (share-chat-copy.tsx): the chat
 * as Markdown — copied, downloaded, or handed to the device's share
 * sheet. Each button sends the chat without its tool calls; the chevron
 * beside it offers the same with them, as a reply's Copy does. The
 * clipboard and the sheet take the Markdown only in the press itself, so
 * both forms are fetched ahead (the export route) and Copy and Share wait
 * for theirs. What the Markdown holds is lib/chat/export-markdown.ts's.
 * Tested in share-chat-copy.model.test.ts.
 */

export type SendWay = 'copy' | 'download' | 'share';

export interface ShareCopyState {
  /** The Markdown in hand, without and with tool calls; null while it is fetched. */
  plain: string | null;
  withTools: string | null;
  /** Whose chevron menu is open. */
  menu: SendWay | null;
  /** The last Copy reached the clipboard. */
  copied: boolean;
  error: string | null;
}

export const initialShareCopy: ShareCopyState = {
  plain: null,
  withTools: null,
  menu: null,
  copied: false,
  error: null,
};

export type ShareCopyAction =
  | { type: 'loaded'; toolCalls: boolean; text: string }
  | { type: 'loadFailed' }
  | { type: 'menuToggled'; way: SendWay }
  | { type: 'menuClosed' }
  | { type: 'copied' }
  | { type: 'copyFailed' }
  | { type: 'shareFailed' };

export function shareCopyReducer(state: ShareCopyState, action: ShareCopyAction): ShareCopyState {
  switch (action.type) {
    case 'loaded':
      return action.toolCalls
        ? { ...state, withTools: action.text }
        : { ...state, plain: action.text };
    case 'loadFailed':
      return { ...state, error: 'The chat could not be read.' };
    case 'menuToggled':
      // One menu at a time: opening another shuts the one that was open.
      return { ...state, menu: state.menu === action.way ? null : action.way };
    case 'menuClosed':
      return state.menu === null ? state : { ...state, menu: null };
    case 'copied':
      return { ...state, copied: true, error: null };
    case 'copyFailed':
      return { ...state, copied: false, error: 'The chat could not be copied.' };
    case 'shareFailed':
      return { ...state, error: 'The chat could not be shared.' };
  }
}

/** The Markdown a press sends, once it is in hand. */
export function textToSend(state: ShareCopyState, toolCalls: boolean): string | null {
  return toolCalls ? state.withTools : state.plain;
}

/** What each chevron's one menu item says. */
export const WITH_TOOL_CALLS: Record<SendWay, string> = {
  copy: 'Copy with tool calls',
  download: 'Download with tool calls',
  share: 'Share with tool calls',
};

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
