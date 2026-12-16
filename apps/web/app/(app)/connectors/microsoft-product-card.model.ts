import { optionWithin, type ScopeOption } from '@/lib/scope-catalog';

export function pickableWithin(
  options: readonly ScopeOption[],
  ceiling: readonly string[]
): ScopeOption[] {
  const ceilingSet = new Set(ceiling);
  return options.filter((option) => optionWithin(option, ceilingSet));
}

/**
 * invariant: a null `authorized` is a grant from before scopes were recorded:
 * there is nothing to diff against, so nothing is claimed to have changed.
 */
export function selectionPending(
  pickable: readonly ScopeOption[],
  authorized: readonly string[] | null,
  checked: ReadonlySet<string>,
  connected: boolean
): boolean {
  if (!connected || authorized === null) return false;
  const held = new Set(authorized);
  const granted = pickable.filter((option) => optionWithin(option, held));
  const selected = pickable.filter((option) => checked.has(option.id));
  return selected.length !== granted.length || selected.some((option) => !granted.includes(option));
}

export type ProductBadge = { kind: 'on'; text: string } | { kind: 'off'; text: 'Off' };

export interface ProductPanel {
  pickable: ScopeOption[];
  /** invariant: a selection Microsoft's consent has not seen. */
  pending: boolean;
  /** invariant: null unless connected. */
  badge: ProductBadge | null;
  pickerSummary: string;
}

/**
 * why: null when every option is outside the org's ceiling. A capability the
 * org withheld is not this person's business, and an empty panel invites a
 * ticket about a feature they were never going to get.
 */
export function productPanel(input: {
  options: readonly ScopeOption[];
  ceiling: readonly string[];
  authorized: readonly string[] | null;
  checked: ReadonlySet<string>;
  connected: boolean;
}): ProductPanel | null {
  const pickable = pickableWithin(input.options, input.ceiling);
  if (pickable.length === 0) return null;
  const held = new Set(input.authorized ?? []);
  const granted = pickable.filter((option) => optionWithin(option, held)).length;
  const selected = pickable.filter((option) => input.checked.has(option.id)).length;
  return {
    pickable,
    pending: selectionPending(pickable, input.authorized, input.checked, input.connected),
    badge: input.connected
      ? granted > 0
        ? { kind: 'on', text: `${granted} of ${pickable.length} on` }
        : { kind: 'off', text: 'Off' }
      : null,
    pickerSummary: `What Renkei may do here (${selected} of ${pickable.length})`,
  };
}
