/**
 * Home (home-briefing.tsx): the person's briefing with the chat box
 * docked under it. What the screen decides is here — which of its faces
 * it shows (the briefing, a quiet day, the first one on its way, or the
 * chat box alone), what the lines around the briefing say, when the box
 * may send, what a send asks the server for, and that sending pushes the
 * briefing away while the chat opens — and tested in home.model.test.ts.
 *
 * Nothing here names a connector or a tool: Home says what needs the
 * person, not where it was found. The one exception is a person with
 * nothing connected for a briefing to read, who is pointed at Connectors.
 */

import { recordOrNull } from '@renkei/guards';
import { zoneElsewhere } from '@renkei/settings/zone-time';
import { withBack } from '@/lib/connectors/connect-return';
import type { ModelOption } from '@/lib/chat/views';
import type { SpeechQueueState } from '@/lib/voice/speech-queue';

export interface HomeItem {
  title: string;
  detail: string | null;
  url: string | null;
  /** What the assistant could do about it, as the person would ask for it. */
  actions: string[];
}

/** One thing marked done, in the briefing's words. Its id is null while the press is being saved. */
export interface HomeDone {
  id: string | null;
  title: string;
  detail: string | null;
  doneAt: string;
}

/** The briefing document, as GET /api/briefing sends it (@renkei/briefing's BriefingDocument). */
export interface HomeDocument {
  lead: { title: string; why: string; url: string | null; actions: string[] } | null;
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
  /** The zone its times are told in; null on one from before that was kept. */
  timeZone: string | null;
  /** The things marked done it was written knowing, by id. */
  doneIds: string[];
}

/** GET /api/briefing's answer (lib/briefing/read.ts's BriefingView). */
export interface HomeBriefing {
  enabled: boolean;
  document: HomeDocument | null;
  generatedAt: string | null;
  nextAt: string | null;
  timeZone: string | null;
  /** They chose no zone of their own: `timeZone` is what a browser of theirs last said. */
  followsBrowser: boolean;
  /** Where a browser of theirs last was, whatever zone they keep. */
  seenTimeZone: string | null;
  /** What they marked done lately, the latest first. */
  done: HomeDone[];
  /** The person's working day, as minutes after midnight: the hours "Your day" is drawn over. */
  activeHours: { from: number; to: number };
  /** When a fresh one may next be asked for by hand; null when it may be asked for now. */
  refreshAt: string | null;
  updating: boolean;
  problem: 'needs-sign-in' | 'failed' | null;
  /** Nothing of theirs that a briefing reads is connected, and something could be. */
  connect: boolean;
  /** Whether it can be read to them; 'writing' until its script says what it now does. */
  readAloud: 'off' | 'writing' | 'ready';
}

/** The briefing being read on the page: asked for, sounding, held, or not. */
export type HomeListening = 'idle' | 'getting' | 'playing' | 'paused';

export interface HomeState {
  /** Null until the briefing has been read. */
  briefing: HomeBriefing | null;
  /** The read failed: Home is the chat box, and says nothing of it. */
  unread: boolean;
  /** What the chat box holds. */
  draft: string;
  /** What a press last put in the box; while the box still holds just that, another may replace it. */
  prefilled: string | null;
  /** Words a press put in the box, for the box to take: a new object for each press. */
  filled: { text: string } | null;
  /** The connectors picked for the chat a send starts; null for the person's defaults. */
  connectors: string[] | null;
  /** The model picked for it; null for the one a new chat starts on. */
  modelId: string | null;
  /** Extended thinking, for it. */
  thinking: boolean;
  /** The person is in the chat box: they pressed into it and have not left it. */
  composing: boolean;
  /** A message is on its way into a new chat: the briefing leaves. */
  leaving: boolean;
  /** Why the last send or refresh did nothing. */
  problem: string | null;
  /** The person asked for a fresh briefing and it has not shown as being written yet. */
  asked: boolean;
  /** Something was marked done or put back, and the briefing without it has not shown yet. */
  redrafting: boolean;
  /** Home stopped waiting on a redraft: it does not start waiting again by itself. */
  overdue: boolean;
  listening: HomeListening;
}

