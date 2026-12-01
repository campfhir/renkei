/**
 * The composer's folded tools button (composer-tools-menu.tsx): closed, or
 * open on its first level (where dropped files go, Attach a file, Prompt
 * libraries, Voice) or on its second (the voice panel). Tested in composer-tools-menu.model.test.ts.
 */

export interface ToolsMenuState {
  open: boolean;
  level: 'tools' | 'voice';
}

export const initialToolsMenu: ToolsMenuState = { open: false, level: 'tools' };

export type ToolsMenuAction =
  | { type: 'toggled' }
  /** Closed by an item, Escape, a click outside or the panel's own close. */
  | { type: 'closed' }
  | { type: 'voiceOpened' }
  | { type: 'backToTools' };

export function toolsMenuReducer(state: ToolsMenuState, action: ToolsMenuAction): ToolsMenuState {
  switch (action.type) {
    case 'toggled':
      // Opening always starts at the first level.
      return { open: !state.open, level: 'tools' };
    case 'closed':
      return initialToolsMenu;
    case 'voiceOpened':
      return state.open ? { ...state, level: 'voice' } : state;
    case 'backToTools':
      return { ...state, level: 'tools' };
  }
}

/** The button's name, which is also its tooltip and the menu's name. */
export const TOOLS_LABEL = 'Files, prompts and voice';

export type ToolsMenuItem = 'drop' | 'attach' | 'prompts' | 'voice';

/**
 * The first level's items, in order: the switch for where uploads go only
 * once this browser remembers an answer, Attach only where files are taken, Voice
 * only with a speaker menu.
 */
export function menuItems(context: {
  canAttach: boolean;
  hasVoice: boolean;
  remembersDrop?: boolean;
}): ToolsMenuItem[] {
  return [
    ...(context.remembersDrop ? (['drop'] as const) : []),
    ...(context.canAttach ? (['attach'] as const) : []),
    'prompts',
    ...(context.hasVoice ? (['voice'] as const) : []),
  ];
}

/**
 * Whether the tools fold at all: with only the prompt picker to hold, a
 * menu of one item would be a button with an extra tap.
 */
export function foldsTools(context: { canAttach: boolean; hasVoice: boolean }): boolean {
  return context.canAttach || context.hasVoice;
}

/** Which level shows: none, the first, or the voice panel (only when there is one). */
export function shownLevel(state: ToolsMenuState, hasVoice: boolean): 'none' | 'tools' | 'voice' {
  if (!state.open) return 'none';
  if (state.level === 'voice') return hasVoice ? 'voice' : 'none';
  return 'tools';
}
