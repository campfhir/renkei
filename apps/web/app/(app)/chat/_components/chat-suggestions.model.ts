/**
 * When a chat asks the server for the prompts it suggests after its last
 * reply, and which it shows. A set belongs to the message it follows: the
 * one kept for the last reply comes with the page and nothing is asked;
 * once the chat has moved on a set is no longer shown and a new one is
 * asked for. While a reply runs there are none.
 */

export interface ChatSuggestionsState {
  /** The message the set follows; null before there is a set. */
  after: string | null;
  prompts: readonly string[];
}

export type ChatSuggestionsAction = { type: 'answered'; after: string; prompts: readonly string[] };

/** Where the chat stands. */
export interface ChatStanding {
  /** The viewer composes here and the chat has something to go on. */
  enabled: boolean;
  running: boolean;
  /** The last message's id: a new one means the chat has moved on. */
  lastMessageId: string | null;
}

/** One list for none, so a composer given none does not see a new one each render. */
const NONE: readonly string[] = [];

export function initChatSuggestions(page: {
  lastMessageId: string | null;
  /** The set kept for the last message, null when there is none. */
  kept: readonly string[] | null;
}): ChatSuggestionsState {
  return page.kept && page.lastMessageId
    ? { after: page.lastMessageId, prompts: page.kept }
    : { after: null, prompts: NONE };
}

export function chatSuggestionsReducer(
  state: ChatSuggestionsState,
  action: ChatSuggestionsAction
): ChatSuggestionsState {
  switch (action.type) {
    case 'answered':
      return { after: action.after, prompts: action.prompts };
    default:
      return state;
  }
}

/** The message to ask for suggestions after, or null when there is nothing to ask. */
export function askAfter(state: ChatSuggestionsState, chat: ChatStanding): string | null {
  if (!chat.enabled || chat.running || state.after === chat.lastMessageId) return null;
  return chat.lastMessageId;
}

export function shownSuggestions(
  state: ChatSuggestionsState,
  chat: ChatStanding
): readonly string[] {
  if (!chat.enabled || chat.running || state.after !== chat.lastMessageId) return NONE;
  return state.prompts;
}