/** What tells one item from another: the words it is written in. */
export interface ItemWords {
  title: string;
  detail: string | null;
}

export type HomeAction =
  | { type: 'read'; briefing: HomeBriefing }
  | { type: 'readFailed' }
  | { type: 'typed'; text: string }
  /** One of the briefing's suggestions pressed: it goes into the box, not off to the chat. */
  | { type: 'suggested'; text: string }
  /** What the chat a send starts is to run with, picked under the box. */
  | { type: 'toolsPicked'; connectors: string[] | null }
  | { type: 'modelPicked'; modelId: string }
  | { type: 'thinkingSet'; on: boolean }
  /** An action pressed on an item, or null for "Something else": it goes into the box to be finished. */
  | { type: 'followedUp'; title: string; ask: string | null }
  /** An item marked done: crossed off at once, before the server has it. */
  | { type: 'doneMarked'; item: ItemWords; at: string }
  | { type: 'doneSaved'; item: ItemWords; id: string }
  | { type: 'doneFailed'; item: ItemWords; problem: string }
  /** Something done put back. */
  | { type: 'putBack'; id: string }
  | { type: 'putBackFailed'; done: HomeDone; problem: string }
  /** The redraft is taking longer than is worth waiting on: it shows when Home is next read. */
  | { type: 'redraftOverdue' }
  /** Listen pressed: the words are on their way. */
  | { type: 'listenAsked' }
  /** What the speaker is doing now. */
  | { type: 'speaker'; state: SpeechQueueState }
  | { type: 'listenFailed'; problem: string }
  /** The person pressed into the chat box, or left it for the rest of the page. */
  | { type: 'boxEntered' }
  | { type: 'boxLeft' }
  | { type: 'sendStarted' }
  | { type: 'sendFailed'; problem: string }
  | { type: 'refreshAsked' }
  /** The person is back from connecting something a briefing reads: one was queued for them. */
  | { type: 'connected' }
  | { type: 'refreshFailed'; problem: string };

export const initHome: HomeState = {
  briefing: null,
  unread: false,
  draft: '',
  prefilled: null,
  filled: null,
  connectors: null,
  modelId: null,
  thinking: false,
  composing: false,
  leaving: false,
  problem: null,
  asked: false,
  redrafting: false,
  overdue: false,
  listening: 'idle',
};

const sameWords = (a: ItemWords, b: ItemWords) => a.title === b.title && a.detail === b.detail;

/** The state with another list of what is done; nothing to change before the briefing is read. */
function withDone(state: HomeState, change: (done: HomeDone[]) => HomeDone[]): HomeState {
  if (!state.briefing) return state;
  return { ...state, briefing: { ...state.briefing, done: change(state.briefing.done) } };
}

/** The briefing was written knowing exactly what is now done. */
function isRedrafted(briefing: HomeBriefing): boolean {
  const known = briefing.document?.doneIds ?? [];
  return (
    briefing.readAloud !== 'writing' &&
    known.length === briefing.done.length &&
    briefing.done.every((entry) => entry.id !== null && known.includes(entry.id))
  );
}

/** The briefing as just read, with the presses still on their way to the server kept on it. */
function withUnsaved(state: HomeState, read: HomeBriefing): HomeBriefing {
  const unsaved = (state.briefing?.done ?? []).filter(
    (entry) => entry.id === null && !read.done.some((saved) => sameWords(saved, entry))
  );
  return { ...read, done: [...unsaved, ...read.done] };
}

