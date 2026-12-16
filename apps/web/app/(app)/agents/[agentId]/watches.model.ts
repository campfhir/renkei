/**
 * why: nothing changes until Save in the opened card. A watch half narrowed
 * would start the bot on everything in the meantime.
 *
 * invariant: Save sends the whole bot with its watches replaced (the save
 * replaces everything). The server gives new watches their ids, and the page
 * hands the stored list back in (`reloaded`).
 *
 * invariant: a watch switched off is kept, with its criteria, and starts
 * nothing. A schedule, a bot to follow and a way in for another system can be
 * taken off altogether, since there can be several of each.
 */

import {
  TRIGGER_EVENT_CATALOG,
  describeSchedule,
  describeTriggerMatch,
  triggerEventById,
  type TriggerDraft,
} from '@renkei/agents';
import { savePayloadOf, type AgentSaveBody, type TriggerSave } from '@/lib/agents/save-payload';
import type { StoredAgent } from '@/lib/agents/store';

export interface Watch {
  /** invariant: the stored id, or one drawn when the watch was added. */
  key: string;
  /** invariant: null for one added and not yet saved. */
  id: string | null;
  draft: TriggerDraft;
  enabled: boolean;
  /** invariant: null unless it last failed to start the bot. */
  lastError: string | null;
  /** invariant: the last characters of another system's key; null until it has one. */
  keyHint: string | null;
}

/** invariant: a connector is named by its catalog key; the other three need none. */
export type WatchSource =
  | { kind: 'connector'; connector: string }
  | { kind: 'clock' }
  | { kind: 'bot' }
  | { kind: 'system' };

/** invariant: shown once, when its watch is first saved. */
export interface MintedKey {
  triggerId: string;
  key: string;
}

export interface WatchesState {
  /** invariant: the watches as the server last had them. */
  saved: Watch[];
  /** invariant: every watch of the opened card, as it would be saved. */
  open: { source: WatchSource; watches: Watch[] } | null;
  saving: boolean;
  /** invariant: why the last save was refused, until the next change. */
  error: string | null;
  /** invariant: keys just made, until the person has taken them. */
  keys: MintedKey[];
}

export type WatchesAction =
  | { type: 'opened'; source: WatchSource }
  | { type: 'closed' }
  /** invariant: `key` names the watch made if there was none. */
  | { type: 'eventSwitched'; eventId: string; on: boolean; key: string }
  | { type: 'added'; key: string; draft: TriggerDraft }
  | { type: 'changed'; key: string; draft: TriggerDraft }
  | { type: 'switched'; key: string; on: boolean }
  | { type: 'removed'; key: string }
  | { type: 'saveStarted' }
  | { type: 'saved'; keys: MintedKey[] }
  | { type: 'saveFailed'; message: string }
  | { type: 'reloaded'; triggers: StoredAgent['triggers'] }
  | { type: 'keysTaken' };

function watchesOf(triggers: StoredAgent['triggers']): Watch[] {
  return triggers.map((trigger) => ({
    key: trigger.id,
    id: trigger.id,
    draft: trigger.draft,
    enabled: trigger.enabled,
    lastError: trigger.lastError,
    keyHint: trigger.keyHint,
  }));
}

export function init(triggers: StoredAgent['triggers']): WatchesState {
  return { saved: watchesOf(triggers), open: null, saving: false, error: null, keys: [] };
}

function withWatch(
  state: WatchesState,
  key: string,
  change: (watch: Watch) => Watch
): WatchesState {
  if (!state.open || state.saving) return state;
  return {
    ...state,
    error: null,
    open: {
      ...state.open,
      watches: state.open.watches.map((watch) => (watch.key === key ? change(watch) : watch)),
    },
  };
}

