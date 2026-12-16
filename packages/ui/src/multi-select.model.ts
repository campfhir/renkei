/**
 * invariant: nothing chosen means everything: the box narrows, it does not
 * switch on.
 */

export interface MultiSelectOption {
  id: string;
  label: string;
  /** example: a few quiet words beside the label: a count, "none". */
  note?: string;
}

export function matchingOptions<Option extends MultiSelectOption>(
  options: readonly Option[],
  typed: string
): Option[] {
  const wanted = typed.trim().toLowerCase();
  if (!wanted) return [...options];
  return options.filter((option) => option.label.toLowerCase().includes(wanted));
}

export function toggledChoice(chosen: readonly string[], id: string): string[] {
  return chosen.includes(id) ? chosen.filter((each) => each !== id) : [...chosen, id];
}

/** invariant: in the order they were chosen; an id with no option is left out. */
export function chosenOptions<Option extends MultiSelectOption>(
  options: readonly Option[],
  chosen: readonly string[]
): Option[] {
  return chosen.flatMap((id) => options.find((option) => option.id === id) ?? []);
}

export type MultiSelectKeyAnswer =
  /** invariant: the focus stays in the box. */
  | { type: 'close' }
  | { type: 'toggle'; id: string }
  | { type: 'remove'; id: string }
  | null;

/**
 * invariant: Enter takes an option only when the typed word leaves exactly one;
 * with two or more, the word is not yet a choice. Backspace takes out the
 * option chosen last only in an empty box.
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
