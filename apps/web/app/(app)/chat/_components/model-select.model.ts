import type { ModelOption } from '@/lib/chat/views';

type Searchable = Pick<ModelOption, 'id' | 'label' | 'provider' | 'model'>;

/** why: a roster this long gets a search box; a shorter one is read at a glance. */
export const SEARCH_FROM = 6;

export function showsSearch(models: readonly unknown[]): boolean {
  return models.length >= SEARCH_FROM;
}

/**
 * invariant: roster order is kept. Every word typed must appear somewhere
 * in the label, the provider or the model id, in any case.
 */
export function matchingModels<M extends Searchable>(models: readonly M[], query: string): M[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...models];
  return models.filter((model) => {
    const text = `${model.label} ${model.provider} ${model.model}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export interface ModelSelectState {
  open: boolean;
  /**
   * invariant: true when opened in a narrow composer, where the settings card
   * comes first and the roster is one level in.
   */
  narrow: boolean;
  level: 'settings' | 'models';
  query: string;
  /** invariant: null until a search or an arrow key puts the keyboard on a row. */
  activeId: string | null;
}

export const closedModelSelect: ModelSelectState = {
  open: false,
  narrow: false,
  level: 'models',
  query: '',
  activeId: null,
};

export type ModelSelectAction =
  /** invariant: `narrow` is how wide the composer was at the moment of the press. */
  | { type: 'toggled'; narrow?: boolean }
  | { type: 'dismissed' }
  | { type: 'modelsOpened' }
  | { type: 'backToSettings' }
  | { type: 'searched'; query: string; models: readonly Searchable[] }
  /** invariant: `by` is one row down (1) or up (-1) among the rows the search kept. */
  | { type: 'moved'; by: 1 | -1; models: readonly Searchable[] }
  | { type: 'picked'; supportsThinking: boolean };

export function modelSelectReducer(
  state: ModelSelectState,
  action: ModelSelectAction
): ModelSelectState {
  switch (action.type) {
    case 'toggled': {
      // invariant: every opening starts from the whole roster, and on a phone from the settings.
      if (state.open) return closedModelSelect;
      const narrow = action.narrow === true;
      return { ...closedModelSelect, open: true, narrow, level: narrow ? 'settings' : 'models' };
    }
    case 'dismissed':
      return closedModelSelect;
    case 'modelsOpened':
      return state.open ? { ...state, level: 'models' } : state;
    case 'backToSettings':
      return { ...state, level: 'settings', query: '', activeId: null };
    case 'searched': {
      const first = action.query.trim() ? matchingModels(action.models, action.query)[0] : null;
      return { ...state, query: action.query, activeId: first?.id ?? null };
    }
    case 'moved': {
      const rows = matchingModels(action.models, state.query);
      if (rows.length === 0) return { ...state, activeId: null };
      const at = rows.findIndex((row) => row.id === state.activeId);
      const next = at === -1 ? (action.by === 1 ? 0 : rows.length - 1) : at + action.by;
      const row = rows[Math.min(rows.length - 1, Math.max(0, next))];
      return { ...state, activeId: row?.id ?? null };
    }
    case 'picked':
      // why: on a phone the pick goes back to the settings card, which names it.
      if (state.narrow) return { ...state, level: 'settings', query: '', activeId: null };
      // why: a model that takes a thinking budget keeps the menu open, since
      // its switch is right there to be set next.
      return action.supportsThinking ? state : closedModelSelect;
  }
}

export function enterPicks<M extends Searchable>(
  state: ModelSelectState,
  models: readonly M[]
): M | null {
  return matchingModels(models, state.query).find((row) => row.id === state.activeId) ?? null;
}

/** invariant: all in px. */
export const MENU_WIDTH = 288;
export const MENU_MAX_HEIGHT = 448;
export const MENU_MIN_HEIGHT = 176;
export const MENU_MARGIN = 8;

export const MENU_GAP = 4;

export interface MenuPlacement {
  width: number;
  /** invariant: measured from the button's left edge; negative is pulled left. */
  left: number;
  /** invariant: the whole menu's height limit; the list scrolls inside it. */
  maxHeight: number;
  /** invariant: how far above its button's top edge the menu's bottom sits. */
  lift: number;
}

/**
 * invariant: the menu opens upward from its button's left edge and stays on
 * screen: no wider than the screen, pulled left when it would run off the
 * right edge, no taller than the room between the button and the top of the
 * page's content.
 *
 * why: given the composer's box (a narrow composer), it is a card as wide as
 * the box, sitting just above it rather than over the text being written.
 */
export function placeMenu(input: {
  buttonLeft: number;
  buttonTop: number;
  viewportWidth: number;
  /** invariant: where the page's content starts, under the app's top bar. */
  contentTop: number;
  box?: { left: number; top: number; width: number };
}): MenuPlacement {
  if (input.box) {
    const room = input.box.top - Math.max(0, input.contentTop) - 2 * MENU_MARGIN;
    return {
      width: input.box.width,
      left: input.box.left - input.buttonLeft,
      maxHeight: Math.max(MENU_MIN_HEIGHT, Math.min(MENU_MAX_HEIGHT, room)),
      lift: input.buttonTop - input.box.top + MENU_MARGIN,
    };
  }
  const width = Math.max(0, Math.min(MENU_WIDTH, input.viewportWidth - 2 * MENU_MARGIN));
  const overflow = input.buttonLeft + width + MENU_MARGIN - input.viewportWidth;
  const left = Math.max(MENU_MARGIN - input.buttonLeft, Math.min(0, -overflow));
  const room = input.buttonTop - Math.max(0, input.contentTop) - 2 * MENU_MARGIN;
  const maxHeight = Math.max(MENU_MIN_HEIGHT, Math.min(MENU_MAX_HEIGHT, room));
  return { width, left, maxHeight, lift: MENU_GAP };
}
