import {
  CHORD_HREFS,
  isChordId,
  matchesShortcut,
  stepSequence,
  type Platform,
  type SequenceStep,
} from '@/lib/shortcuts';
import type { ChatListItem, ModelOption } from '@/lib/chat/views';

export const SWITCHER_LIMIT = 10;

export function chatIdOf(pathname: string): string | null {
  const match = /^\/chat\/([0-9a-f-]{36})(?:\/|$)/i.exec(pathname);
  return match ? match[1] : null;
}

export function recentChats(chats: readonly ChatListItem[]): ChatListItem[] {
  return chats
    .filter((chat) => !chat.archived)
    .sort((a, b) => (b.lastMessageAt ?? b.updatedAt).localeCompare(a.lastMessageAt ?? a.updatedAt))
    .slice(0, SWITCHER_LIMIT);
}

export function chatIcon(chat: Pick<ChatListItem, 'spaceKind' | 'spaceId'>) {
  if (chat.spaceKind === 'code') return 'code' as const;
  return chat.spaceId ? ('planet' as const) : ('chat' as const);
}

export interface KeyPress {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  isComposing: boolean;

  defaultPrevented: boolean;
  /** invariant: true when the key went to a field, an editor or anything that says it is a textbox. */
  typing: boolean;
  /** invariant: a dialog is the switcher, the quick chat, a tour or a confirmation. */
  dialogOpen: boolean;
}

export interface KeyContext {
  platform: Platform;
  isOperator: boolean;
  pathname: string;

  typed: readonly string[];
}

export type KeyRoute =
  | { kind: 'ignore' }
  | { kind: 'reset' }
  | { kind: 'switch-chat'; back: boolean }
  /** invariant: `href` is null when the person is already there. */
  | { kind: 'go'; href: string | null }
  | { kind: 'sequence'; step: SequenceStep };

/**
 * invariant: chords work everywhere, a text field included. Bare keys only
 * count off the keyboard's business: not with a modifier held, not as the
 * repeat of a held key or mid-composition, not in a field, not over a dialog.
 */
export function routeKey(press: KeyPress, context: KeyContext): KeyRoute {
  const { platform } = context;
  if (matchesShortcut('switch-chat', press, platform, true)) {
    return { kind: 'switch-chat', back: press.shiftKey };
  }
  for (const [id, href] of Object.entries(CHORD_HREFS)) {
    if (!isChordId(id) || !matchesShortcut(id, press, platform)) continue;
    // why: the Organization is the operators'; for anyone else the keys are free.
    if (id === 'organization' && !context.isOperator) continue;
    return { kind: 'go', href: href === context.pathname ? null : href };
  }

  if (press.key === 'Escape') return { kind: 'reset' };
  if (press.ctrlKey || press.metaKey || press.altKey || press.shiftKey) return { kind: 'ignore' };
  if (press.repeat || press.isComposing || press.defaultPrevented) return { kind: 'ignore' };
  if (press.key.length !== 1) return { kind: 'ignore' };
  if (press.typing) return { kind: 'ignore' };
  if (press.dialogOpen) return { kind: 'reset' };
  return { kind: 'sequence', step: stepSequence(context.typed, press.key) };
}

export function switcherKey(
  key: string
): { kind: 'move'; delta: 1 | -1 } | { kind: 'open' } | null {
  if (key === 'ArrowDown') return { kind: 'move', delta: 1 };
  if (key === 'ArrowUp') return { kind: 'move', delta: -1 };
  if (key === 'Enter') return { kind: 'open' };
  return null;
}

export interface SwitcherState {
  items: ChatListItem[];
  active: number;

  currentChatId: string | null;
}

export interface ShortcutsState {
  quickOpen: boolean;
  switcher: SwitcherState | null;
}

export type ShortcutsAction =
  | { type: 'switch-chat'; back: boolean; chats: readonly ChatListItem[]; pathname: string }
  | { type: 'switcher-loaded'; chats: readonly ChatListItem[] }
  | { type: 'switcher-move'; delta: number }
  | { type: 'switcher-hover'; index: number }
  | { type: 'switcher-close' }
  | { type: 'new-chat' }
  | { type: 'quick-close' }
  | { type: 'navigated' };

export const initialShortcuts: ShortcutsState = { quickOpen: false, switcher: null };

/** why: on a chat it opens on the chat before this one, as an app switcher does. */
export function openSwitcher(chats: readonly ChatListItem[], pathname: string): SwitcherState {
  const items = recentChats(chats);
  const currentChatId = chatIdOf(pathname);
  return {
    items,
    active: items.length > 1 && items[0].id === currentChatId ? 1 : 0,
    currentChatId,
  };
}