export function homeReducer(state: HomeState, action: HomeAction): HomeState {
  switch (action.type) {
    case 'read': {
      const briefing = withUnsaved(state, action.briefing);
      return {
        ...state,
        briefing,
        unread: false,
        // A script being written is waited on too, so Listen comes on by itself.
        redrafting:
          (state.redrafting || (briefing.readAloud === 'writing' && !state.overdue)) &&
          !isRedrafted(briefing),
        // Once the server says one is being written, or a newer one is in, the ask is answered.
        asked:
          state.asked &&
          // With the briefing off, none was queued and none will show.
          action.briefing.enabled &&
          !action.briefing.updating &&
          action.briefing.generatedAt === (state.briefing?.generatedAt ?? null) &&
          action.briefing.problem === (state.briefing?.problem ?? null),
      };
    }
    case 'readFailed':
      // A briefing already on screen stays; with none, Home is the chat box.
      return state.briefing ? state : { ...state, unread: true };
    case 'typed':
      return { ...state, draft: action.text, problem: null };
    case 'suggested':
      return {
        ...state,
        draft: action.text,
        prefilled: action.text,
        filled: { text: action.text },
        problem: null,
      };
    case 'toolsPicked':
      return { ...state, connectors: action.connectors };
    case 'modelPicked':
      return { ...state, modelId: action.modelId };
    case 'thinkingSet':
      return { ...state, thinking: action.on };
    case 'followedUp': {
      const words = `About “${action.title}”: ${action.ask ?? ''}`;
      // What they typed themselves stays; what a press put there makes way.
      const own = state.draft.trim() !== '' && state.draft !== state.prefilled;
      const draft = own ? `${state.draft.trimEnd()}\n${words}` : words;
      return {
        ...state,
        draft,
        prefilled: own ? state.prefilled : words,
        filled: { text: draft },
        problem: null,
      };
    }
    case 'doneMarked':
      return withDone({ ...state, problem: null }, (done) => [
        { id: null, ...action.item, doneAt: action.at },
        ...done,
      ]);
    case 'doneSaved':
      return withDone({ ...state, redrafting: true, overdue: false }, (done) =>
        done.map((entry) => (sameWords(entry, action.item) ? { ...entry, id: action.id } : entry))
      );
    case 'doneFailed':
      return withDone({ ...state, problem: action.problem }, (done) =>
        done.filter((entry) => entry.id !== null || !sameWords(entry, action.item))
      );
    case 'putBack':
      return withDone({ ...state, redrafting: true, overdue: false, problem: null }, (done) =>
        done.filter((entry) => entry.id !== action.id)
      );
    case 'putBackFailed':
      return withDone({ ...state, redrafting: false, problem: action.problem }, (done) => [
        action.done,
        ...done,
      ]);
    case 'redraftOverdue':
      return { ...state, redrafting: false, overdue: true };
    case 'listenAsked':
      return { ...state, listening: 'getting', problem: null };
    case 'speaker':
      return { ...state, listening: listeningTo(action.state, state.listening) };
    case 'listenFailed':
      return { ...state, listening: 'idle', problem: action.problem };
    case 'boxEntered':
      return { ...state, composing: true };
    case 'boxLeft':
      return { ...state, composing: false };
    case 'sendStarted':
      return { ...state, leaving: true, problem: null };
    case 'sendFailed':
      // The briefing comes back and the words are still in the box.
      return { ...state, leaving: false, problem: action.problem };
    case 'refreshAsked':
    case 'connected':
      return { ...state, asked: true, problem: null };
    case 'refreshFailed':
      return { ...state, asked: false, problem: action.problem };
  }
}

/** What the buttons say of the speaker. Between two sentences it is still playing. */
function listeningTo(speaker: SpeechQueueState, before: HomeListening): HomeListening {
  switch (speaker) {
    case 'speaking':
      return 'playing';
    case 'paused':
      return 'paused';
    case 'loading':
      return before === 'playing' ? 'playing' : 'getting';
    case 'idle':
      return 'idle';
  }
}

/**
 * What Home offers of the briefing for the ear: nothing (null) where they
 * do not have it read aloud, else whether it can be played now. Something
 * just marked done is still in the script until the redraft is in.
 */
