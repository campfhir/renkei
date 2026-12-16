/**
 * why: Microsoft's card does not use it: one selection across several product
 * panels (microsoft-connect-body.model.ts).
 */

import { optionWithin, scopesOfOptions, type ScopeOption } from '@/lib/scope-catalog';
import { consentAddressFits, type ConsentBudget } from '@/lib/atlassian-scopes';
import { pickableWithin } from './microsoft-product-card.model';

export interface ScopeSelectionContext {
  options: readonly ScopeOption[];
  /** invariant: the org's allowed scopes, the most a person can grant. */
  ceiling: readonly string[];
  /** invariant: null when there is no previous grant. */
  priorScopes: readonly string[] | null;
}

export interface ScopeSelectionState {
  selected: ReadonlySet<string>;
}

export type ScopeSelectionAction = { type: 'toggled'; optionId: string; on: boolean };

export function pickableOptions(context: ScopeSelectionContext): ScopeOption[] {
  return pickableWithin(context.options, context.ceiling);
}

/**
 * invariant: a reconnect starts from what the previous grant held; a first
 * connection (or a grant holding none of the choices) starts with
 * everything the org allows ticked.
 */
export function initScopeSelection(context: ScopeSelectionContext): ScopeSelectionState {
  const pickable = pickableOptions(context);
  const prior = context.priorScopes === null ? null : new Set(context.priorScopes);
  const seed = prior
    ? pickable.filter((option) => optionWithin(option, prior)).map((option) => option.id)
    : [];
  return { selected: new Set(seed.length > 0 ? seed : pickable.map((option) => option.id)) };
}

export function scopeSelectionReducer(
  state: ScopeSelectionState,
  action: ScopeSelectionAction
): ScopeSelectionState {
  switch (action.type) {
    case 'toggled': {
      const selected = new Set(state.selected);
      if (action.on) selected.add(action.optionId);
      else selected.delete(action.optionId);
      return { selected };
    }
  }
}

/** invariant: space-separated, each scope once. */
export function selectedScopeString(
  state: ScopeSelectionState,
  context: ScopeSelectionContext
): string {
  return scopesOfOptions(context.options, state.selected).join(' ');
}

/**
 * security: the href follows the boxes before any round trip; the authorize
 * route itself refuses anything outside the ceiling.
 */
export function authorizeHref(
  authorizePath: string,
  state: ScopeSelectionState,
  context: ScopeSelectionContext
): string {
  return `${authorizePath}?scopes=${encodeURIComponent(selectedScopeString(state, context))}`;
}

/**
 * why: null when Connect can be pressed. With nothing ticked the link would
 * send an empty selection, which the authorize routes read as "nothing
 * narrowed" and answer by asking for the organization's whole ceiling,
 * everything the person had just unticked.
 */
export function connectBlockedReason(state: ScopeSelectionState): string | null {
  return state.selected.size === 0
    ? 'Tick at least one thing Renkei may do before connecting.'
    : null;
}

/** example: "What Renkei may do (N of M capabilities)". */
export function selectionSummary(
  state: ScopeSelectionState,
  context: ScopeSelectionContext
): string {
  return `What Renkei may do (${state.selected.size} of ${pickableOptions(context).length} capabilities)`;
}

/**
 * vendor: Atlassian's granular scopes come dozens to a capability, so a
 * selection can build a consent URL past the vendor's limit.
 */
export function overUrlBudget(
  budget: ConsentBudget | undefined,
  state: ScopeSelectionState,
  context: ScopeSelectionContext
): boolean {
  if (!budget) return false;
  return !consentAddressFits(budget, selectedScopeString(state, context));
}