export function reducer(state: WatchesState, action: WatchesAction): WatchesState {
  switch (action.type) {
    case 'opened':
      return state.saving
        ? state
        : { ...state, error: null, open: { source: action.source, watches: state.saved } };
    case 'closed':
      // invariant: what was changed and not saved is dropped; a save on its
      // way is not.
      return state.saving ? state : { ...state, error: null, open: null };
    case 'eventSwitched': {
      if (!state.open || state.saving) return state;
      const watches = state.open.watches;
      const has = watches.some(
        (watch) => watch.draft.kind === 'event' && watch.draft.eventId === action.eventId
      );
      if (!has && !action.on) return state;
      return {
        ...state,
        error: null,
        open: {
          ...state.open,
          watches: has
            ? watches.map((watch) =>
                watch.draft.kind === 'event' && watch.draft.eventId === action.eventId
                  ? { ...watch, enabled: action.on }
                  : watch
              )
            : [
                ...watches,
                {
                  key: action.key,
                  id: null,
                  draft: { kind: 'event', eventId: action.eventId },
                  enabled: true,
                  lastError: null,
                  keyHint: null,
                },
              ],
        },
      };
    }
    case 'added':
      if (!state.open || state.saving) return state;
      return {
        ...state,
        error: null,
        open: {
          ...state.open,
          watches: [
            ...state.open.watches,
            {
              key: action.key,
              id: null,
              draft: action.draft,
              enabled: true,
              lastError: null,
              keyHint: null,
            },
          ],
        },
      };
    case 'changed':
      return withWatch(state, action.key, (watch) => ({ ...watch, draft: action.draft }));
    case 'switched':
      return withWatch(state, action.key, (watch) => ({ ...watch, enabled: action.on }));
    case 'removed':
      if (!state.open || state.saving) return state;
      return {
        ...state,
        error: null,
        open: {
          ...state.open,
          watches: state.open.watches.filter((watch) => watch.key !== action.key),
        },
      };
    case 'saveStarted':
      return state.open && !state.saving && isChanged(state)
        ? { ...state, saving: true, error: null }
        : state;
    case 'saved':
      // why: the card closes on what was sent. The stored list, with its new
      // ids, arrives with `reloaded`.
      return {
        ...state,
        saved: state.open ? state.open.watches : state.saved,
        open: null,
        saving: false,
        keys: action.keys,
      };
    case 'saveFailed':
      // why: the card stays open as it was, so nothing typed is lost.
      return { ...state, saving: false, error: action.message };
    case 'reloaded':
      // why: an opened card keeps what the person is doing in it.
      return state.open ? state : { ...state, saved: watchesOf(action.triggers) };
    case 'keysTaken':
      return { ...state, keys: [] };
  }
}

function stored(watch: Watch): string {
  return JSON.stringify([watch.id, watch.draft, watch.enabled]);
}

export function isChanged(state: WatchesState): boolean {
  if (!state.open) return false;
  return JSON.stringify(state.open.watches.map(stored)) !== JSON.stringify(state.saved.map(stored));
}

export function canSave(state: WatchesState): boolean {
  return !state.saving && isChanged(state);
}

/**
 * why: a stored watch names itself by id, so the server keeps it (and another
 * system's key with it); a new one has none and is made.
 */
export function requestBody(agent: StoredAgent, state: WatchesState): AgentSaveBody {
  const watches = state.open ? state.open.watches : state.saved;
  return savePayloadOf(agent, {
    triggers: watches.map((watch): TriggerSave =>
      watch.id === null
        ? { draft: watch.draft, enabled: watch.enabled }
        : { id: watch.id, draft: watch.draft, enabled: watch.enabled }
    ),
  });
}

export function errorLine(state: WatchesState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}

export function isFrom(watch: Watch, source: WatchSource): boolean {
  switch (source.kind) {
    case 'connector':
      return (
        watch.draft.kind === 'event' &&
        triggerEventById(watch.draft.eventId)?.connector === source.connector
      );
    case 'clock':
      return watch.draft.kind === 'schedule';
    case 'bot':
      return watch.draft.kind === 'agent';
    case 'system':
      return watch.draft.kind === 'api';
  }
}

export interface OtherBot {
  id: string;
  name: string;
}

export function watchLine(watch: Watch, others: readonly OtherBot[]): string {
  const draft = watch.draft;
  switch (draft.kind) {
    case 'event': {
      const label = triggerEventById(draft.eventId)?.label ?? draft.eventId;
      const narrowed = describeTriggerMatch(draft.eventId, draft.match ?? {});
      return narrowed ? `${label}, only ${narrowed}` : label;
    }
    case 'schedule':
      return describeSchedule(draft);
    case 'agent': {
      const name = others.find((bot) => bot.id === draft.callerAgentId)?.name;
      return name ? `After ${name} finishes` : 'After a bot that is gone finishes';
    }
    case 'api':
      return draft.inputs.length > 0
        ? `Sends it ${draft.inputs.map((input) => input.label || input.name).join(', ')}`
        : 'Sends it a request';
  }
}

export interface WatchCatalogEntry {
  capabilityKey: string;
  label: string;
}

