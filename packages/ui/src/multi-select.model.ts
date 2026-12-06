/**
 * What a multi-select box does, with no React and no document: which
 * options a typed word leaves, what a tick changes, and what a key means
 * while the focus is in its text box. `MultiSelect` (multi-select.tsx)
 * applies the answers.
 *
 * Nothing chosen means everything: the box narrows, it does not switch on.
 */

export interface MultiSelectOption {
  id: string;
  label: string;
  /** A few quiet words beside the label: a count, "none". */
  note?: string;
}

/** The options a typed word leaves: those whose label holds it, case aside; all of them for no word. */
export function matchingOptions<Option extends MultiSelectOption>(
  options: readonly Option[],
  typed: string
): Option[] {
  const wanted = typed.trim().toLowerCase();
  if (!wanted) return [...options];
  return options.filter((option) => option.label.toLowerCase().includes(wanted));
}

/** The choice after a tick on `id`: added last, or taken out. */
export function toggledChoice(chosen: readonly string[], id: string): string[] {
  return chosen.includes(id) ? chosen.filter((each) => each !== id) : [...chosen, id];
}

/** The chosen options, in the order they were chosen; an id with no option is left out. */
export function chosenOptions<Option extends MultiSelectOption>(
  options: readonly Option[],
  chosen: readonly string[]
): Option[] {
  return chosen.flatMap((id) => options.find((option) => option.id === id) ?? []);
}

export type MultiSelectKeyAnswer =
  /** Close the list; the focus stays in the box. */
  | { type: 'close' }
  /** Tick or untick this option, and clear what was typed. */
  | { type: 'toggle'; id: string }
  /** Take this chosen option out. */
  | { type: 'remove'; id: string }
  | null;

/**
 * A key in the text box. Escape closes the list. Enter takes the one
 * option the typed word leaves (two or more, and the word is not yet a
 * choice). Backspace in an empty box takes out the option chosen last.
 */
export function multiSelectKey(
  key: string,
  typed: string,
  chosen: readonly string[],
  matching: readonly MultiSelectOption[]
): MultiSelectKeyAnswer {
  if (key === 'Escape') return { type: 'close' };
  if (key === 'Enter') {
    return typed.trim() && matching.length === 1 ? { type: 'toggle', id: matching[0].id } : null;
  }
  if (key === 'Backspace' && typed === '' && chosen.length > 0) {
    return { type: 'remove', id: chosen[chosen.length - 1] };
  }
  return null;
}