function moved(switcher: SwitcherState, delta: number): SwitcherState {
  const count = switcher.items.length;
  return { ...switcher, active: count ? (switcher.active + delta + count) % count : 0 };
}

export function shortcutsReducer(state: ShortcutsState, action: ShortcutsAction): ShortcutsState {
  switch (action.type) {
    case 'switch-chat':
      return {
        quickOpen: false,
        switcher: state.switcher
          ? moved(state.switcher, action.back ? -1 : 1)
          : openSwitcher(action.chats, action.pathname),
      };
    case 'switcher-loaded': {
      if (!state.switcher) return state;
      const items = recentChats(action.chats);
      const active = Math.min(state.switcher.active, Math.max(items.length - 1, 0));
      return { ...state, switcher: { ...state.switcher, items, active } };
    }
    case 'switcher-move':
      return state.switcher ? { ...state, switcher: moved(state.switcher, action.delta) } : state;
    case 'switcher-hover':
      return state.switcher
        ? { ...state, switcher: { ...state.switcher, active: action.index } }
        : state;
    case 'switcher-close':
      return { ...state, switcher: null };
    case 'new-chat':
      return { quickOpen: true, switcher: null };
    case 'quick-close':
      return { ...state, quickOpen: false };
    case 'navigated':
      return initialShortcuts;
  }
}

export function activeChat(switcher: SwitcherState): ChatListItem | null {
  return switcher.items[switcher.active] ?? null;
}

export function chatHref(switcher: SwitcherState, chat: ChatListItem): string | null {
  return chat.id === switcher.currentChatId ? null : `/chat/${chat.id}`;
}

export interface QuickChatSetup {
  models: Pick<ModelOption, 'id' | 'isDefault'>[];
}

export interface QuickChatState<S extends QuickChatSetup = QuickChatSetup> {
  /** invariant: null until the chat made as the box opened and the composer are both ready. */
  chatId: string | null;
  setup: S | null;
  error: string | null;
  modelId: string | null;
  thinking: boolean;
}

export type QuickChatAction<S extends QuickChatSetup = QuickChatSetup> =
  /**
   * invariant: `modelId` is the model the chat was made on: the person's
   * preferred one, when they have one.
   */
  | { type: 'ready'; chatId: string; setup: S; modelId?: string | null }
  /** invariant: `error` is the server's words, null when it gave none. */
  | { type: 'failed'; stage: 'create' | 'setup'; error: string | null }
  | { type: 'sending' }
  | { type: 'send-failed'; error: string }
  | { type: 'model'; id: string }
  | { type: 'thinking'; on: boolean };

export function initQuickChat<S extends QuickChatSetup>(): QuickChatState<S> {
  return { chatId: null, setup: null, error: null, modelId: null, thinking: false };
}

export function defaultModelId(models: readonly Pick<ModelOption, 'id' | 'isDefault'>[]) {
  return models.find((model) => model.isDefault)?.id ?? models[0]?.id ?? null;
}

export function quickChatReducer<S extends QuickChatSetup>(
  state: QuickChatState<S>,
  action: QuickChatAction<S>
): QuickChatState<S> {
  switch (action.type) {
    case 'ready':
      return {
        ...state,
        chatId: action.chatId,
        setup: action.setup,
        modelId:
          action.setup.models.find((model) => model.id === action.modelId)?.id ??
          defaultModelId(action.setup.models),
      };
    case 'failed':
      return {
        ...state,
        error:
          action.error ??
          (action.stage === 'create' ? 'Could not start a chat' : 'Could not load the composer'),
      };
    case 'sending':
      return { ...state, error: null };
    case 'send-failed':
      return { ...state, error: action.error };
    case 'model':
      return { ...state, modelId: action.id };
    case 'thinking':
      return { ...state, thinking: action.on };
  }
}

export function quickChatView(state: QuickChatState): 'composer' | 'loading' | 'error' {
  if (state.chatId && state.setup) return 'composer';
  return state.error ? 'error' : 'loading';
}

export function noModels(state: QuickChatState): boolean {
  return state.chatId !== null && (state.setup?.models.length ?? 0) === 0;
}

export function quickChatTurn(
  state: QuickChatState,
  input: { text: string; attachments: { id: string }[] }
): { text: string; attachmentIds: string[]; llmModelId: string | null } {
  return {
    text: input.text,
    attachmentIds: input.attachments.map((attachment) => attachment.id),
    llmModelId: state.modelId,
  };
}