export function readAloudOffer(state: HomeState): { ready: boolean } | null {
  const briefing = state.briefing;
  if (!briefing || homeFace(state) !== 'briefing' || briefing.readAloud === 'off') return null;
  return { ready: isRedrafted(briefing) && !state.leaving };
}

/** A part of the briefing, as the page moves it about. */
export type HomePart =
  /** The one thing, and what is ready for their OK. */
  'lead' | 'waitingOnYou' | 'waitingOnOthers' | 'day' | 'figures' | 'goodToKnow' | 'done';

/** What a column is for, which says how wide it is: the calendar's is the side one. */
export interface HomeColumn {
  kind: 'main' | 'middle' | 'side';
  parts: HomePart[];
}

/** The order the parts are read in, by how many columns there is room for. */
const COLUMNS: Record<1 | 2 | 3, HomeColumn[]> = {
  1: [
    {
      kind: 'main',
      parts: ['lead', 'waitingOnYou', 'waitingOnOthers', 'day', 'figures', 'goodToKnow', 'done'],
    },
  ],
  2: [
    { kind: 'main', parts: ['lead', 'waitingOnYou', 'goodToKnow', 'done'] },
    { kind: 'side', parts: ['waitingOnOthers', 'day', 'figures'] },
  ],
  3: [
    { kind: 'main', parts: ['lead', 'waitingOnYou', 'goodToKnow'] },
    { kind: 'middle', parts: ['waitingOnOthers', 'done'] },
    { kind: 'side', parts: ['day', 'figures'] },
  ],
};

/** How many columns fit: two on a desktop, three where the page beside the menu has the room. */
export function columnsThatFit(windowWidth: number, pageWidth: number): 1 | 2 | 3 {
  if (windowWidth < 1024) return 1;
  return pageWidth >= 1152 ? 3 : 2;
}

/**
 * The columns the briefing is drawn in, holding only the parts it has. A
 * column with nothing in it is not there, and "Done", one folded line, is
 * not given a column of its own: it ends the first.
 */
export function homeColumns(fit: 1 | 2 | 3, has: ReadonlySet<HomePart>): HomeColumn[] {
  const columns = COLUMNS[fit]
    .map(({ kind, parts }) => ({ kind, parts: parts.filter((part) => has.has(part)) }))
    .filter(({ parts }) => parts.length > 0);
  const alone = columns.findIndex(({ parts }) => parts.length === 1 && parts[0] === 'done');
  if (alone < 1) return columns;
  return columns
    .map((column, index) =>
      index === 0 ? { ...column, parts: [...column.parts, 'done' as const] } : column
    )
    .filter((_, index) => index !== alone);
}

