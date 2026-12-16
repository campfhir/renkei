export interface ChatTitleState {
  editing: boolean;
  draft: string;
  saving: boolean;
}

export type ChatTitleAction =
  | { type: 'start'; title: string; canRename: boolean }
  | { type: 'type'; draft: string }
  | { type: 'cancel' }
  | { type: 'save-started' }
  | { type: 'save-finished' };

export function initChatTitle(title: string): ChatTitleState {
  return { editing: false, draft: title, saving: false };
}

export function chatTitleReducer(state: ChatTitleState, action: ChatTitleAction): ChatTitleState {
  switch (action.type) {
    case 'start':
      return action.canRename ? { ...state, editing: true, draft: action.title } : state;
    case 'type':
      return { ...state, draft: action.draft };
    case 'cancel':
      return { ...state, editing: false };
    case 'save-started':
      return { ...state, saving: true };
    case 'save-finished':
      return { ...state, saving: false, editing: false };
  }
}

export function commitRename(
  state: ChatTitleState,
  title: string
): { kind: 'ignore' } | { kind: 'close' } | { kind: 'save'; title: string } {
  if (state.saving) return { kind: 'ignore' };
  const next = state.draft.trim();
  if (!next || next === title) return { kind: 'close' };
  return { kind: 'save', title: next };
}
