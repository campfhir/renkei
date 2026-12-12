/**
 * A bot's Watches tab (watches-panel.tsx): what starts it working without
 * anyone asking.
 *
 * The tab is a card for each place a watch can come from: a connector its
 * owner has (Outlook, Webex, Zoom, …), the clock, another bot, and another
 * system sending it data. A card says only whether the bot is watching
 * there and what for. Pressing one opens it: the things that can be
 * watched there, each with a switch, and under a switch that is on, the
 * criteria that narrow it (which mail, from whom, which spaces).
 *
 * Nothing changes until Save in the opened card: a watch half narrowed
 * would start the bot on everything in the meantime. Save sends the whole
 * bot with its watches replaced (the save replaces everything); the server
 * gives new watches their ids, and the page hands the stored list back in
 * (`reloaded`).
 *
 * A watch switched off is kept, with its criteria, and starts nothing. A
 * schedule, a bot to follow and a way in for another system can be taken
 * off altogether, since there can be several of each.
 *
 * Tested in watches.model.test.ts.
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

/** One watch, stored or still only in the opened card. */
export interface Watch {
  /** What the screen calls it: the stored id, or one drawn when it was added. */
  key: string;
  /** Its id once stored; null for one added and not yet saved. */
  id: string | null;
  draft: TriggerDraft;
  enabled: boolean;
  /** Why it last failed to start the bot, when it did. */
  lastError: string | null;
  /** The last characters of another system's key, once it has one. */
  keyHint: string | null;
}

/** Where a watch comes from: a connector (by its catalog key), or one of the three that need none. */
export type WatchSource =
  | { kind: 'connector'; connector: string }
  | { kind: 'clock' }
  | { kind: 'bot' }
  | { kind: 'system' };

/** A key another system uses to send the bot data: shown once, when its watch is first saved. */
export interface MintedKey {
  triggerId: string;
  key: string;
}

export interface WatchesState {
  /** The watches as the server last had them. */
  saved: Watch[];
  /** The opened card: where it is, and every watch as it would be saved. */
  open: { source: WatchSource; watches: Watch[] } | null;
  saving: boolean;
  /** Why the last save was refused, until the next change. */
  error: string | null;
  /** Keys just made, until the person has taken them. */
  keys: MintedKey[];
}

export type WatchesAction =
  | { type: 'opened'; source: WatchSource }
  | { type: 'closed' }
  /** A thing to watch switched on or off; `key` names the watch made if there was none. */
  | { type: 'eventSwitched'; eventId: string; on: boolean; key: string }
  | { type: 'added'; key: string; draft: TriggerDraft }
  | { type: 'changed'; key: string; draft: TriggerDraft }
  | { type: 'switched'; key: string; on: boolean }
  | { type: 'removed'; key: string }
  | { type: 'saveStarted' }
  | { type: 'saved'; keys: MintedKey[] }
  | { type: 'saveFailed'; message: string }
  /** The page has read the bot again. */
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

/** The opened card's watches with one of them changed. */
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
      // What was changed and not saved is dropped; a save on its way is not.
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
      // The card closes on what was sent; the stored list, with its new
      // ids, arrives with `reloaded`.
      return {
        ...state,
        saved: state.open ? state.open.watches : state.saved,
        open: null,
        saving: false,
        keys: action.keys,
      };
    case 'saveFailed':
      // The card stays open as it was, so nothing typed is lost.
      return { ...state, saving: false, error: action.message };
    case 'reloaded':
      // An opened card keeps what the person is doing in it.
      return state.open ? state : { ...state, saved: watchesOf(action.triggers) };
    case 'keysTaken':
      return { ...state, keys: [] };
  }
}

/** A watch as far as a save is concerned. */
function stored(watch: Watch): string {
  return JSON.stringify([watch.id, watch.draft, watch.enabled]);
}

/** Whether the opened card holds anything Save would change. */
export function isChanged(state: WatchesState): boolean {
  if (!state.open) return false;
  return JSON.stringify(state.open.watches.map(stored)) !== JSON.stringify(state.saved.map(stored));
}

