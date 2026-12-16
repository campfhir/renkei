import type { VoicePrefs } from '@renkei/user-prefs/prefs';
import type { VoiceInfo } from '@renkei/voice';
import { groupVoices, voiceMatches, voiceSpeaks } from '@/lib/voice/catalog';

export interface Group<T> {
  key: string;
  label: string;
  items: T[];
}

export interface ComboboxState {
  open: boolean;
  query: string;
  /** invariant: an index among the rows shown. */
  active: number;
}

export const initialCombobox: ComboboxState = { open: false, query: '', active: 0 };

export type ComboboxAction =
  | { type: 'open'; selectedIndex: number }
  | { type: 'close' }
  | { type: 'search'; query: string }
  | { type: 'move'; by: 1 | -1; count: number }
  | { type: 'hover'; index: number };

export function comboboxReducer(state: ComboboxState, action: ComboboxAction): ComboboxState {
  switch (action.type) {
    case 'open':
      return { open: true, query: '', active: Math.max(action.selectedIndex, 0) };
    case 'close':
      return state.open ? { ...state, open: false } : state;
    case 'search':
      return { ...state, query: action.query, active: 0 };
    case 'move':
      if (action.count === 0) return state;
      return { ...state, active: (state.active + action.by + action.count) % action.count };
    case 'hover':
      return { ...state, active: action.index };
  }
}

export function shownGroups<T>(
  groups: Group<T>[],
  matches: (item: T, query: string) => boolean,
  query: string
): Group<T>[] {
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => matches(item, query)) }))
    .filter((group) => group.items.length > 0);
}

export function flatItems<T>(groups: Group<T>[]): T[] {
  return groups.flatMap((group) => group.items);
}

/** invariant: an index in the unfiltered list; -1 when the choice is not there. */
export function selectedIndex<T>(
  groups: Group<T>[],
  keyOf: (item: T) => string,
  selectedKey: string | null
): number {
  return flatItems(groups).findIndex((item) => keyOf(item) === selectedKey);
}

export type VoiceRow =
  { kind: 'default'; voice: VoiceInfo | null } | { kind: 'voice'; voice: VoiceInfo };

export const DEFAULT_KEY = '';

export function rowKey(row: VoiceRow): string {
  return row.kind === 'default' ? DEFAULT_KEY : row.voice.id;
}

export function voiceRowGroups(
  voices: VoiceInfo[],
  locale: string,
  defaultVoice: string
): Group<VoiceRow>[] {
  const fallback = voices.find((voice) => voice.id === defaultVoice) ?? null;
  return [
    {
      key: DEFAULT_KEY,
      label: 'Organization default',
      items: [{ kind: 'default', voice: fallback }],
    },
    ...groupVoices(voices, locale).map((group) => ({
      key: group.locale,
      label: group.label,
      items: group.voices.map((voice): VoiceRow => ({ kind: 'voice', voice })),
    })),
  ];
}

/**
 * invariant: a search finds the default row only by the voice it stands for;
 * an empty search shows it.
 */
export function voiceRowMatches(row: VoiceRow, query: string): boolean {
  return row.kind === 'default'
    ? !query.trim() || (row.voice !== null && voiceMatches(row.voice, query))
    : voiceMatches(row.voice, query);
}

export type VoiceDisplay =
  | {
      kind: 'default';
      /**
       * example: "Default · Ava", or "Default (en-US-AvaNeural)" when the
       * vendor does not list it.
       */
      text: string;
      /**
       * invariant: the id of a chosen voice that is no longer offered. It is
       * named, and the default plays meanwhile.
       */
      missing: string | null;
    }
  | {
      kind: 'voice';
      name: string;
      gender: string | null;
      /** invariant: the voice's own language; null when it is the chosen one. */
      locale: string | null;
    };

export function voiceDisplay(input: {
  voices: VoiceInfo[];
  value: string | null;
  defaultVoice: string;
  locale: string;
}): VoiceDisplay {
  const chosen = input.value ? input.voices.find((voice) => voice.id === input.value) : undefined;
  if (input.value === null || !chosen) {
    const fallback = input.voices.find((voice) => voice.id === input.defaultVoice);
    return {
      kind: 'default',
      text: `Default${fallback ? ` · ${fallback.name}` : ` (${input.defaultVoice})`}`,
      missing: input.value,
    };
  }
  return {
    kind: 'voice',
    name: chosen.name,
    gender: chosen.gender,
    locale: chosen.locale !== input.locale ? chosen.locale : null,
  };
}

export interface VoiceDefaults {
  voice: string;
  locale: string;
}

export function effectiveLocale(prefs: VoicePrefs, defaults: VoiceDefaults): string {
  return prefs.locale ?? defaults.locale;
}

export function localesOnOffer(
  voices: VoiceInfo[] | null,
  prefs: VoicePrefs,
  defaults: VoiceDefaults
): string[] {
  const set = new Set((voices ?? []).map((voice) => voice.locale));
  set.add(defaults.locale);
  if (prefs.locale) set.add(prefs.locale);
  return [...set];
}

/**
 * invariant: the org's default is stored as null, "none of my own". A voice
 * that cannot speak the new language is dropped with it; a multilingual one
 * stays.
 */
export function chooseLocale(
  prefs: VoicePrefs,
  next: string,
  voices: VoiceInfo[] | null,
  defaults: VoiceDefaults
): VoicePrefs {
  const chosen = prefs.voice
    ? ((voices ?? []).find((voice) => voice.id === prefs.voice) ?? null)
    : null;
  return {
    ...prefs,
    locale: next === defaults.locale ? null : next,
    voice: chosen && voiceSpeaks(chosen, next) ? prefs.voice : null,
  };
}

/**
 * why: a voice of another language brings its language along, since that is
 * what it will be speaking.
 *
 * invariant: a null voice is the org's default.
 */
export function chooseVoice(
  prefs: VoicePrefs,
  voice: VoiceInfo | null,
  defaults: VoiceDefaults
): VoicePrefs {
  if (!voice) return { ...prefs, voice: null };
  const locale = effectiveLocale(prefs, defaults);
  const nextLocale = voiceSpeaks(voice, locale) ? locale : voice.locale;
  return {
    ...prefs,
    voice: voice.id,
    locale: nextLocale === defaults.locale ? null : nextLocale,
  };
}

export interface VoiceCatalog {
  voices: VoiceInfo[] | null;
  error: string | null;
}

export function catalogFrom(result: {
  data: { voices: VoiceInfo[]; voicesError?: string | null } | null;
  error: string | null;
}): VoiceCatalog {
  if (!result.data) return { voices: [], error: result.error };
  return { voices: result.data.voices, error: result.data.voicesError ?? null };
}
