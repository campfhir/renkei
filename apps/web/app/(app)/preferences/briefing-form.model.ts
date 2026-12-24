/**
 * Preferences › Briefing (briefing-form.tsx): whether Home shows a
 * briefing, its two times of day, whether weekends get one, the hours
 * the person's day runs, which of the person's connectors it reads and
 * what it looks for in each. What the form decides — what a time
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
  /** What to look for in a connector, as typed: only the boxes written in, by key. */
  words: Record<string, string>;
  /** Offer to read it to them on Home. */
  readAloud: boolean;
}

export type BriefingFormStatus = 'idle' | 'saving' | 'saved' | 'failed';

export interface BriefingFormState {
  fields: BriefingFields;
  /** The fields as last saved: Save is off while the form says the same. */
  saved: BriefingFields;
  /** What each connector's box says until it is written over: the organization's words, or the built-in ones. */
  standard: Record<string, string>;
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
  | { type: 'wordsTyped'; key: string; words: string }
  /** The standard words put back in a connector's box. */
  | { type: 'wordsReset'; key: string }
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

/**
 * The person's own words, by connector. A box that is blank or says the
 * standard words holds none: it goes on following the organization's,
 * when those change too.
 */
function ownWords(
  words: Record<string, string>,
  standard: Record<string, string>
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(words)
      .map(([key, typed]): [string, string] => [key, typed.trim()])
      .filter(([key, typed]) => typed !== '' && typed !== standard[key]?.trim())
      .sort(([a], [b]) => a.localeCompare(b))
  );
}

/** What a connector's box says: what was typed there, else the standard words. */
export function wordsIn(state: BriefingFormState, key: string): string {
  return state.fields.words[key] ?? state.standard[key] ?? '';
}

/** Whether a connector's box holds words of the person's own. */
export function isRewritten(state: BriefingFormState, key: string): boolean {
  return key in ownWords(state.fields.words, state.standard);
}

export function initBriefingForm(prefs: {
  enabled: boolean;
  morningAt: number;
  afternoonAt: number;
  weekdaysOnly: boolean;
  activeFrom: number;
  activeTo: number;
  excludedConnectors: string[];
  lookFor: Record<string, string>;
  readAloud: boolean;
  /** The person's connectors, with the words each is read for until they write their own. */
  sources: { key: string; standardWords: string }[];
}): BriefingFormState {
  const standard = Object.fromEntries(
    prefs.sources.map((source): [string, string] => [source.key, source.standardWords])
  );
  const fields: BriefingFields = {
    enabled: prefs.enabled,
    morning: timeOf(prefs.morningAt),
    afternoon: timeOf(prefs.afternoonAt),
    weekdaysOnly: prefs.weekdaysOnly,
    dayFrom: timeOf(prefs.activeFrom),
    dayTo: timeOf(prefs.activeTo),
    excluded: [...prefs.excludedConnectors].sort(),
    words: ownWords(prefs.lookFor, standard),
    readAloud: prefs.readAloud,
  };
  return { fields, saved: fields, standard, status: 'idle', problem: null };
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
    case 'wordsTyped':
      return edited(state, { words: { ...state.fields.words, [action.key]: action.words } });
    case 'wordsReset': {
      const { [action.key]: _dropped, ...words } = state.fields.words;
      return edited(state, { words });
    }
    case 'sent':
      return { ...state, status: 'saving', problem: null };
    case 'stored': {
      // A box left blank says the standard words again, which is what was saved.
      const fields = {
        ...state.fields,
        words: ownWords(state.fields.words, state.standard),
      };
      return { ...state, fields, saved: fields, status: 'saved' };
    }
    case 'failed':
      return { ...state, status: 'failed', problem: action.problem };
  }
}

/** All but the words, which are the same when they come to the same (`canSave`). */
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
  const words = (fields: BriefingFields) => JSON.stringify(ownWords(fields.words, state.standard));
  return (
    state.status !== 'saving' &&
    (!same(state.fields, state.saved) || words(state.fields) !== words(state.saved))
  );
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
    lookFor: Record<string, string>;
    readAloud: boolean;
  };
}

/** What Save sends to PATCH /api/preferences, or the words saying why it cannot be sent. */
export function briefingRequest(state: BriefingFormState): BriefingRequest | { error: string } {
  const { fields } = state;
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
      lookFor: ownWords(fields.words, state.standard),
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
