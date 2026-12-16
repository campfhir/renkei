/**
 * why: the row menu's flip and the list's scrolling are layout, measured
 * in the browser, so they stay in the component.
 */

import type { ChatListItem } from '@/lib/chat/views';

export type ReturnEvent = { type: 'visibilitychange' } | { type: 'pageshow'; persisted: boolean };

/**
 * why: an unknown is not offline. A pageshow only counts when the page
 * came back from the back-forward cache, since a first load already has
 * fresh data.
 */
export function shouldRefreshOnReturn(
  event: ReturnEvent,
  page: { visible: boolean; online: boolean | undefined }
): boolean {
  if (event.type === 'pageshow' && !event.persisted) return false;
  if (!page.visible) return false;
  return page.online !== false;
}

export interface ChatStates {
  active: boolean;
  archived: boolean;
}

export interface ChatListState {
  states: ChatStates;
  /** invariant: the older chats "Load more" paged in, beyond the server's recent window. */
  extraChats: ChatListItem[];
  /** invariant: null when there is nothing older. */
  moreBefore: string | null;
  loadingMore: boolean;
}

export type ChatListAction =
  | { type: 'statesChanged'; states: ChatStates }
  | { type: 'serverCursor'; moreChatsBefore: string | null }
  | { type: 'loadMoreStarted' }
  | { type: 'loadMoreAnswered'; chats: ChatListItem[]; nextBefore: string | null }
  | { type: 'loadMoreFailed' }
  /** why: a paged-in copy goes too, since no refresh can drop it. */
  | { type: 'chatDeleted'; chatId: string };

export function initialChatListState(data: { moreChatsBefore: string | null }): ChatListState {
  return {
    states: { active: true, archived: false },
    extraChats: [],
    moreBefore: data.moreChatsBefore,
    loadingMore: false,
  };
}

export function chatListReducer(state: ChatListState, action: ChatListAction): ChatListState {
  switch (action.type) {
    case 'statesChanged':
      return { ...state, states: action.states };
    case 'serverCursor':
      // why: only follow the server's cursor while nothing has been paged in:
      // once "Load more" has advanced it, a refresh (the window never
      // moves) must not rewind it and re-offer rows already loaded.
      if (state.extraChats.length > 0 || state.moreBefore === action.moreChatsBefore) return state;
      return { ...state, moreBefore: action.moreChatsBefore };
    case 'loadMoreStarted':
      return { ...state, loadingMore: true };
    case 'loadMoreAnswered':
      return {
        ...state,
        loadingMore: false,
        extraChats: [...state.extraChats, ...action.chats],
        moreBefore: action.nextBefore,
      };
    case 'loadMoreFailed':
      return { ...state, loadingMore: false };
    case 'chatDeleted':
      if (!state.extraChats.some((chat) => chat.id === action.chatId)) return state;
      return { ...state, extraChats: state.extraChats.filter((chat) => chat.id !== action.chatId) };
  }
}

export function canLoadMore(state: ChatListState): boolean {
  return state.moreBefore !== null && !state.loadingMore;
}

/**
 * why: a chat touched again falls back inside the server's window, and
 * the fresh copy wins over the paged-in one.
 */
export function listedChats(fresh: readonly ChatListItem[], state: ChatListState): ChatListItem[] {
  const freshIds = new Set(fresh.map((chat) => chat.id));
  return [...fresh, ...state.extraChats.filter((chat) => !freshIds.has(chat.id))];
}

export function stateCounts(chats: readonly ChatListItem[]): { active: number; archived: number } {
  return {
    active: chats.filter((chat) => !chat.archived).length,
    archived: chats.filter((chat) => chat.archived).length,
  };
}

export function isCustomFilter(states: ChatStates): boolean {
  return !states.active || states.archived;
}

/** invariant: by the chat's last activity, in local time. */
export function dayGroup(iso: string, now: Date): string {
  const date = new Date(iso);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  if (date.getTime() >= startOfToday) return 'Today';
  if (date.getTime() >= startOfToday - day) return 'Yesterday';
  if (date.getTime() >= startOfToday - 7 * day) return 'This week';
  return 'Earlier';
}

export interface ChatListView {
  groups: [string, ChatListItem[]][];
  shared: ChatListItem[];
  /** invariant: null when something is listed. */
  empty: string | null;
}

export function chatListView(
  chats: readonly ChatListItem[],
  state: ChatListState,
  now: Date
): ChatListView {
  const { states } = state;
  const shown = (chat: ChatListItem) => (chat.archived ? states.archived : states.active);
  const mine = chats.filter((chat) => chat.via === 'owner' && shown(chat));
  const shared = chats.filter((chat) => chat.via !== 'owner' && shown(chat));
  const groups = new Map<string, ChatListItem[]>();
  for (const chat of mine) {
    const key = dayGroup(chat.updatedAt, now);
    groups.set(key, [...(groups.get(key) ?? []), chat]);
  }
  const empty =
    groups.size > 0 || shared.length > 0
      ? null
      : chats.length === 0 && state.moreBefore === null
        ? 'Your chats will appear here.'
        : !states.active && !states.archived
          ? 'Nothing to show — pick Active or Archived.'
          : states.active
            ? 'No active chats.'
            : 'No archived chats.';
  return { groups: [...groups.entries()], shared, empty };
}

export type RowAction = 'rename' | 'move' | 'share' | 'archive' | 'delete';

/**
 * why: a chat in a code space belongs to its repository and a temporary
 * chat stands outside spaces (lib/chat/temporary.ts), so neither is moved
 * into a chat space from here.
 */
export function rowActions(chat: Pick<ChatListItem, 'spaceKind' | 'temporary'>): RowAction[] {
  return chat.spaceKind === 'code' || chat.temporary
    ? ['rename', 'share', 'archive', 'delete']
    : ['rename', 'move', 'share', 'archive', 'delete'];
}

export type ChatRowKind = 'chat' | 'space' | 'code' | 'local' | 'temporary';

/**
 * why: a chat in a local code space has a mark of its own, a computer, so
 * the ones that work on the person's machine are told apart at a glance.
 */
export function rowKind(
  chat: Pick<ChatListItem, 'spaceId' | 'spaceKind' | 'spaceLocal' | 'temporary'>
): ChatRowKind {
  if (chat.spaceKind === 'code') return chat.spaceLocal ? 'local' : 'code';
  if (chat.spaceId) return 'space';
  // invariant: a temporary chat is never in a space (lib/chat/temporary.ts).
  if (chat.temporary) return 'temporary';
  return 'chat';
}
