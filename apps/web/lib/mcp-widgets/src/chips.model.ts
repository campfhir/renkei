/**
 * invariant: a typed label or value adds its option, never a half-typed
 * word, never twice; × or Backspace takes one off and it is offered again.
 * The field (ui.ts's chipsField) sends `chosen` in the order chosen.
 */

export interface ChipOption {
  value: string;
  label: string;
}

export interface ChipsState {
  readonly options: readonly ChipOption[];
  /** invariant: oldest first. */
  readonly chosen: readonly string[];
}

export type ChipsAction =
  /** invariant: the search box's text, on a pick from the list, Enter, or a change. */
  | { type: 'typed'; text: string }
  | { type: 'remove'; value: string }
  /** invariant: Backspace in an empty search box; the newest chip comes off. */
  | { type: 'backspace' };

export function initialChips(
  options: readonly ChipOption[],
  values: readonly string[]
): ChipsState {
  return { options, chosen: [...new Set(values)] };
}

/**
 * invariant: only an exact label or value (ignoring case and the spaces
 * around it) names an option; a partial word names none.
 */
export function matchOption(options: readonly ChipOption[], text: string): ChipOption | undefined {
  const typed = text.trim().toLowerCase();
  if (!typed) return undefined;
  return options.find(
    (option) => option.label.toLowerCase() === typed || option.value.toLowerCase() === typed
  );
}

export function chipsReducer(state: ChipsState, action: ChipsAction): ChipsState {
  switch (action.type) {
    case 'typed': {
      const match = matchOption(state.options, action.text);
      if (!match || state.chosen.includes(match.value)) return state;
      return { ...state, chosen: [...state.chosen, match.value] };
    }
    case 'remove':
      if (!state.chosen.includes(action.value)) return state;
      return { ...state, chosen: state.chosen.filter((value) => value !== action.value) };
    case 'backspace':
      if (state.chosen.length === 0) return state;
      return { ...state, chosen: state.chosen.slice(0, -1) };
  }
}

export function chipLabel(state: ChipsState, value: string): string {
  return state.options.find((option) => option.value === value)?.label ?? value;
}

export function offeredOptions(state: ChipsState): ChipOption[] {
  return state.options.filter((option) => !state.chosen.includes(option.value));
}