export interface WatchContext {
  /** invariant: the connectors the bot's owner can use now (they have tools of them). */
  connectors: readonly string[];
  /** invariant: the owner's other bots. */
  others: readonly OtherBot[];
  /**
   * invariant: true for the organization's own bot. What happens to a person
   * is not its to watch.
   */
  organization: boolean;
  catalog: readonly WatchCatalogEntry[];
}

export interface WatchCard {
  /** example: `connector:microsoft`, `clock`, `bot` or `system`. */
  id: string;
  source: WatchSource;
  title: string;
  /** invariant: null for the three that have no connector. */
  connector: string | null;

  watching: boolean;
  /** invariant: only the watches that are on, a line each. */
  lines: string[];
  /** invariant: a count of the watches kept switched off. */
  off: number;
  /** invariant: why one of them last failed to start the bot. */
  problem: string | null;
}

function cardOf(
  id: string,
  source: WatchSource,
  title: string,
  connector: string | null,
  watches: readonly Watch[],
  others: readonly OtherBot[]
): WatchCard {
  const here = watches.filter((watch) => isFrom(watch, source));
  const on = here.filter((watch) => watch.enabled);
  return {
    id,
    source,
    title,
    connector,
    watching: on.length > 0,
    lines: on.map((watch) => watchLine(watch, others)),
    off: here.length - on.length,
    problem: on.find((watch) => watch.lastError)?.lastError ?? null,
  };
}

function watchableConnectors(): string[] {
  return [...new Set(TRIGGER_EVENT_CATALOG.map((event) => event.connector))];
}

/**
 * why: a connector the bot already watches has a card even when its owner
 * cannot use it, so a watch on a connector since disconnected can still be
 * seen and switched off.
 *
 * invariant: the organization's bot has no connector cards. Another system is
 * not a card: `systemCard` is the quiet line under them.
 */
export function watchCards(state: WatchesState, context: WatchContext): WatchCard[] {
  const connectors = context.organization
    ? []
    : watchableConnectors().filter(
        (connector) =>
          context.connectors.includes(connector) ||
          state.saved.some((watch) => isFrom(watch, { kind: 'connector', connector }))
      );
  return [
    ...connectors.map((connector) =>
      cardOf(
        `connector:${connector}`,
        { kind: 'connector', connector },
        context.catalog.find((entry) => entry.capabilityKey === connector)?.label ?? connector,
        connector,
        state.saved,
        context.others
      )
    ),
    cardOf('clock', { kind: 'clock' }, 'The clock', null, state.saved, context.others),
    cardOf('bot', { kind: 'bot' }, 'Another bot', null, state.saved, context.others),
  ];
}

export function systemCard(state: WatchesState, context: WatchContext): WatchCard {
  return cardOf('system', { kind: 'system' }, 'Another system', null, state.saved, context.others);
}

export function cardLine(card: WatchCard): string {
  if (card.watching) return card.lines.join(' · ');
  return card.off > 0 ? 'Not watching. What it watched is kept, switched off.' : 'Not watching';
}

export interface WatchableEvent {
  eventId: string;
  label: string;
  description: string;
  /** invariant: on means there is a watch for it, switched on. */
  on: boolean;
  /** invariant: one, unless the bot was given several. */
  watches: Watch[];
}

export function watchableEvents(state: WatchesState): WatchableEvent[] {
  const open = state.open;
  if (!open || open.source.kind !== 'connector') return [];
  const connector = open.source.connector;
  return TRIGGER_EVENT_CATALOG.filter((event) => event.connector === connector).map((event) => {
    const watches = open.watches.filter(
      (watch) => watch.draft.kind === 'event' && watch.draft.eventId === event.id
    );
    return {
      eventId: event.id,
      label: event.label,
      description: event.description,
      on: watches.some((watch) => watch.enabled),
      watches,
    };
  });
}

export function openWatches(state: WatchesState): Watch[] {
  const open = state.open;
  return open ? open.watches.filter((watch) => isFrom(watch, open.source)) : [];
}

export function botsToFollow(state: WatchesState, others: readonly OtherBot[]): OtherBot[] {
  const followed = openWatches(state).flatMap((watch) =>
    watch.draft.kind === 'agent' ? [watch.draft.callerAgentId] : []
  );
  return others.filter((bot) => !followed.includes(bot.id));
}

export function watchingSummary(cards: readonly WatchCard[]): string[] {
  return cards.filter((card) => card.watching).flatMap((card) => card.lines);
}
