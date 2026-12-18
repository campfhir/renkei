/**
 * A space page's Chats tab (space-chats.tsx), with no React: whether the
 * whole list is shown, and renaming a chat from its row — who may, what
 * the dialog opens on, what Rename sends, what a refusal leaves on
 * screen, and the new name shown at once while the page reads the list
 * again. The component makes the call (`chatClient.updateChat`) and
 * dispatches what the person did and what the server answered. Tested in
 * space-chats.model.test.ts.
 */

/** What the tab needs of a chat to list and rename it. */
export interface SpaceChatRow {
  id: string;
  title: string | null;
  /** 'owner' for the viewer's own chat: the only one they may rename. */
  via: 'owner' | 'grant' | 'space';
}

export interface Renaming {
  chatId: string;
  draft: string;
  saving: boolean;
  error: string | null;
}

export interface SpaceChatsState {
  /** Every chat is listed, not just the recent ones. */
  showAll: boolean;
  renaming: Renaming | null;
  /**
   * Names saved here, by chat, shown over the list's own until the page
   * has read the list again; null is a name cleared.
   */
  renamed: Record<string, string | null>;
}

export type SpaceChatsAction =
  | { type: 'toggle-all' }
  /** The row's Rename: the dialog opens on the name as the row shows it. */
  | { type: 'rename-open'; chat: SpaceChatRow }
  | { type: 'rename-type'; draft: string }
  | { type: 'rename-cancel' }
  | { type: 'rename-sent' }
  | { type: 'rename-saved'; chatId: string; title: string | null }
  /** Refused: the dialog stays open on what was typed, and says why. */
  | { type: 'rename-failed'; error: string }
  /** The page read the list again: what it now says is the name. */
  | { type: 'listed'; chats: SpaceChatRow[] };

export function initSpaceChats(): SpaceChatsState {
  return { showAll: false, renaming: null, renamed: {} };
}

/** Only the chat's owner renames it; the others in the space read it. */
export function canRename(chat: SpaceChatRow): boolean {
  return chat.via === 'owner';
}

/** The name a row shows: one saved here, else the list's, else none. */
export function titleOf(state: SpaceChatsState, chat: SpaceChatRow): string | null {
  return chat.id in state.renamed ? state.renamed[chat.id]! : chat.title;
}

export function spaceChatsReducer(
  state: SpaceChatsState,
  action: SpaceChatsAction
): SpaceChatsState {
  switch (action.type) {
    case 'toggle-all':
      return { ...state, showAll: !state.showAll };
    case 'rename-open':
      if (!canRename(action.chat)) return state;
      return {
        ...state,
        renaming: {
          chatId: action.chat.id,
          draft: titleOf(state, action.chat) ?? '',
          saving: false,
          error: null,
        },
      };
    case 'rename-type':
      return state.renaming
        ? { ...state, renaming: { ...state.renaming, draft: action.draft } }
        : state;
    case 'rename-cancel':
      return state.renaming?.saving ? state : { ...state, renaming: null };
    case 'rename-sent':
      return state.renaming
        ? { ...state, renaming: { ...state.renaming, saving: true, error: null } }
        : state;
    case 'rename-saved':
      return {
        ...state,
        renaming: null,
        renamed: { ...state.renamed, [action.chatId]: action.title },
      };
    case 'rename-failed':
      return state.renaming
        ? { ...state, renaming: { ...state.renaming, saving: false, error: action.error } }
        : state;
    case 'listed': {
      const listed = new Map(action.chats.map((chat) => [chat.id, chat.title]));
      const renamed = Object.fromEntries(
        Object.entries(state.renamed).filter(([id, title]) => listed.get(id) !== title)
      );
      return Object.keys(renamed).length === Object.keys(state.renamed).length
        ? state
        : { ...state, renamed };
    }
  }
}

/**
 * What Rename does: nothing while a save is on its way; close without a
 * request when the name is unchanged; otherwise save the trimmed name —
 * an empty one clears it, and the chat reads "New chat" again.
 */
export function renameRequest(
  state: SpaceChatsState,
  chat: SpaceChatRow
): { kind: 'ignore' } | { kind: 'close' } | { kind: 'save'; title: string | null } {
  const renaming = state.renaming;
  if (!renaming || renaming.saving || renaming.chatId !== chat.id) return { kind: 'ignore' };
  const next = renaming.draft.trim() || null;
  if (next === titleOf(state, chat)) return { kind: 'close' };
  return { kind: 'save', title: next };
}
