/**
 * why: an option is a capability bundle, not necessarily one scope. Granular
 * Atlassian scopes come dozens to a capability (reading an issue alone takes
 * nine), and 84 checkboxes is not a UI.
 *
 * invariant: an option's `scopes` travel together, and everything downstream
 * (ceilings, grants, enforcement) still speaks individual scope strings.
 */

export interface ScopeGroup {
  id: string;
  label: string;
}

export interface ScopeOption {
  /** invariant: stable checkbox identity, never sent to the provider. */
  id: string;
  /** invariant: the OAuth scopes this capability needs, requested together. */
  scopes: string[];
  label: string;
  /**
   * invariant: in the operator's terms. Tool names are welcome here, since
   * the reader is choosing an org-wide ceiling and needs to know exactly what
   * it covers.
   */
  hint: string;
  /**
   * why: separate from `hint` because the audiences want opposite things: an
   * operator setting a ceiling needs `outlook_list_messages`, and someone
   * deciding whether to hand over their mailbox needs "Read your email,
   * including message contents". A list of tool identifiers shown to an end
   * user is not consent, only a shape that looks like it.
   *
   * invariant: falls back to `hint` where that already reads as plain
   * language.
   */
  userHint?: string;
  group: string;
  /**
   * invariant: off by default means the scope must exist on the provider app
   * before use.
   */
  defaultChecked: boolean;
}

export function scopesOfOptions(
  options: readonly ScopeOption[],
  checkedIds: ReadonlySet<string>
): string[] {
  const union = new Set<string>();
  for (const option of options) {
    if (checkedIds.has(option.id)) option.scopes.forEach((scope) => union.add(scope));
  }
  return [...union];
}

export function optionWithin(option: ScopeOption, allowed: ReadonlySet<string>): boolean {
  return option.scopes.every((scope) => allowed.has(scope));
}
