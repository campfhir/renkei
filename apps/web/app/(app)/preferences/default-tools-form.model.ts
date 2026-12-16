/**
 * invariant: nothing saved means the built-in default for the kind applies;
 * a connector that is always on for the kind is ticked and is not a choice.
 */

export interface ToolOption {
  key: string;
  label: string;

  summary: string;

  keywords: readonly string[];
  /** invariant: how many tools the connector brings. */
  count: number;
}

export interface DefaultToolsState {
  options: readonly ToolOption[];
  /** invariant: what is on while nothing is saved. */
  baseline: readonly string[];
  /** invariant: always on, whatever is ticked. */
  locked: readonly string[];
  /** invariant: null while the person has not touched the built-in default. */
  selected: readonly string[] | null;
  /** invariant: null when the server holds no default for them. */
  saved: readonly string[] | null;

  query: string;
  status: 'idle' | 'saving' | 'saved' | 'failed';
}

export type DefaultToolsAction =
  | { type: 'searched'; query: string }
  | { type: 'toggled'; key: string; on: boolean }
  /**
   * invariant: the header's box turns every row the search shows on or off, not the rows it hides.
   */
  | { type: 'allToggled'; on: boolean }
  | { type: 'saveStarted' }
  | { type: 'saveSucceeded'; saved: readonly string[] | null }
  | { type: 'resetSucceeded' }
  | { type: 'saveFailed' };

export interface ToolRow {
  option: ToolOption;
  on: boolean;
  locked: boolean;
}

export function initDefaultTools(props: {
  options: readonly ToolOption[];
  saved: readonly string[] | null;
  baseline: readonly string[];
  locked: readonly string[];
}): DefaultToolsState {
  return { ...props, selected: props.saved, query: '', status: 'idle' };
}

export function toolsOn(state: DefaultToolsState): string[] {
  return [...new Set([...(state.selected ?? state.baseline), ...state.locked])].sort();
}

/** invariant: in the order the options came in. */
export function toolRows(state: DefaultToolsState): ToolRow[] {
  const query = state.query.trim().toLowerCase();
  const on = new Set(toolsOn(state));
  return state.options
    .filter(
      (option) =>
        query === '' ||
        [option.label, option.key, option.summary, ...option.keywords].some((text) =>
          text.toLowerCase().includes(query)
        )
    )
    .map((option) => ({
      option,
      on: on.has(option.key),
      locked: state.locked.includes(option.key),
    }));
}

/** invariant: ticked when every row shown that is a choice is on. */
export function allBox(state: DefaultToolsState): 'all' | 'some' | 'none' {
  const choices = toolRows(state).filter((row) => !row.locked);
  const on = choices.filter((row) => row.on).length;
  if (on === 0) return 'none';
  return on === choices.length ? 'all' : 'some';
}

/** example: "4 of 12 on", counting the connectors the form lists. */
export function toolsTally(state: DefaultToolsState): string {
  const on = new Set(toolsOn(state));
  const listed = state.options.filter((option) => on.has(option.key)).length;
  return `${listed} of ${state.options.length} on`;
}

export function canSaveTools(state: DefaultToolsState): boolean {
  return state.status !== 'saving' && state.options.length > 0;
}

export function canResetTools(state: DefaultToolsState): boolean {
  return state.saved !== null;
}

function withTicks(state: DefaultToolsState, keys: readonly string[], on: boolean) {
  const next = new Set(toolsOn(state));
  for (const key of keys) {
    if (on) next.add(key);
    else if (!state.locked.includes(key)) next.delete(key);
  }
  return { ...state, selected: [...next].sort(), status: 'idle' as const };
}

export function defaultToolsReducer(
  state: DefaultToolsState,
  action: DefaultToolsAction
): DefaultToolsState {
  switch (action.type) {
    case 'searched':
      return { ...state, query: action.query };
    case 'toggled':
      return withTicks(state, [action.key], action.on);
    case 'allToggled':
      return withTicks(
        state,
        toolRows(state).map((row) => row.option.key),
        action.on
      );
    case 'saveStarted':
      return { ...state, status: 'saving' };
    case 'saveSucceeded':
      return { ...state, saved: action.saved, status: 'saved' };
    case 'resetSucceeded':
      return { ...state, selected: null, saved: null, status: 'saved' };
    case 'saveFailed':
      return { ...state, status: 'failed' };
  }
}
