/**
 * The composer's folded tools button (composer-tools-menu.tsx): closed, or
 * open on its first level (where dropped files go, Attach a file, Tools,
 * Prompt libraries, Voice) or on its second (the voice panel). Tested in composer-tools-menu.model.test.ts.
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
export const TOOLS_LABEL = 'Files, tools, prompts and voice';

export type ToolsMenuItem = 'drop' | 'attach' | 'tools' | 'prompts' | 'voice';

/**
 * The first level's items, in order: the switch for where uploads go only
 * in a space's chat, Attach only where files are taken, Tools only where
 * they can be chosen, Voice only with a speaker menu.
 */
export function menuItems(context: {
  canAttach: boolean;
  hasTools: boolean;
  hasVoice: boolean;
  inSpace?: boolean;
}): ToolsMenuItem[] {
  return [
    ...(context.inSpace ? (['drop'] as const) : []),
    ...(context.canAttach ? (['attach'] as const) : []),
    ...(context.hasTools ? (['tools'] as const) : []),
    'prompts',
    ...(context.hasVoice ? (['voice'] as const) : []),
  ];
}

/**
 * Whether the tools fold at all: with only the prompt picker to hold, a
 * menu of one item would be a button with an extra tap.
 */
export function foldsTools(context: {
  canAttach: boolean;
  hasTools: boolean;
  hasVoice: boolean;
}): boolean {
  return context.canAttach || context.hasTools || context.hasVoice;
}

/**
 * Whether a row can be pressed while the message box is off (a message on
 * its way, no model set up): only Tools, which is about the chat and not
 * the message.
 */
export function pressable(item: ToolsMenuItem, boxOff: boolean): boolean {
  return !boxOff || item === 'tools';
}

/** Which level shows: none, the first, or the voice panel (only when there is one). */
export function shownLevel(state: ToolsMenuState, hasVoice: boolean): 'none' | 'tools' | 'voice' {
  if (!state.open) return 'none';
  if (state.level === 'voice') return hasVoice ? 'voice' : 'none';
  return 'tools';
}
