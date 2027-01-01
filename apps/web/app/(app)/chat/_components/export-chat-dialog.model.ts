/**
 * The chat's Export dialog (export-chat-dialog.tsx), opened from the
 * chat's ⋯ menu: the chat as Markdown, with or without its tool calls,
 * copied or downloaded. What the Markdown holds is
 * lib/chat/export-markdown.ts's. Tested in export-chat-dialog.model.test.ts.
 */

export interface ExportChatState {
  toolCalls: boolean;
  /** The last Copy reached the clipboard, and nothing was changed since. */
  copied: boolean;
  error: string | null;
}

export const initialExportChat: ExportChatState = { toolCalls: false, copied: false, error: null };

export type ExportChatAction =
  { type: 'toolCallsSet'; on: boolean } | { type: 'copied' } | { type: 'copyFailed' };

export function exportChatReducer(
  state: ExportChatState,
  action: ExportChatAction
): ExportChatState {
  switch (action.type) {
    case 'toolCallsSet':
      // What was copied is no longer what the dialog offers.
      return { toolCalls: action.on, copied: false, error: null };
    case 'copied':
      return { ...state, copied: true, error: null };
    case 'copyFailed':
      return { ...state, copied: false, error: 'The chat could not be copied.' };
  }
}

/** Where Download gets the file. */
export function exportHref(chatId: string, state: Pick<ExportChatState, 'toolCalls'>): string {
  return `/api/chat/chats/${chatId}/export${state.toolCalls ? '?tools=1' : ''}`;
}
