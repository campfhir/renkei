import { MICROSOFT_SCOPE_OPTIONS } from '@/lib/microsoft-scopes';
import { MICROSOFT_PRODUCTS, type MicrosoftProduct } from '@/lib/microsoft-products';
import { optionWithin, scopesOfOptions, type ScopeOption } from '@/lib/scope-catalog';
import { pickableWithin, selectionPending } from './microsoft-product-card.model';

export interface MicrosoftContext {
  connected: boolean;
  /** invariant: the org's allowed scopes, the most a person can grant. */
  ceiling: string[];
  /** invariant: null for a grant from before scopes were recorded. */
  priorScopes: string[] | null;
}

export interface MicrosoftCardState {
  selected: ReadonlySet<string>;
  confirming: boolean;
  busy: boolean;
  notice: string | null;
}

export type MicrosoftCardAction =
  | { type: 'toggled'; optionId: string; on: boolean }
  | { type: 'disconnectAsked' }
  | { type: 'disconnectKept' }
  | { type: 'disconnectSent' }
  | { type: 'disconnected' }
  | { type: 'disconnectFailed'; notice: string };

/**
 * invariant: only catalog options inside the ceiling count as choices; the
 * required scopes (openid, profile, email, offline_access, User.Read) ride
 * along server-side and are not offered.
 */
export function pickableOptions(ceiling: readonly string[]): ScopeOption[] {
  return pickableWithin(MICROSOFT_SCOPE_OPTIONS, ceiling);
}

export function shownProducts(shownKeys: readonly string[]): MicrosoftProduct[] {
  const shown = new Set(shownKeys);
  return MICROSOFT_PRODUCTS.filter((product) => shown.has(product.capabilityKey));
}

/**
 * invariant: a reconnect starts from what the grant holds; a first connection
 * (or a grant holding none of the choices) starts with everything the org
 * allows.
 */
export function initMicrosoftCard(
  context: Pick<MicrosoftContext, 'ceiling' | 'priorScopes'>
): MicrosoftCardState {
  const pickable = pickableOptions(context.ceiling);
  const prior = context.priorScopes === null ? null : new Set(context.priorScopes);
  const seed = prior
    ? pickable.filter((option) => optionWithin(option, prior)).map((option) => option.id)
    : [];
  return {
    selected: new Set(seed.length > 0 ? seed : pickable.map((option) => option.id)),
    confirming: false,
    busy: false,
    notice: null,
  };
}

export function microsoftCardReducer(
  state: MicrosoftCardState,
  action: MicrosoftCardAction
): MicrosoftCardState {
  switch (action.type) {
    case 'toggled': {
      const selected = new Set(state.selected);
      if (action.on) selected.add(action.optionId);
      else selected.delete(action.optionId);
      return { ...state, selected };
    }
    case 'disconnectAsked':
      return { ...state, confirming: true };
    case 'disconnectKept':
      return { ...state, confirming: false };
    case 'disconnectSent':
      return { ...state, busy: true, notice: null };
    case 'disconnected':
      return { ...state, busy: false, confirming: false };
    case 'disconnectFailed':
      return { ...state, busy: false, notice: action.notice };
  }
}

/**
 * vendor: a re-consent replaces the grant, so the one consent URL is always the union of every panel's selection.
 */
export function authorizeUrl(state: MicrosoftCardState): string {
  return `/api/microsoft/authorize?scopes=${encodeURIComponent(
    scopesOfOptions(MICROSOFT_SCOPE_OPTIONS, state.selected).join(' ')
  )}`;
}

/**
 * why: across all products, because the button is one button, and a change
 * made in SharePoint has to light up a control four panels below it.
 */
export function changesPending(state: MicrosoftCardState, context: MicrosoftContext): boolean {
  return selectionPending(
    pickableOptions(context.ceiling),
    context.priorScopes,
    state.selected,
    context.connected
  );
}

/** example: "N of M capabilities selected across all products." */
export function selectionSummary(state: MicrosoftCardState, context: MicrosoftContext): string {
  return `${state.selected.size} of ${pickableOptions(context.ceiling).length} capabilities selected across all products.`;
}

export function reauthorize(
  state: MicrosoftCardState,
  context: MicrosoftContext
): { label: string; hint: string; emphasized: boolean } {
  const pending = changesPending(state, context);
  return pending
    ? {
        label: 'Approve changes',
        hint: 'You changed what a product may do. Microsoft still has the previous permissions until you approve.',
        emphasized: true,
      }
    : {
        label: 'Re-authorize',
        hint: 'Re-authorizing sends your current selections as one consent.',
        emphasized: false,
      };
}

export function disconnectRefusal(error: unknown): string {
  return typeof error === 'string' ? error : 'Could not disconnect';
}