/** The counts as they are drawn: work first, then mail, each as the briefing had them. */
export function figuresInOrder(figures: HomeDocument['figures']): HomeDocument['figures'] {
  const isMail = (label: string) => /\be-?mails?\b|\bmail\b|\binbox\b/i.test(label);
  return [
    ...figures.filter((figure) => !isMail(figure.label)),
    ...figures.filter((figure) => isMail(figure.label)),
  ];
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
 * Which face Home shows:
 *  - 'loading': the briefing has not been read yet;
 *  - 'chat': the chat box alone (briefing turned off, or it could not be read);
 *  - 'connect': on, with nothing to show and nothing of theirs connected
 *    for one to read: not a first one on its way or a quiet day, but
 *    somewhere to go;
 *  - 'first': on, and none written yet;
 *  - 'quiet': the latest one has nothing in it;
 *  - 'briefing': the latest one.
 */
export type HomeFace = 'loading' | 'chat' | 'connect' | 'first' | 'quiet' | 'briefing';

export function homeFace(state: HomeState): HomeFace {
  if (state.unread) return 'chat';
  if (!state.briefing) return 'loading';
  if (!state.briefing.enabled) return 'chat';
  const written = state.briefing.document;
  if (written && !isQuiet(written)) return 'briefing';
  if (state.briefing.connect) return 'connect';
  return written ? 'quiet' : 'first';
}

/**
 * Where the chat box sits. Under a briefing it is docked at the bottom of
 * the window and the page scrolls behind it. With no briefing there is
 * nothing to scroll: the box is the page, and sits in the middle of it.
 * (A send takes it to the bottom on its way to the chat: that is
 * `leaving`, which the component draws.)
 */
export function composerPlace(state: HomeState): 'centre' | 'bottom' {
  const face = homeFace(state);
  return face === 'briefing' || face === 'loading' ? 'bottom' : 'centre';
}

/** How many of the waiting cards Home names before it says "and more". */
/**
 * When the briefing's suggestions show over the chat box. On a wide window
 * they are always there. On a phone they would take a third of the screen
 * from the briefing for something only of use to a person about to write,
 * so they wait until the person is in the box: 'composing'. Either way they
 * go once something is in the box, and there are none without a briefing
 * that suggests some.
 */
export function suggestionsShown(state: HomeState): 'always' | 'composing' | 'never' {
  const prompts = state.briefing?.document?.prompts ?? [];
  if (state.leaving || state.draft) return 'never';
  if (homeFace(state) !== 'briefing' || prompts.length === 0) return 'never';
  return state.composing ? 'always' : 'composing';
}

export const WAITING_SHOWN = 3;

/**
 * What Home says of the cards waiting on the person's OK (they live in
 * Notifications): the first few by name and how many more there are, or
 * null when nothing waits.
 */
export function waitingOnHome(titles: readonly string[]): { shown: string[]; more: number } | null {
  if (titles.length === 0) return null;
  return {
    shown: titles.slice(0, WAITING_SHOWN),
    more: Math.max(0, titles.length - WAITING_SHOWN),
  };
}

/** The one line a Home without a briefing says over the chat box, or null for none. */
export function centredLine(state: HomeState): string | null {
  const face = homeFace(state);
  if (face === 'first') {
    return isUpdating(state)
      ? 'Your first briefing is being written.'
      : 'Your first briefing is on its way.';
  }
  if (face === 'quiet') return 'Nothing needs you right now.';
  if (face === 'connect') {
    return 'Connect your mail and calendar and your first briefing is written for you.';
  }
  return null;
}

/** Where Home sends a person to connect something: Connectors, which brings them back here. */
export const CONNECT_HREF = withBack('/preferences/connectors', '/');

/**
 * What Home says over a briefing written with nothing of the person's own
 * in it (what the organization knows had something for them): what
 * connecting would add. Null when something of theirs is connected, and on
 * every other face, where `centredLine` says it or there is nothing to say.
 */
export function connectLine(state: HomeState): string | null {
  if (homeFace(state) !== 'briefing' || !state.briefing?.connect) return null;
  return 'Connect your mail and calendar and your briefing can include them.';
}

/** One is being written, as far as the page knows: the server says so, or the person just asked. */
export function isUpdating(state: HomeState): boolean {
  return state.asked || state.briefing?.updating === true;
}

/** While one is being written the page reads again every few seconds. */
export function shouldPoll(state: HomeState): boolean {
  return (isUpdating(state) || state.redrafting) && !state.leaving;
}

/** "About “the budget”:" with nothing after it asks for nothing yet. */
function isUnfinished(state: HomeState): boolean {
  return (
    state.prefilled !== null &&
    state.prefilled.endsWith(': ') &&
    state.draft.trim() === state.prefilled.trim()
  );
}

/**
 * Why Send is off although there may be something to send, or null when it
 * is not: the box itself keeps it off while it holds neither words nor a
 * file. `model` is the one the chat would run on.
 */
export function sendBlocked(
  state: HomeState,
  model: Pick<ModelOption, 'limitReached'> | null = null
): string | null {
  if (state.leaving) return 'Your message is on its way';
  if (isUnfinished(state)) return 'Say what you would like to do about it';
  return model?.limitReached ?? null;
}

/** How an item on the briefing was marked done, or null while it is open. */
export function doneOf(state: HomeState, item: ItemWords): HomeDone | null {
  return state.briefing?.done.find((entry) => sameWords(entry, item)) ?? null;
}

/**
 * What was marked done on this briefing and is no longer on it, to be put
 * back if it was a slip. What was done on an earlier one is over with.
 */
export function finished(state: HomeState): HomeDone[] {
  const briefing = state.briefing;
  if (!briefing?.document || !briefing.generatedAt) return [];
  const page = briefing.document;
  const writtenAt = new Date(briefing.generatedAt).getTime();
  const shown: ItemWords[] = [
    ...(page.lead ? [{ title: page.lead.title, detail: page.lead.why }] : []),
    ...page.waitingOnYou,
    ...page.waitingOnOthers,
    ...page.goodToKnow,
  ];
  return briefing.done.filter(
    (entry) =>
      new Date(entry.doneAt).getTime() >= writtenAt && !shown.some((item) => sameWords(item, entry))
  );
}

/**
 * Too soon to ask for another by hand: the last one was written within the
 * hour, and the server says when the hour is up (`refreshAt`). The server
 * refuses the request too; this is why Home does not offer it.
 */
function tooSoon(state: HomeState, now: Date): boolean {
  const at = state.briefing?.refreshAt ?? null;
  return at !== null && new Date(at).getTime() > now.getTime();
}

/**
 * A fresh one may be asked for when the briefing is on, none is being
 * written, and the last was not written within the hour.
 */
export function canRefresh(state: HomeState, now: Date): boolean {
  return (
    state.briefing?.enabled === true && !isUpdating(state) && !state.leaving && !tooSoon(state, now)
  );
}

/**
 * Whether Home shows the update button at all. It is there to be pressed,
 * and stays, turning, while the briefing asked for is written. Within the
 * hour of the last one it is not there: nothing to press.
 */
export function refreshOffered(state: HomeState, now: Date): boolean {
  return state.briefing?.enabled === true && (isUpdating(state) || !tooSoon(state, now));
}

/**
 * What Home asks POST /api/chat/chats for: a chat with what was picked
 * under the box, for that chat alone. What was not picked is left out, and
 * the chat starts as any new one does.
 */
export function chatRequest(state: HomeState): {
  toolConfig?: { connectors: string[] };
  llmModelId?: string;
  thinkingEnabled?: true;
} {
  return {
    ...(state.connectors ? { toolConfig: { connectors: state.connectors } } : {}),
    ...(state.modelId ? { llmModelId: state.modelId } : {}),
    ...(state.thinking ? { thinkingEnabled: true } : {}),
  };
}

/**
 * What was picked, for a chat that is already there: a file attached
 * before Send made it, and the picks may have changed since.
 */
export function chatUpdate(state: HomeState): {
  toolConfig: { connectors: string[] } | null;
  llmModelId?: string;
  thinkingEnabled: boolean;
} {
  return {
    toolConfig: state.connectors ? { connectors: state.connectors } : null,
    ...(state.modelId ? { llmModelId: state.modelId } : {}),
    thinkingEnabled: state.thinking,
  };
}

/** The model the chat would run on: the one picked, else the one a new chat starts on. */
export function modelInUse(
  state: HomeState,
  models: Pick<ModelOption, 'id' | 'isDefault'>[],
  preferred: string | null
): string | null {
  return (
    state.modelId ??
    preferred ??
    models.find((model) => model.isDefault)?.id ??
    models[0]?.id ??
    null
  );
}

/**
 * What a send asks for: the words, the files, the bot they are for where
 * one was named, the model Home shows, and the briefing to go with them.
 */
export function sendRequest(
  state: HomeState,
  input: { text: string; attachments: { id: string }[]; agentId?: string },
  modelId: string | null
): {
  text: string;
  attachmentIds: string[];
  llmModelId: string | null;
  agentId?: string;
  briefing: boolean;
} {
  return {
    text: input.text,
    attachmentIds: input.attachments.map((attachment) => attachment.id),
    llmModelId: modelId,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    // Only a briefing with something in it is worth the model's reading.
    briefing: homeFace(state) === 'briefing',
  };
}

/**
 * The zone to save for the person, when the browser knows one and it is
 * not the one saved: the clock they go by when they chose none, and where
 * they are when they did. The zone they chose is another setting, and
 * stays.
 */
export function zoneToSave(state: HomeState, browserZone: string | null): string | null {
  if (!state.briefing || browserZone === state.briefing.seenTimeZone) return null;
  return browserZone;
}

/** The zone the briefing's own words are in: the one it was written in, else the one shown. */
export function writtenZone(briefing: HomeBriefing | null, shownZone: string): string {
  return briefing?.document?.timeZone ?? shownZone;
}

/**
 * What says the briefing's times are not the clock the person now goes by,
 * after they travelled or chose another zone; the next briefing is in the
 * new one. Null when the two clocks agree, whatever the zones are called.
 */
export function zoneLine(briefing: HomeBriefing | null, shownZone: string): string | null {
  if (!briefing?.generatedAt) return null;
  const written = writtenZone(briefing, shownZone);
  const at = new Date(briefing.generatedAt);
  const wall = (timeZone: string) =>
    new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short', timeZone }).format(
      at
    );
  if (wall(written) === wall(shownZone)) return null;
  return `Times in this briefing are ${placeOf(written)} time.`;
}

