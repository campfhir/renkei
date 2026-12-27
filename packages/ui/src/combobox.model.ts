/**
 * What a combobox does, with no React and no document: which options a
 * typed search leaves, which row is lit, what a key means. `Combobox`
 * (combobox.tsx) applies the answers.
 *
 * One option is chosen at a time, and the box shows it while the list is
 * closed. Opening the list starts a new search; closing it without a pick
 * leaves the choice as it was.
 */

export interface ComboboxOption {
  /** What is handed back; '' is kept for "none of them". */
  id: string;
  label: string;
  /** A second line that tells two of a name apart, searched as well: an email. */
  note?: string;
}

/** At most this many options are listed at once; typing reaches the rest. */
export const COMBOBOX_ROWS = 50;

export interface ComboboxState {
  open: boolean;
  /** The search, while the list is open. */
  query: string;
  /** The lit row's place in the list, or -1 for none. */
  active: number;
}

export type ComboboxAction =
  /** The list opened, with this row lit: the choice's own, or -1. */
  | { type: 'opened'; active: number }
  /** The box now holds `text`; `shown` is the choice it held while closed. */
  | { type: 'typed'; text: string; shown: string }
  | { type: 'moved'; active: number }
  | { type: 'closed' };

export const closedCombobox: ComboboxState = { open: false, query: '', active: -1 };

export function comboboxReducer(state: ComboboxState, action: ComboboxAction): ComboboxState {
  switch (action.type) {
    case 'opened':
      return state.open ? state : { open: true, query: '', active: action.active };
    case 'typed': {
      // Typed on the end of the choice the closed box shows: a new search,
      // not more of the old name.
      const { shown, text } = action;
      const query =
        !state.open && shown && text.startsWith(shown) ? text.slice(shown.length) : text;
      return { open: true, query, active: query.trim() ? 0 : -1 };
    }
    case 'moved':
      return { ...state, active: action.active };
    case 'closed':
      return closedCombobox;
  }
}

export interface ComboboxRows<Option> {
  rows: Option[];
  /** How many more match than are listed. */
  more: number;
}

/**
 * The options a search leaves: every word typed is somewhere in the label
 * or the note, any case. All of them for an empty search.
 */
export function comboboxRows<Option extends ComboboxOption>(
  options: readonly Option[],
  query: string,
  limit = COMBOBOX_ROWS
): ComboboxRows<Option> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = options.filter((option) => {
    const text = `${option.label} ${option.note ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  return { rows: matching.slice(0, limit), more: Math.max(0, matching.length - limit) };
}

export type ComboboxKeyAnswer =
  | { type: 'open' }
  /** Light this row. */
  | { type: 'move'; active: number }
  /** Choose the lit row. */
  | { type: 'pick' }
  /** Close; `keep` is false for a key that goes on to do its own work (Tab). */
  | { type: 'close'; keep: boolean }
  /** The key is the list's, and changes nothing. */
  | { type: 'nothing' }
  | null;

/**
 * A key in the box. The arrows open the list and walk it, round the ends.
 * Enter chooses the lit row, and with the list open never sends the form
 * around it; Escape closes the list and only the list.
 */
export function comboboxKey(key: string, state: ComboboxState, count: number): ComboboxKeyAnswer {
  if (!state.open) return key === 'ArrowDown' || key === 'ArrowUp' ? { type: 'open' } : null;
  switch (key) {
    case 'ArrowDown':
      return count === 0
        ? { type: 'nothing' }
        : { type: 'move', active: (state.active + 1) % count };
    case 'ArrowUp':
      return count === 0
        ? { type: 'nothing' }
        : { type: 'move', active: state.active <= 0 ? count - 1 : state.active - 1 };
    case 'Enter':
      return state.active >= 0 && state.active < count ? { type: 'pick' } : { type: 'nothing' };
    case 'Escape':
      return { type: 'close', keep: true };
    case 'Tab':
      return { type: 'close', keep: false };
    default:
      return null;
  }
}
