/**
 * Preferences › Time zone (time-zone-form.tsx): the zone the person's
 * briefing and chats go by, either the one their browser reports or one
 * they choose. What the form decides — what each choice reads as, when
 * Save is allowed, what it sends, and what a refusal leaves on screen — is
 * here, and tested in time-zone-form.model.test.ts.
 */

import { recordOrNull } from '@renkei/guards';

/** The select's value for following the browser: no zone is named this. */
export const FOLLOW_BROWSER = '';

export interface TimeZoneState {
  /** A zone name, or FOLLOW_BROWSER. */
  choice: string;
  /** The choice as last saved: Save is off while the form says the same. */
  saved: string;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  problem: string | null;
}

export type TimeZoneAction =
  | { type: 'chosen'; choice: string }
  | { type: 'sent' }
  | { type: 'stored' }
  /** Refused by the server, or unreachable: the words to show. */
  | { type: 'failed'; problem: string };

export function initTimeZone(timeZone: string | null): TimeZoneState {
  const choice = timeZone ?? FOLLOW_BROWSER;
  return { choice, saved: choice, status: 'idle', problem: null };
}

export function timeZoneReducer(state: TimeZoneState, action: TimeZoneAction): TimeZoneState {
  switch (action.type) {
    case 'chosen':
      return { ...state, choice: action.choice, status: 'idle', problem: null };
    case 'sent':
      return { ...state, status: 'saving', problem: null };
    case 'stored':
      return { ...state, saved: state.choice, status: 'saved' };
    case 'failed':
      return { ...state, status: 'failed', problem: action.problem };
  }
}

export function canSave(state: TimeZoneState): boolean {
  return state.status !== 'saving' && state.choice !== state.saved;
}

export function saveLabel(state: TimeZoneState): string {
  return state.status === 'saving' ? 'Saving…' : 'Save';
}

/** What Save sends to PATCH /api/preferences: null follows the browser. */
export function timeZoneRequest(state: TimeZoneState): { account: { timeZone: string | null } } {
  return { account: { timeZone: state.choice === FOLLOW_BROWSER ? null : state.choice } };
}

/** A zone as the list shows it: "America/New York". */
export function zoneName(timeZone: string): string {
  return timeZone.replaceAll('_', ' ');
}

/** The first choice's words, with the zone the browser last said when it has said one. */
export function followLabel(seen: string | null): string {
  return seen ? `Follow my browser (${zoneName(seen)})` : 'Follow my browser';
}

/** The zones to choose from: all known, UTC, and the one saved even under an older name. */
export function zoneChoices(known: readonly string[], saved: string | null): string[] {
  return [...new Set([...known, 'UTC', ...(saved ? [saved] : [])])].sort();
}

/** The section's line on the Preferences overview. */
export function timeZoneSummary(timeZone: string | null): string {
  return timeZone ? zoneName(timeZone) : 'Follows your browser';
}

/** The server's refusal words, or a plain "Could not save." */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}