/**
 * What says the clock Home goes by is not the one where the person is:
 * they chose Los Angeles and are in Tokyo. It says what time it is there,
 * so no time on the page passes for the time now. Null when the clocks
 * agree.
 */
export function awayLine(
  briefing: HomeBriefing | null,
  browserZone: string | null,
  now: Date
): string | null {
  if (!briefing || briefing.followsBrowser) return null;
  const away = zoneElsewhere(briefing.timeZone, browserZone, now);
  if (!away || !briefing.timeZone) return null;
  const there = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: away,
  }).format(now);
  return `Times here are ${placeOf(briefing.timeZone)} time. Where you are it is ${there}.`;
}

/** "Los Angeles", of America/Los_Angeles. */
function placeOf(timeZone: string): string {
  return (timeZone.split('/').pop() ?? timeZone).replaceAll('_', ' ');
}

/** "Your Wednesday, Ada": the day in the person's zone, and their first name when known. */
export function greeting(now: Date, timeZone: string, name: string | null): string {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(now);
  const first = name?.trim().split(/\s+/)[0] ?? '';
  // An email address or a subject id is no way to greet anyone.
  return first && !/[@|:]/.test(first) ? `Your ${day}, ${first}` : `Your ${day}`;
}

/** The day is only worth drawing when the briefing was written today, where the person is. */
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

/** "Updated 7:30 AM. Next at 1:00 PM." — with a day when it was not written today. */
export function updatedLine(state: HomeState, now: Date, timeZone: string): string {
  const briefing = state.briefing;
  if (!briefing) return '';
  if (isUpdating(state) || state.redrafting) return 'Updating…';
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

/** What stands above the briefing when the last attempt wrote none; null when all is well. */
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

/** How much of a figure's bar is filled: the part that needs the person, of the whole. */
export function figureShare(figure: { total: number; part: number | null }): number {
  if (figure.part === null || figure.total <= 0) return 0;
  return Math.max(0, Math.min(1, figure.part / figure.total));
}

/** The server's refusal words, or the plain ones given. */
export function refusalWords(body: unknown, otherwise: string): string {
  const record = recordOrNull(body);
  const message = record?.message ?? record?.error;
  return typeof message === 'string' ? message : otherwise;
}
