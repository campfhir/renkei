/**
 * invariant: nothing here names a connector or a tool. Home says what
 * needs the person, not where it was found.
 */

import { recordOrNull } from '@renkei/guards';

export interface HomeItem {
  title: string;
  detail: string | null;
  url: string | null;
}

/** invariant: the shape GET /api/briefing sends, which is @renkei/briefing's BriefingDocument. */
export interface HomeDocument {
  lead: { title: string; why: string; url: string | null } | null;
  waitingOnYou: HomeItem[];
  waitingOnOthers: HomeItem[];
  day: {
    start: string;
    title: string;
    minutes: number | null;
    allDay: boolean;
    canceled?: boolean;
  }[];
  figures: { label: string; total: number; part: number | null; partLabel: string | null }[];
  goodToKnow: HomeItem[];
  prompts: string[];
}

/** invariant: the shape of GET /api/briefing's answer, lib/briefing/read.ts's BriefingView. */
export interface HomeBriefing {
  enabled: boolean;
  document: HomeDocument | null;
  generatedAt: string | null;
  nextAt: string | null;
  timeZone: string | null;
  /** invariant: the person's working day, as minutes after midnight. */
  activeHours: { from: number; to: number };
  /** invariant: when a fresh one may next be asked for by hand; null when it may be asked for now. */
  refreshAt: string | null;
  updating: boolean;
  problem: 'needs-sign-in' | 'failed' | null;
}

export interface HomeState {
  /** invariant: null until the briefing has been read. */
  briefing: HomeBriefing | null;
  /** invariant: true when the read failed. Home is then the chat box, and says nothing of it. */
  unread: boolean;

  draft: string;
  /** invariant: true while the person is in the chat box: they pressed into it and have not left it. */
  composing: boolean;
  /** invariant: true while a message is on its way into a new chat. */
  leaving: boolean;

  problem: string | null;
  /** invariant: true while the person has asked for a fresh briefing and it has not shown as being written yet. */
  asked: boolean;
}

export type HomeAction =
  | { type: 'read'; briefing: HomeBriefing }
  | { type: 'readFailed' }
  | { type: 'typed'; text: string }
  /** invariant: a pressed suggestion goes into the box, not off to the chat. */
  | { type: 'suggested'; text: string }
  | { type: 'boxEntered' }
  | { type: 'boxLeft' }
  | { type: 'sendStarted' }
  | { type: 'sendFailed'; problem: string }
  | { type: 'refreshAsked' }
  | { type: 'refreshFailed'; problem: string };

export const initHome: HomeState = {
  briefing: null,
  unread: false,
  draft: '',
  composing: false,
  leaving: false,
  problem: null,
  asked: false,
};

export function homeReducer(state: HomeState, action: HomeAction): HomeState {
  switch (action.type) {
    case 'read':
      return {
        ...state,
        briefing: action.briefing,
        unread: false,
        // why: once the server says one is being written, or a newer one is in, the ask is answered.
        asked:
          state.asked &&
          !action.briefing.updating &&
          action.briefing.generatedAt === (state.briefing?.generatedAt ?? null) &&
          action.briefing.problem === (state.briefing?.problem ?? null),
      };
    case 'readFailed':
      // why: a failed read must not take away a briefing already on screen.
      return state.briefing ? state : { ...state, unread: true };
    case 'typed':
      return { ...state, draft: action.text, problem: null };
    case 'suggested':
      return { ...state, draft: action.text, problem: null };
    case 'boxEntered':
      return { ...state, composing: true };
    case 'boxLeft':
      return { ...state, composing: false };
    case 'sendStarted':
      return { ...state, leaving: true, problem: null };
    case 'sendFailed':
      // invariant: the briefing comes back and the words are still in the box.
      return { ...state, leaving: false, problem: action.problem };
    case 'refreshAsked':
      return { ...state, asked: true, problem: null };
    case 'refreshFailed':
      return { ...state, asked: false, problem: action.problem };
  }
}

function isQuiet(written: HomeDocument): boolean {
  return (
    written.lead === null &&
    written.waitingOnYou.length === 0 &&
    written.waitingOnOthers.length === 0 &&
    written.day.length === 0 &&
    written.figures.length === 0 &&
    written.goodToKnow.length === 0
  );
}

/**
 * invariant: what each face means:
 *  - 'loading': the briefing has not been read yet;
 *  - 'chat': the chat box alone (briefing turned off, or it could not be read);
 *  - 'first': on, and none written yet;
 *  - 'quiet': the latest one has nothing in it;
 *  - 'briefing': the latest one.
 */
export type HomeFace = 'loading' | 'chat' | 'first' | 'quiet' | 'briefing';

export function homeFace(state: HomeState): HomeFace {
  if (state.unread) return 'chat';
  if (!state.briefing) return 'loading';
  if (!state.briefing.enabled) return 'chat';
  if (!state.briefing.document) return 'first';
  return isQuiet(state.briefing.document) ? 'quiet' : 'briefing';
}

/**
 * why: under a briefing the box is docked and the page scrolls behind it.
 * With no briefing there is nothing to scroll, so the box is the page and
 * sits in the middle of it.
 */
export function composerPlace(state: HomeState): 'centre' | 'bottom' {
  const face = homeFace(state);
  return face === 'briefing' || face === 'loading' ? 'bottom' : 'centre';
}

/**
 * why: on a phone the suggestions would take a third of the screen from
 * the briefing for something only of use to a person about to write, so
 * they wait until the person is in the box.
 *
 * invariant: 'composing' means shown on a wide window and hidden on a
 * phone; 'always' means shown on both.
 */
