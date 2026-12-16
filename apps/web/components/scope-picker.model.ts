import { optionWithin, type ScopeGroup, type ScopeOption } from '@/lib/scope-catalog';

/**
 * invariant: 'admin' is an operator setting the org's ceiling; 'user' is a
 * person granting their own account.
 */
export type ScopePickerAudience = 'admin' | 'user';

export interface VisibleScopeGroup {
  group: ScopeGroup;
  options: ScopeOption[];
}

/**
 * security: `available` is the ceiling. An option shows only when every
 * scope it needs is inside it, so a person never sees a capability the org
 * withheld; a group with nothing left disappears with its options. Omitting
 * `available` offers the whole catalog.
 */
export function visibleScopeGroups(
  groups: readonly ScopeGroup[],
  options: readonly ScopeOption[],
  available?: readonly string[]
): VisibleScopeGroup[] {
  const allowed = available === undefined ? null : new Set(available);
  const visible = options.filter((option) => allowed === null || optionWithin(option, allowed));
  return groups
    .map((group) => ({ group, options: visible.filter((option) => option.group === group.id) }))
    .filter((entry) => entry.options.length > 0);
}

/**
 * why: an operator sees the raw OAuth scopes, because that is what the
 * ceiling turns on. A person deciding about their own account sees only the
 * plain-language hint.
 */
export function optionFinePrint(
  option: ScopeOption,
  audience: ScopePickerAudience
): { scopes: string | null; scopesTitle: string; hint: string } {
  const scopesTitle = option.scopes.join(' ');
  if (audience === 'user') {
    return { scopes: null, scopesTitle, hint: option.userHint ?? option.hint };
  }
  return {
    scopes:
      option.scopes.length === 1
        ? option.scopes[0]
        : `${option.scopes.length} scopes: ${option.scopes.join(' ')}`,
    scopesTitle,
    hint: option.hint,
  };
}
