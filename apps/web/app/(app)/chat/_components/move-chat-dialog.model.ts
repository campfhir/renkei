import type { SpaceListItem } from '@/lib/chat/sidebar';

export interface MoveChatState {
  /** invariant: null while they load. */
  spaces: SpaceListItem[] | null;
  /** invariant: where the chat is going while the move is in flight; undefined when none is. */
  moving: string | null | undefined;
  error: string | null;
}

export function initialMoveChat(spaces: SpaceListItem[] | null): MoveChatState {
  return { spaces, moving: undefined, error: null };
}

export type MoveChatAction =
  | { type: 'spacesLoaded'; spaces: SpaceListItem[] }
  | { type: 'spacesFailed'; error: string }
  /** invariant: `spaceId` null means out of any space. */
  | { type: 'moveStarted'; spaceId: string | null }
  | { type: 'moveFailed'; error: string }
  | { type: 'moved' };

export function moveChatReducer(state: MoveChatState, action: MoveChatAction): MoveChatState {
  switch (action.type) {
    case 'spacesLoaded':
      return { ...state, spaces: action.spaces };
    case 'spacesFailed':
      return { ...state, spaces: [], error: action.error };
    case 'moveStarted':
      // invariant: one move at a time. A second press while one is in flight sends nothing.
      if (state.moving !== undefined) return state;
      return { ...state, moving: action.spaceId, error: null };
    case 'moveFailed':
      return { ...state, moving: undefined, error: action.error };
    case 'moved':
      return { ...state, moving: undefined, error: null };
  }
}

export interface MoveTarget {
  spaceId: string | null;
  label: string;
  /** invariant: where the chat already is, which is shown, not offered. */
  current: boolean;
  disabled: boolean;
}

export function moveTargets(state: MoveChatState, currentSpaceId: string | null): MoveTarget[] {
  const busy = state.moving !== undefined;
  const target = (spaceId: string | null, label: string): MoveTarget => {
    const current = spaceId === currentSpaceId;
    return { spaceId, label, current, disabled: busy || current };
  };
  return [
    target(null, 'No space'),
    ...(state.spaces ?? []).map((space) => target(space.id, space.name)),
  ];
}

export function moveEmptyNote(state: MoveChatState): string | null {
  if (state.spaces === null) return 'Loading spaces…';
  return state.spaces.length === 0 && !state.error
    ? 'You have no spaces yet. Create one under Spaces, then move the chat into it.'
    : null;
}
