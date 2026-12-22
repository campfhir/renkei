/**
 * Preferences › Briefing (briefing-form.tsx): whether Home shows a
 * briefing, its two times of day, whether weekends get one, the hours
 * the person's day runs, and which of the person's connectors it reads. What the form decides — what a time
 * field means, when Save is allowed, what it sends, and what a refusal
 * leaves on screen — is here, and tested in briefing-form.model.test.ts.
 * The server reads the same patch again on save (@renkei/user-prefs).
 */

import { recordOrNull } from '@renkei/guards';

/** The fields the form edits, as the page shows them: times as `HH:MM`. */
export interface BriefingFields {
  enabled: boolean;
  morning: string;
  afternoon: string;
  weekdaysOnly: boolean;
  /** The working day, start and end: the hours "Your day" is drawn over on Home. */
  dayFrom: string;
  dayTo: string;
  /** Connectors the briefing leaves out, by key. */
  excluded: string[];
  /** Offer to read it to them on Home. */
  readAloud: boolean;
}

export type BriefingFormStatus = 'idle' | 'saving' | 'saved' | 'failed';

export interface BriefingFormState {
  fields: BriefingFields;
  /** The fields as last saved: Save is off while the form says the same. */
  saved: BriefingFields;
  status: BriefingFormStatus;
  problem: string | null;
}

export type BriefingFormAction =
  | { type: 'enabledSet'; on: boolean }
  | { type: 'timeTyped'; which: 'morning' | 'afternoon' | 'dayFrom' | 'dayTo'; value: string }
  | { type: 'weekdaysOnlySet'; on: boolean }
  | { type: 'readAloudSet'; on: boolean }
  /** A connector's box ticked (read it) or cleared (leave it out). */
  | { type: 'connectorSet'; key: string; included: boolean }
  | { type: 'sent' }
  | { type: 'stored' }
  /** Refused before sending, by the server, or unreachable: the words to show. */
  | { type: 'failed'; problem: string };

/** Minutes after midnight as a time field holds them: 450 is "07:30". */
export function timeOf(minutes: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** A time field's value as minutes after midnight, or null when it is not a time. */
export function minutesOf(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function initBriefingForm(prefs: {
  enabled: boolean;
  morningAt: number;
  afternoonAt: number;
  weekdaysOnly: boolean;
  activeFrom: number;
  activeTo: number;
  excludedConnectors: string[];
  readAloud: boolean;
}): BriefingFormState {
  const fields: BriefingFields = {
    enabled: prefs.enabled,
    morning: timeOf(prefs.morningAt),
    afternoon: timeOf(prefs.afternoonAt),
    weekdaysOnly: prefs.weekdaysOnly,
    dayFrom: timeOf(prefs.activeFrom),
    dayTo: timeOf(prefs.activeTo),
    excluded: [...prefs.excludedConnectors].sort(),
    readAloud: prefs.readAloud,
  };
  return { fields, saved: fields, status: 'idle', problem: null };
}

function edited(state: BriefingFormState, fields: Partial<BriefingFields>): BriefingFormState {
  return { ...state, fields: { ...state.fields, ...fields }, status: 'idle', problem: null };
}

export function briefingFormReducer(
  state: BriefingFormState,
  action: BriefingFormAction
): BriefingFormState {
  switch (action.type) {
    case 'enabledSet':
      return edited(state, { enabled: action.on });
    case 'timeTyped':
      return edited(state, { [action.which]: action.value });
    case 'weekdaysOnlySet':
      return edited(state, { weekdaysOnly: action.on });
    case 'readAloudSet':
      return edited(state, { readAloud: action.on });
    case 'connectorSet': {
      const others = state.fields.excluded.filter((key) => key !== action.key);
      return edited(state, {
        excluded: action.included ? others : [...others, action.key].sort(),
      });
    }
    case 'sent':
      return { ...state, status: 'saving', problem: null };
    case 'stored':
      return { ...state, saved: state.fields, status: 'saved' };
    case 'failed':
      return { ...state, status: 'failed', problem: action.problem };
  }
}

function same(a: BriefingFields, b: BriefingFields): boolean {
  return (
    a.enabled === b.enabled &&
    a.morning === b.morning &&
    a.afternoon === b.afternoon &&
    a.weekdaysOnly === b.weekdaysOnly &&
    a.readAloud === b.readAloud &&
    a.dayFrom === b.dayFrom &&
    a.dayTo === b.dayTo &&
    a.excluded.join('\n') === b.excluded.join('\n')
  );
}

export function canSave(state: BriefingFormState): boolean {
  return state.status !== 'saving' && !same(state.fields, state.saved);
}

export function saveLabel(state: BriefingFormState): string {
  return state.status === 'saving' ? 'Saving…' : 'Save';
}

/** The times, days and connectors are settled only while the briefing is on. */
export function detailsEnabled(state: BriefingFormState): boolean {
  return state.fields.enabled;
}

export interface BriefingRequest {
  briefing: {
    enabled: boolean;
    morningAt: number;
    afternoonAt: number;
    weekdaysOnly: boolean;
    activeFrom: number;
    activeTo: number;
    excludedConnectors: string[];
    readAloud: boolean;
  };
}

/** What Save sends to PATCH /api/preferences, or the words saying why it cannot be sent. */
export function briefingRequest(fields: BriefingFields): BriefingRequest | { error: string } {
  const morningAt = minutesOf(fields.morning);
  const afternoonAt = minutesOf(fields.afternoon);
  if (morningAt === null || afternoonAt === null) {
    return { error: 'Enter both times as hours and minutes, like 07:30.' };
  }
  const activeFrom = minutesOf(fields.dayFrom);
  const activeTo = minutesOf(fields.dayTo);
  if (activeFrom === null || activeTo === null) {
    return { error: 'Enter when your day starts and ends, like 08:00 and 20:00.' };
  }
  if (activeTo <= activeFrom) return { error: 'Your day must end after it starts.' };
  return {
    briefing: {
      enabled: fields.enabled,
      morningAt,
      afternoonAt,
      weekdaysOnly: fields.weekdaysOnly,
      activeFrom,
      activeTo,
      excludedConnectors: fields.excluded,
      readAloud: fields.readAloud,
    },
  };
}

/** The server's refusal words, or a plain "Could not save." */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}

/** The section's line on the Preferences overview. */
export function briefingSummary(prefs: {
  enabled: boolean;
  morningAt: number;
  afternoonAt: number;
  weekdaysOnly: boolean;
}): string {
  if (!prefs.enabled) return 'Off: Home shows the chat box alone';
  const times = [...new Set([prefs.morningAt, prefs.afternoonAt])].sort((a, b) => a - b);
  return `${prefs.weekdaysOnly ? 'Weekdays' : 'Every day'} at ${times.map(timeOf).join(' and ')}`;
}