/** Save is there to press when something changed and no save is on its way. */
export function canSave(state: WatchesState): boolean {
  return !state.saving && isChanged(state);
}

/**
 * What Save sends: the whole bot as it stands with its watches replaced.
 * A stored watch names itself by id, so the server keeps it (and another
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

/** The line in the opened card when a save was refused. */
export function errorLine(state: WatchesState): string | null {
  return state.error ? `${state.error} Nothing was changed.` : null;
}

/** Whether a watch comes from this source. */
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

/** One of the owner's other bots, as far as a watch names it. */
export interface OtherBot {
  id: string;
  name: string;
}

/** One watch in a few words: what it waits for and, for an event, how it is narrowed. */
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

/** A connector as the catalog lists it (lib/connector-catalog.ts), as far as a card reads it. */
export interface WatchCatalogEntry {
  capabilityKey: string;
  label: string;
}

/** What the page knows that decides which cards there are. */
export interface WatchContext {
  /** The connectors the bot's owner can use now (they have tools of them). */
  connectors: readonly string[];
  /** The owner's other bots. */
  others: readonly OtherBot[];
  /** The organization's own bot: what happens to a person is not its to watch. */
  organization: boolean;
  catalog: readonly WatchCatalogEntry[];
}

export interface WatchCard {
  /** `connector:microsoft`, `clock`, `bot` or `system`. */
  id: string;
  source: WatchSource;
  title: string;
  /** The connector whose mark the card shows; null for the three that have none. */
  connector: string | null;
  /** At least one watch here is on. */
  watching: boolean;
  /** The watches that are on, a line each. */
  lines: string[];
  /** How many are kept switched off. */
  off: number;
  /** Why one of them last failed to start the bot. */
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

/** The connectors something can be watched in, each once, in the catalog's order. */
function watchableConnectors(): string[] {
  return [...new Set(TRIGGER_EVENT_CATALOG.map((event) => event.connector))];
}

/**
 * The cards, in the order drawn: a connector for each the owner can use
 * (or the bot already watches, so a watch on a connector since
 * disconnected can still be seen and switched off), then the clock, then
 * another bot. The organization's bot has no connector cards. Another
 * system is not a card: `systemCard` is the quiet line under them.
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

/** Another system sending it data: the same facts as a card, for the line under them. */
export function systemCard(state: WatchesState, context: WatchContext): WatchCard {
  return cardOf('system', { kind: 'system' }, 'Another system', null, state.saved, context.others);
}

/** What a card says under its title. */
export function cardLine(card: WatchCard): string {
  if (card.watching) return card.lines.join(' · ');
  return card.off > 0 ? 'Not watching. What it watched is kept, switched off.' : 'Not watching';
}

/** One thing that can be watched in a connector, with the watches for it in the opened card. */
export interface WatchableEvent {
  eventId: string;
  label: string;
  description: string;
  /** Whether its switch is on: there is a watch for it, switched on. */
  on: boolean;
  /** The watches for it (one, unless the bot was given several). */
  watches: Watch[];
}

/** The things that can be watched in the opened connector, in the catalog's order. */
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

/** The opened card's own watches (the clock's schedules, the bots it follows, the ways in). */
export function openWatches(state: WatchesState): Watch[] {
  const open = state.open;
  return open ? open.watches.filter((watch) => isFrom(watch, open.source)) : [];
}

/** The other bots it does not follow yet, in the order given. */
export function botsToFollow(state: WatchesState, others: readonly OtherBot[]): OtherBot[] {
  const followed = openWatches(state).flatMap((watch) =>
    watch.draft.kind === 'agent' ? [watch.draft.callerAgentId] : []
  );
  return others.filter((bot) => !followed.includes(bot.id));
}

/** The line in the About card: how many places it watches, or that it only works when asked. */
export function watchingSummary(cards: readonly WatchCard[]): string[] {
  return cards.filter((card) => card.watching).flatMap((card) => card.lines);
}
