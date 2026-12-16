export interface ToolsMenuState {
  open: boolean;
  level: 'tools' | 'voice';
}

export const initialToolsMenu: ToolsMenuState = { open: false, level: 'tools' };

export type ToolsMenuAction =
  { type: 'toggled' } | { type: 'closed' } | { type: 'voiceOpened' } | { type: 'backToTools' };

export function toolsMenuReducer(state: ToolsMenuState, action: ToolsMenuAction): ToolsMenuState {
  switch (action.type) {
    case 'toggled':
      // invariant: opening always starts at the first level.
      return { open: !state.open, level: 'tools' };
    case 'closed':
      return initialToolsMenu;
    case 'voiceOpened':
      return state.open ? { ...state, level: 'voice' } : state;
    case 'backToTools':
      return { ...state, level: 'tools' };
  }
}

/** invariant: also the button's tooltip and the menu's name. */
export const TOOLS_LABEL = 'Files, prompts and voice';

export type ToolsMenuItem = 'drop' | 'attach' | 'prompts' | 'voice';

export function menuItems(context: {
  canAttach: boolean;
  hasVoice: boolean;
  inSpace?: boolean;
}): ToolsMenuItem[] {
  return [
    ...(context.inSpace ? (['drop'] as const) : []),
    ...(context.canAttach ? (['attach'] as const) : []),
    'prompts',
    ...(context.hasVoice ? (['voice'] as const) : []),
  ];
}

/**
 * why: with only the prompt picker to hold, a menu of one item would be a
 * button with an extra tap.
 */
export function foldsTools(context: { canAttach: boolean; hasVoice: boolean }): boolean {
  return context.canAttach || context.hasVoice;
}

export function shownLevel(state: ToolsMenuState, hasVoice: boolean): 'none' | 'tools' | 'voice' {
  if (!state.open) return 'none';
  if (state.level === 'voice') return hasVoice ? 'voice' : 'none';
  return 'tools';
}