export function suggestionsShown(state: HomeState): 'always' | 'composing' | 'never' {
  const prompts = state.briefing?.document?.prompts ?? [];
  if (homeFace(state) !== 'briefing' || prompts.length === 0 || state.draft) return 'never';
  return state.composing ? 'always' : 'composing';
}

export const WAITING_SHOWN = 3;

export function waitingOnHome(titles: readonly string[]): { shown: string[]; more: number } | null {
  if (titles.length === 0) return null;
  return {
    shown: titles.slice(0, WAITING_SHOWN),
    more: Math.max(0, titles.length - WAITING_SHOWN),
  };
}

export function centredLine(state: HomeState): string | null {
  const face = homeFace(state);
  if (face === 'first') {
    return isUpdating(state)
      ? 'Your first briefing is being written.'
      : 'Your first briefing is on its way.';
  }
  if (face === 'quiet') return 'Nothing needs you right now.';
  return null;
}

export function isUpdating(state: HomeState): boolean {
  return state.asked || state.briefing?.updating === true;
}

export function shouldPoll(state: HomeState): boolean {
  return isUpdating(state) && !state.leaving;
}

export function canSend(state: HomeState): boolean {
  return state.draft.trim().length > 0 && !state.leaving;
}

/**
 * why: the server refuses a fresh one within the hour of the last one
 * written and says when the hour is up (`refreshAt`), so Home does not
 * offer it either.
 */
function tooSoon(state: HomeState, now: Date): boolean {
  const at = state.briefing?.refreshAt ?? null;
  return at !== null && new Date(at).getTime() > now.getTime();
}

export function canRefresh(state: HomeState, now: Date): boolean {
  return (
    state.briefing?.enabled === true && !isUpdating(state) && !state.leaving && !tooSoon(state, now)
  );
}

/**
 * why: the update button stays, turning, while the briefing asked for is
 * written. Within the hour of the last one there is nothing to press, so
 * it is not there.
 */
export function refreshOffered(state: HomeState, now: Date): boolean {
  return state.briefing?.enabled === true && (isUpdating(state) || !tooSoon(state, now));
}

export function sendRequest(
  state: HomeState,
  timeZone: string | null
): { text: string; briefing: boolean; timeZone?: string } {
  const face = homeFace(state);
  return {
    text: state.draft.trim(),
    // why: only a briefing with something in it is worth the model's reading.
    briefing: face === 'briefing',
    ...(timeZone ? { timeZone } : {}),
  };
}

/**
 * why: a briefing with no zone yet takes the browser's, so the person's
 * two times mean their own clock.
 */
export function zoneToSave(state: HomeState, browserZone: string | null): string | null {
  if (!state.briefing || !state.briefing.enabled) return null;
  return state.briefing.timeZone === null && browserZone ? browserZone : null;
}

export function greeting(now: Date, timeZone: string, name: string | null): string {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(now);
  const first = name?.trim().split(/\s+/)[0] ?? '';
  // why: an email address or a subject id is no way to greet anyone.
  return first && !/[@|:]/.test(first) ? `Your ${day}, ${first}` : `Your ${day}`;
}

/** why: the day is only worth drawing when the briefing was written today, where the person is. */
export function dayShown(briefing: HomeBriefing | null, now: Date, timeZone: string): boolean {
  if (!briefing?.generatedAt) return false;
  const dayOf = (date: Date) =>
    new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone }).format(date);
  return dayOf(new Date(briefing.generatedAt)) === dayOf(now);
}

function clock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(
    new Date(iso)
  );
}

/** example: "Updated 7:30 AM. Next at 1:00 PM.", or "Updated Tuesday at 7:30 AM." when it was not written today. */
export function updatedLine(state: HomeState, now: Date, timeZone: string): string {
  const briefing = state.briefing;
  if (!briefing) return '';
  if (isUpdating(state)) return 'Updating…';
  const parts: string[] = [];
  if (briefing.generatedAt) {
    const dayOf = (date: Date) =>
      new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone }).format(date);
    const written = new Date(briefing.generatedAt);
    const sameDay = dayOf(written) === dayOf(now);
    const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(written);
    parts.push(
      `Updated ${sameDay ? '' : `${weekday} at `}${clock(briefing.generatedAt, timeZone)}.`
    );
  }
  if (briefing.nextAt && new Date(briefing.nextAt).getTime() > now.getTime()) {
    parts.push(`Next at ${clock(briefing.nextAt, timeZone)}.`);
  }
  return parts.join(' ');
}

export function notice(state: HomeState): { words: string; signIn: boolean } | null {
  switch (state.briefing?.problem ?? null) {
    case 'needs-sign-in':
      return {
        words: state.briefing?.document
          ? 'This is your last briefing. Sign in again to bring it up to date.'
          : 'Sign in again and your first briefing will be written.',
        signIn: true,
      };
    case 'failed':
      return {
        words: state.briefing?.document
          ? 'Your briefing could not be brought up to date. This is the last one.'
          : 'Your briefing could not be written just now.',
        signIn: false,
      };
    default:
      return null;
  }
}

export function figureShare(figure: { total: number; part: number | null }): number {
  if (figure.part === null || figure.total <= 0) return 0;
  return Math.max(0, Math.min(1, figure.part / figure.total));
}

export function refusalWords(body: unknown, otherwise: string): string {
  const record = recordOrNull(body);
  const message = record?.message ?? record?.error;
  return typeof message === 'string' ? message : otherwise;
}
