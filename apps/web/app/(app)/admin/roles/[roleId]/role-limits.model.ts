/**
 * A role's token limits, on its page: the most its holders may spend in
 * a week and in a month. A person's limit is the highest any of their
 * roles sets, and the organization's where none does
 * (@renkei/settings' token-limits.ts); an empty field sets none.
 */

import { limitPairProblem } from '../../token-limits/token-limits.model';
import { parseTokens, tokensFieldText } from '@/lib/token-limits/format';

export interface RoleLimits {
  weekly: number | null;
  monthly: number | null;
}

export interface State {
  roleId: string;
  /** As stored. */
  saved: RoleLimits;
  /** As typed. */
  weekly: string;
  monthly: string;
  sending: boolean;
  error: string | null;
}

export type Action =
  | { type: 'weeklyTyped'; text: string }
  | { type: 'monthlyTyped'; text: string }
  | { type: 'sent' }
  | { type: 'saved'; limits: RoleLimits }
  | { type: 'failed'; error: string };

const text = (tokens: number | null) => tokensFieldText(tokens ?? 0);

export function init({ roleId, limits }: { roleId: string; limits: RoleLimits }): State {
  return {
    roleId,
    saved: limits,
    weekly: text(limits.weekly),
    monthly: text(limits.monthly),
    sending: false,
    error: null,
  };
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'weeklyTyped':
      return { ...state, weekly: action.text, error: null };
    case 'monthlyTyped':
      return { ...state, monthly: action.text, error: null };
    case 'sent':
      return { ...state, sending: true, error: null };
    case 'saved':
      return {
        ...state,
        saved: action.limits,
        weekly: text(action.limits.weekly),
        monthly: text(action.limits.monthly),
        sending: false,
      };
    case 'failed':
      return { ...state, sending: false, error: action.error };
  }
}

/** What is typed, as limits; null while a field is not an amount. */
export function typed(state: State): RoleLimits | null {
  const weekly = parseTokens(state.weekly);
  const monthly = parseTokens(state.monthly);
  if (weekly === null || monthly === null) return null;
  return { weekly: weekly > 0 ? weekly : null, monthly: monthly > 0 ? monthly : null };
}

/** A monthly limit below the weekly one, said in words; else null. */
export function problem(state: State): string | null {
  return limitPairProblem(state.weekly, state.monthly);
}

/** Save is for amounts that read, add up and differ from what is stored. */
export function canSave(state: State): boolean {
  const limits = typed(state);
  if (state.sending || !limits || problem(state)) return false;
  return limits.weekly !== state.saved.weekly || limits.monthly !== state.saved.monthly;
}

export function saveRequest(state: State): { url: string; body: RoleLimits } | null {
  const limits = typed(state);
  return limits && canSave(state)
    ? { url: `/api/admin/roles/${state.roleId}/token-limits`, body: limits }
    : null;
}
