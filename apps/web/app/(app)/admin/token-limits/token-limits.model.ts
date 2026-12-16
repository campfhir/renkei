/** invariant: the server clamps and refuses on its own (app/api/admin/token-limits). */

import { parseTokens, tokensFieldText } from '@/lib/token-limits/format';

export interface ModelLimit {
  weekly: number;
  monthly: number;
}

export interface Policy {
  weekly: number;
  monthly: number;
  /** invariant: 0 Sunday … 6 Saturday. */
  weekResetDay: number;
  /** invariant: minutes after midnight, on a clock in `timeZone`. */
  weekResetMinute: number;
  /** invariant: the IANA zone the resets are told in. */
  timeZone: string;
  models: Record<string, ModelLimit>;
}

export interface Boost {
  id: string;
  period: 'week' | 'month';
  tokens: number;
  expiresAt: string;
  note: string | null;
}

export interface Person {
  subject: string;
  name: string;
  email: string;
  exempt: boolean;
  weekUsed: number;
  monthUsed: number;
  boosts: Boost[];
}

export interface Model {
  id: string;
  label: string;
  enabled: boolean;
}

export interface TokenLimitsView {
  policy: Policy;
  weekResetsAt: string;
  monthResetsAt: string;
  models: Model[];
  people: Person[];
}

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

/** invariant: amounts are text until Save reads them. */
export interface Draft {
  weekly: string;
  monthly: string;
  weekResetDay: number;
  /** invariant: "HH:MM", on a clock in `timeZone`. */
  weekResetTime: string;
  timeZone: string;
  models: Record<string, { weekly: string; monthly: string }>;
}

export interface BoostDraft {
  subject: string;
  period: 'week' | 'month';
  tokens: string;
  note: string;
}

export type SavePhase = 'idle' | 'saving' | 'saved' | 'error';

export interface TokenLimitsState {
  view: TokenLimitsView;
  draft: Draft;
  phase: SavePhase;
  error: string | null;
  filter: string;
  boost: BoostDraft | null;
  /** invariant: the person or boost a request is in flight for. */
  busy: string | null;
  personError: string | null;
}

export type TokenLimitsAction =
  | { type: 'limitsChanged'; patch: Partial<Omit<Draft, 'models'>> }
  | { type: 'modelChanged'; modelId: string; patch: Partial<{ weekly: string; monthly: string }> }
  | { type: 'saveSent' }
  | { type: 'saved'; view: TokenLimitsView }
  | { type: 'saveFailed'; error: string | null }
  | { type: 'filterChanged'; filter: string }
  | { type: 'boostOpened'; subject: string }
  | { type: 'boostChanged'; patch: Partial<Omit<BoostDraft, 'subject'>> }
  | { type: 'boostClosed' }
  | { type: 'personSent'; key: string }
  | { type: 'personStored'; view: TokenLimitsView }
  | { type: 'personFailed'; error: string | null };

/**
 * why: the stored zone comes first when the browser's own list lacks it, so
 * it is never silently replaced; then UTC, then the browser's list.
 */
export function timeZoneOptions(stored: string, supported: readonly string[]): string[] {
  return [...new Set([...(supported.includes(stored) ? [] : [stored]), 'UTC', ...supported])];
}

