/**
 * Copy chat and Download chat in a chat's Share dialog (share-chat-copy.tsx): the chat
 * as Markdown, copied or downloaded. Each button sends the chat without
 * its tool calls; the chevron beside it offers the same with them, as a
 * reply's Copy does. On a phone or tablet Download hands the file to the
 * device's share sheet instead of the browser's downloads. The clipboard
 * and the sheet take the Markdown only in the press itself, so both forms
 * are fetched ahead (the export route) and a press waits for its own. What the Markdown holds is lib/chat/export-markdown.ts's.
 * Tested in share-chat-copy.model.test.ts.
 */

export type SendWay = 'copy' | 'download';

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
};

/**
 * How Download delivers the file: through the share sheet on a device
 * whose pointer is a finger and whose sheet takes a Markdown file, else
 * as the browser's own download (a desktop has a folder for those; a
 * phone's sheet is where "Save to Files" and the apps are).
 */
export function downloadWay(device: {
  hasShareSheet: boolean;
  touch: boolean;
  sharesFile: boolean;
}): 'sheet' | 'link' {
  return device.hasShareSheet && device.touch && device.sharesFile ? 'sheet' : 'link';
}

/** Where the Markdown is fetched from, and what Download links to. */
export function exportHref(chatId: string, toolCalls: boolean): string {
  return `/api/chat/chats/${chatId}/export${toolCalls ? '?tools=1' : ''}`;
}