export function minuteToTime(minute: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

/**
 * example: "17:30" → 1050.
 *
 * invariant: null when it is not a time of day.
 */
export function timeToMinute(time: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

function draftOf(view: TokenLimitsView): Draft {
  const models: Draft['models'] = {};
  for (const model of view.models) {
    const limit = view.policy.models[model.id];
    models[model.id] = {
      weekly: tokensFieldText(limit?.weekly ?? 0),
      monthly: tokensFieldText(limit?.monthly ?? 0),
    };
  }
  return {
    weekly: tokensFieldText(view.policy.weekly),
    monthly: tokensFieldText(view.policy.monthly),
    weekResetDay: view.policy.weekResetDay,
    weekResetTime: minuteToTime(view.policy.weekResetMinute),
    timeZone: view.policy.timeZone,
    models,
  };
}

export function initTokenLimits(view: TokenLimitsView): TokenLimitsState {
  return {
    view,
    draft: draftOf(view),
    phase: 'idle',
    error: null,
    filter: '',
    boost: null,
    busy: null,
    personError: null,
  };
}

export function tokenLimitsReducer(
  state: TokenLimitsState,
  action: TokenLimitsAction
): TokenLimitsState {
  switch (action.type) {
    case 'limitsChanged':
      // invariant: an edit after a save takes the "Saved." away; a shown
      // error stays until the next save is sent.
      return { ...state, draft: { ...state.draft, ...action.patch }, phase: 'idle' };
    case 'modelChanged': {
      const current = state.draft.models[action.modelId] ?? { weekly: '', monthly: '' };
      return {
        ...state,
        draft: {
          ...state.draft,
          models: { ...state.draft.models, [action.modelId]: { ...current, ...action.patch } },
        },
        phase: 'idle',
      };
    }
    case 'saveSent':
      return { ...state, phase: 'saving', error: null };
    case 'saved':
      // why: the server clamps; the fields take what it stored.
      return {
        ...state,
        view: action.view,
        draft: draftOf(action.view),
        phase: 'saved',
        error: null,
      };
    case 'saveFailed':
      return { ...state, phase: 'error', error: action.error ?? 'Save failed' };
    case 'filterChanged':
      return { ...state, filter: action.filter };
    case 'boostOpened':
      return {
        ...state,
        boost: { subject: action.subject, period: 'week', tokens: '', note: '' },
        personError: null,
      };
    case 'boostChanged':
      return state.boost ? { ...state, boost: { ...state.boost, ...action.patch } } : state;
    case 'boostClosed':
      return { ...state, boost: null };
    case 'personSent':
      return { ...state, busy: action.key, personError: null };
    case 'personStored':
      // invariant: people change under an unsaved limits edit: the typing is
      // kept, and only the stored side moves. A granted boost closes its
      // form.
      return { ...state, view: action.view, busy: null, boost: null, personError: null };
    case 'personFailed':
      // invariant: the form stays open with what was typed, beside the
      // reason.
      return { ...state, busy: null, personError: action.error ?? 'That did not go through' };
  }
}

/**
 * why: a month holds at least a week, so a monthly limit below the weekly one
 * is a slip. An empty field means no limit and is never a conflict. Amounts
 * that do not read are the field's own marking (`isAmount`), not this.
 */
export function limitPairProblem(weeklyText: string, monthlyText: string): string | null {
  const weekly = parseTokens(weeklyText);
  const monthly = parseTokens(monthlyText);
  if (weekly === null || monthly === null || weekly === 0 || monthly === 0) return null;
  return monthly < weekly ? 'The monthly limit must be at least the weekly limit.' : null;
}

export function orgLimitProblem(state: TokenLimitsState): string | null {
  return limitPairProblem(state.draft.weekly, state.draft.monthly);
}

export function modelLimitProblem(state: TokenLimitsState, modelId: string): string | null {
  const typed = state.draft.models[modelId];
  return typed ? limitPairProblem(typed.weekly, typed.monthly) : null;
}

/** invariant: null while any field is not an amount or a time, or a pair conflicts. */
export function draftPolicy(state: TokenLimitsState): Policy | null {
  if (orgLimitProblem(state)) return null;
  const weekly = parseTokens(state.draft.weekly);
  const monthly = parseTokens(state.draft.monthly);
  const weekResetMinute = timeToMinute(state.draft.weekResetTime);
  if (weekly === null || monthly === null || weekResetMinute === null) return null;
  const models: Record<string, ModelLimit> = {};
  for (const [modelId, typed] of Object.entries(state.draft.models)) {
    if (modelLimitProblem(state, modelId)) return null;
    const modelWeekly = parseTokens(typed.weekly);
    const modelMonthly = parseTokens(typed.monthly);
    if (modelWeekly === null || modelMonthly === null) return null;
    if (modelWeekly > 0 || modelMonthly > 0) {
      models[modelId] = { weekly: modelWeekly, monthly: modelMonthly };
    }
  }
  return {
    weekly,
    monthly,
    weekResetDay: state.draft.weekResetDay,
    weekResetMinute,
    timeZone: state.draft.timeZone,
    models,
  };
}

export function isAmount(text: string): boolean {
  return parseTokens(text) !== null;
}

export interface SaveRequest {
  weekly?: number;
  monthly?: number;
  weekResetDay?: number;
  weekResetMinute?: number;
  timeZone?: string;
  /** invariant: only the models whose limit changed; null takes a model's limit away. */
  models?: Record<string, ModelLimit | null>;
}

/**
 * why: Save sends only what this form changed. The limits are the whole
 * organization's, and sending every field would write another operator's
 * concurrent save back to what this page last loaded.
 */
export function saveRequest(state: TokenLimitsState): SaveRequest | null {
  const next = draftPolicy(state);
  if (!next) return null;
  const stored = state.view.policy;
  const request: SaveRequest = {};
  if (next.weekly !== stored.weekly) request.weekly = next.weekly;
  if (next.monthly !== stored.monthly) request.monthly = next.monthly;
  if (next.weekResetDay !== stored.weekResetDay) request.weekResetDay = next.weekResetDay;
  if (next.weekResetMinute !== stored.weekResetMinute) {
    request.weekResetMinute = next.weekResetMinute;
  }
  if (next.timeZone !== stored.timeZone) request.timeZone = next.timeZone;
  const models: Record<string, ModelLimit | null> = {};
  for (const modelId of new Set([...Object.keys(stored.models), ...Object.keys(next.models)])) {
    const before = stored.models[modelId];
    const after = next.models[modelId];
    // why: a stored limit for a model the roster no longer lists is not this
    // form's to touch.
    if (!after && !(modelId in state.draft.models)) continue;
    if (before?.weekly === after?.weekly && before?.monthly === after?.monthly) continue;
    models[modelId] = after ?? null;
  }
  if (Object.keys(models).length > 0) request.models = models;
  return request;
}

export function isDirty(state: TokenLimitsState): boolean {
  const request = saveRequest(state);
  return request === null || Object.keys(request).length > 0;
}

export function canSave(state: TokenLimitsState): boolean {
  const request = saveRequest(state);
  return state.phase !== 'saving' && request !== null && Object.keys(request).length > 0;
}

export function limitsAnything(policy: Policy): boolean {
  return policy.weekly > 0 || policy.monthly > 0 || Object.keys(policy.models).length > 0;
}

export function visiblePeople(state: TokenLimitsState): Person[] {
  const needle = state.filter.trim().toLowerCase();
  if (!needle) return state.view.people;
  return state.view.people.filter((person) =>
    [person.name, person.email, person.subject].some((text) => text.toLowerCase().includes(needle))
  );
}

export function boostTotal(person: Person, period: 'week' | 'month'): number {
  return person.boosts
    .filter((boost) => boost.period === period)
    .reduce((sum, boost) => sum + boost.tokens, 0);
}

/** invariant: null while the amount is not above zero. */
export function boostRequest(
  state: TokenLimitsState
): { subject: string; period: 'week' | 'month'; tokens: number; note?: string } | null {
  if (!state.boost) return null;
  const tokens = parseTokens(state.boost.tokens);
  if (tokens === null || tokens < 1) return null;
  const note = state.boost.note.trim();
  return {
    subject: state.boost.subject,
    period: state.boost.period,
    tokens,
    ...(note ? { note } : {}),
  };
}

export function canGrant(state: TokenLimitsState): boolean {
  return state.busy === null && boostRequest(state) !== null;
}

/**
 * why: a boost adds to the organization's limit for its period, so with no
 * such limit there is nothing to add to.
 */
export function boostHasEffect(policy: Policy, period: 'week' | 'month'): boolean {
  return (period === 'week' ? policy.weekly : policy.monthly) > 0;
}
