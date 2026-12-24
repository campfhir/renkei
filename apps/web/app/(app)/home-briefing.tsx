'use client';

/**
 * Home: the person's briefing, with the chat box docked under it.
 *
 * The briefing is what the agents worker last wrote for them (GET
 * /api/briefing), drawn by what matters: the one thing to do first, what
 * is waiting on them, what they are waiting on, their day, a figure or
 * two, and the rest. Nothing on it says where anything came from. What
 * waits on their OK is said in a line, with a way to it in Notifications.
 *
 * The chat box is the chat's own composer (chat/_components/composer.tsx)
 * on a chat not yet begun: files, prompts, dictation and bots are there as
 * in a chat, and what is picked under it is for the chat it starts. That
 * chat is made by Send, or by the first file attached. Sending pushes the briefing away, makes a
 * chat, sends the message with the briefing for the model to read, and
 * opens the chat's own page, where the reply is already on its way: from
 * there on it is an ordinary chat. A person with nothing connected for a
 * briefing to read is told so, with a way to Connectors: the one place
 * Home names what it reads from. With no briefing to show (turned off,
 * none written yet, or nothing in the latest), the chat box is all of
 * Home and sits in the middle of the page; a send takes it to the bottom
 * on its way to the chat.
 *
 * What the screen decides is home.model.ts.
 */

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, IconButton, Notice, buttonClass, cardClass, chipClass } from '@renkei/ui';
import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import ItemActions from './home-item-actions';
import HomeListen from './home-listen';
import Composer, { type ComposerSubmit } from './chat/_components/composer';
import ModelSelect from './chat/_components/model-select';
import ToolsDialog from './chat/_components/tools-dialog';
import { triggerCount } from './chat/_components/tools-dialog.model';
import { useBriefingVoice } from './use-briefing-voice';
import CoachTarget from '@/components/coach-marks/anchor';
import { CoachAnchorContext } from '@/components/coach-marks/context';
import { connectedArrival } from '@/components/connected-notice';
import { Icon, ICONS } from '@/components/icons';
import { Skeleton, SkeletonText } from '@/components/skeleton';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { signInUrl } from '@/lib/sign-in-url';
import type { ModelOption } from '@/lib/chat/views';
import { chatClient } from '@/lib/chat/client';
import type { VoiceAvailability } from '@/lib/voice/availability';
import { getEchoCancellation, getMicrophone } from '@/lib/voice/device-settings';
import { readyLine } from '@/lib/notifications/needs-you';
import DayBlocks from './day-blocks';
import {
  awayLine,
  canRefresh,
  doneOf,
  finished,
  refreshOffered,
  chatRequest,
  chatUpdate,
  modelInUse,
  dayShown,
  centredLine,
  connectLine,
  CONNECT_HREF,
  composerPlace,
  suggestionsShown,
  figureShare,
  greeting,
  homeFace,
  homeColumns,
  columnsThatFit,
  figuresInOrder,
  homeReducer,
  initHome,
  isUpdating,
  notice,
  readAloudOffer,
  sendBlocked,
  sendRequest,
  shouldPoll,
  updatedLine,
  waitingOnHome,
  writtenZone,
  zoneLine,
  zoneToSave,
  type HomeBriefing,
  type HomeDocument,
  type HomeDone,
  type HomeItem,
  type HomeColumn,
  type HomePart,
  type HomeState,
  type ItemWords,
} from './home.model';

/** How often Home reads again while a briefing is being written. */
const POLL_MS = 4_000;
/** How long Home waits on a redraft: it is one model call. */
const REDRAFT_MS = 120_000;

function browserZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** A line of the briefing: a link where a tool gave one, plain words where not. */
function ItemTitle({ item }: { item: HomeItem }) {
  if (!item.url) return <span className="font-medium">{item.title}</span>;
  return (
    <a
      href={item.url}
      target="_blank"
      rel="noreferrer"
      className="font-medium text-blue-700 hover:underline dark:text-blue-300"
    >
      {item.title}
    </a>
  );
}

/** What a press on an item does. */
interface ItemPresses {
  onDone: (item: ItemWords) => void;
  onPutBack: (done: HomeDone) => void;
  onFollowUp: (title: string, ask: string | null) => void;
}

function ItemList({
  heading,
  items,
  state,
  presses,
}: {
  heading: string;
  items: HomeItem[];
  state: HomeState;
  presses: ItemPresses;
}) {
  if (items.length === 0) return null;
  const id = `home-${heading.toLowerCase().replace(/\s+/g, '-')}`;
  return (
    <section aria-labelledby={id} className={cardClass()}>
      <h2 id={id} className="text-sm font-semibold text-gray-600 dark:text-gray-400">
        {heading}
      </h2>
      <ul className="mt-3 space-y-3">
        {items.map((item) => (
          <li key={`${item.title}|${item.detail ?? ''}`} className="flex items-start gap-3">
            <div
              className={`min-w-0 flex-1 ${doneOf(state, item) ? 'line-through opacity-60' : ''}`}
            >
              <ItemTitle item={item} />
              {item.detail ? (
                <span className="block text-sm text-gray-600 dark:text-gray-400">
                  {item.detail}
                </span>
              ) : null}
            </div>
            <ItemActions item={item} done={doneOf(state, item)} {...presses} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What was marked done on this briefing and has left it: out of the way, and there to put back. */
function Finished({ done, onPutBack }: { done: HomeDone[]; onPutBack: ItemPresses['onPutBack'] }) {
  if (done.length === 0) return null;
  return (
    <details className="px-1 text-sm text-gray-600 dark:text-gray-400">
      <summary className="cursor-pointer">Done ({done.length})</summary>
      <ul className="mt-2 space-y-1">
        {done.map((entry) => (
          <li key={entry.id ?? entry.title} className="flex items-center justify-between gap-3">
            <span className="min-w-0 break-words line-through">{entry.title}</span>
            <Button
              variant="quiet"
              size="sm"
              disabled={entry.id === null}
              aria-label={`Put back “${entry.title}”`}
              onClick={() => onPutBack(entry)}
            >
              Put back
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Where the cards waiting on the person's OK live. */
const NEEDS_YOU_HREF = '/notifications#needs-you';

/**
 * What is waiting on the person's OK, on the briefing: the first few by
 * name and a way to them. The cards themselves, with what each would do
 * and the buttons that decide it, are in Notifications.
 */
function ReadyForOk({ count, ready }: { count: number; ready: { shown: string[]; more: number } }) {
  return (
    <section
      aria-labelledby="home-ready"
      className="rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900/60 dark:bg-amber-950/30"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="home-ready" className="font-semibold text-amber-950 dark:text-amber-100">
          {readyLine(count)}
        </h2>
        <Link href={NEEDS_YOU_HREF} className={buttonClass('secondary', 'sm')}>
          Review
        </Link>
      </div>
      <ul className="mt-3 space-y-1.5 text-sm text-amber-950 dark:text-amber-100">
        {ready.shown.map((title, index) => (
          <li key={`${index}|${title}`} className="flex gap-2">
            <span
              aria-hidden="true"
              className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
            />
            <span className="min-w-0 break-words">{title}</span>
          </li>
        ))}
        {ready.more > 0 ? (
          <li className="pl-3.5 text-amber-800 dark:text-amber-300">and {ready.more} more</li>
        ) : null}
      </ul>
    </section>
  );
}

/** How wide each column is, beside another. One by itself takes the page. */
const COLUMN_WIDTH: Record<HomeColumn['kind'], string> = {
  main: 'minmax(0,3fr)',
  middle: 'minmax(0,2fr)',
  side: 'minmax(20rem,1.25fr)',
};

/** How many columns there is room for, measured before the briefing is painted. */
function useColumns() {
  const page = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<1 | 2 | 3>(1);
  useLayoutEffect(() => {
    const element = page.current;
    if (!element) return;
    const measure = () => setFit(columnsThatFit(window.innerWidth, element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { page, fit };
}

function Briefing({
  briefing,
  ready,
  activeHours,
  timeZone,
  showDay,
  state,
  presses,
}: {
  briefing: HomeDocument;
  state: HomeState;
  presses: ItemPresses;
  /** The day is only drawn when the briefing was written today. */
  showDay: boolean;
  /** What is waiting on the person's OK, drawn under the lead. */
  ready: React.ReactNode;
  activeHours: { from: number; to: number };
  timeZone: string;
}) {
  const { lead } = briefing;
  const leadWords = lead ? { ...lead, detail: lead.why } : null;
  const leadDone = leadWords ? doneOf(state, leadWords) : null;
  const done = finished(state);
  const { page, fit } = useColumns();
  const has = new Set<HomePart>([
    ...(lead || ready ? (['lead'] as const) : []),
    ...(briefing.waitingOnYou.length > 0 ? (['waitingOnYou'] as const) : []),
    ...(briefing.waitingOnOthers.length > 0 ? (['waitingOnOthers'] as const) : []),
    ...(showDay && briefing.day.length > 0 ? (['day'] as const) : []),
    ...(briefing.figures.length > 0 ? (['figures'] as const) : []),
    ...(briefing.goodToKnow.length > 0 ? (['goodToKnow'] as const) : []),
    ...(done.length > 0 ? (['done'] as const) : []),
  ]);
  const columns = homeColumns(fit, has);
  const parts: Record<HomePart, React.ReactNode> = {
    lead: (
      <>
        {lead ? (
          <section
            aria-labelledby="home-lead"
            className="rounded-2xl bg-blue-950 p-6 text-white sm:p-8 dark:bg-blue-900/60"
          >
            <p className="text-xs font-semibold tracking-widest text-blue-200 uppercase">
              The one thing
            </p>
            <div className={leadDone ? 'line-through opacity-60' : ''}>
              <h2
                id="home-lead"
                className="mt-3 text-2xl leading-tight font-bold tracking-tight sm:text-3xl"
              >
                {lead.title}
              </h2>
              <p className="mt-3 text-base leading-relaxed text-blue-100">{lead.why}</p>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {lead.url ? (
                <a
                  href={lead.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 items-center rounded-lg bg-white px-4 text-sm font-semibold text-blue-950 hover:bg-blue-50"
                >
                  Open it
                </a>
              ) : null}
              {leadWords ? (
                <ItemActions item={leadWords} done={leadDone} prominent {...presses} />
              ) : null}
            </div>
          </section>
        ) : null}
        {ready}
      </>
    ),
    waitingOnYou: (
      <ItemList
        heading="Waiting on you"
        items={briefing.waitingOnYou}
        state={state}
        presses={presses}
      />
    ),
    waitingOnOthers: (
      <ItemList
        heading="You are waiting on"
        items={briefing.waitingOnOthers}
        state={state}
        presses={presses}
      />
    ),
    done: <Finished done={done} onPutBack={presses.onPutBack} />,
    day: <DayBlocks events={briefing.day} activeHours={activeHours} timeZone={timeZone} />,
    goodToKnow: (
      <ItemList
        heading="Good to know"
        items={briefing.goodToKnow}
        state={state}
        presses={presses}
      />
    ),
    figures: figuresInOrder(briefing.figures).map((figure) => (
      <section key={figure.label} aria-label={figure.label} className={cardClass()}>
        <p className="text-sm font-semibold text-gray-600 dark:text-gray-400">{figure.label}</p>
        <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums">{figure.total}</p>
        {figure.part !== null && figure.partLabel ? (
          <>
            <div
              aria-hidden="true"
              className="mt-3 h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800"
            >
              <div
                className="h-full rounded-full bg-blue-600 dark:bg-blue-400"
                style={{ width: `${figureShare(figure) * 100}%` }}
              />
            </div>
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              {figure.part} {figure.partLabel}
            </p>
          </>
        ) : null}
      </section>
    )),
  };
  return (
    <div
      ref={page}
      className="grid items-start gap-5"
      style={{
        gridTemplateColumns:
          columns.length > 1
            ? columns.map(({ kind }) => COLUMN_WIDTH[kind]).join(' ')
            : 'minmax(0,1fr)',
      }}
    >
      {columns.map((column) => (
        <div key={column.kind} className="min-w-0 space-y-5">
          {column.parts.map((part) => (
            <React.Fragment key={part}>{parts[part]}</React.Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function HomeBriefing({
  name,
  waiting,
  voice,
  models,
  preferredModelId,
  uploads,
  massUploadThreshold,
}: {
  /** How the person is named, for the greeting. */
  name: string | null;
  /** The cards waiting on the person's OK, by title, newest first: Home says so and links to them. */
  waiting: string[];
  /** How the person has voice set up; null where the organization has none. */
  voice: VoiceAvailability | null;
  /** The models a chat may run on. */
  models: ModelOption[];
  /** The one the person's new chats start on, where they chose one. */
  preferredModelId: string | null;
  /** Files can be attached: the organization has storage for them. */
  uploads: boolean;
  /** More files than this at once is asked about first. */
  massUploadThreshold: number;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(homeReducer, initHome);
  const [toolsOpen, setToolsOpen] = useState(false);
  const zone = useRef<string | null>(null);
  const zoneSaved = useRef(false);
  const page = useRef<HTMLDivElement | null>(null);
  // Read from this device's own settings; nothing on the page shows them.
  const [echoCancellation] = useState(getEchoCancellation);
  const [microphone] = useState(getMicrophone);

  const speaker = useBriefingVoice(voice, {
    state: (speaking) => dispatch({ type: 'speaker', state: speaking }),
    failed: (problem) => dispatch({ type: 'listenFailed', problem }),
  });

  const read = useCallback(async () => {
    const { data } = await getJson<HomeBriefing>('/api/briefing');
    dispatch(data ? { type: 'read', briefing: data } : { type: 'readFailed' });
  }, []);

  useEffect(() => {
    zone.current = browserZone();
    // Back from connecting something a briefing reads: one is on its way.
    const connected = connectedArrival();
    if (connected !== null && connected in CONNECTOR_SUMMARIES) dispatch({ type: 'connected' });
    void read();
  }, [read]);

  // While one is being written, read again until it is in.
  const polling = shouldPoll(state);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void read(), POLL_MS);
    return () => clearInterval(timer);
  }, [polling, read]);

  useEffect(() => {
    if (!state.redrafting) return;
    const timer = setTimeout(() => dispatch({ type: 'redraftOverdue' }), REDRAFT_MS);
    return () => clearTimeout(timer);
  }, [state.redrafting]);

  // Home tells the briefing where the person is, so "07:30" is their 07:30, and
  // reads again: the next one is then due by the new clock.
  const toSave = zoneToSave(state, zone.current);
  useEffect(() => {
    if (!toSave || zoneSaved.current) return;
    zoneSaved.current = true;
    void sendJsonFull('/api/preferences', 'PATCH', { briefing: { timeZone: toSave } }).then(
      ({ error }) => (error ? undefined : read())
    );
  }, [toSave, read]);

  async function markDone({ title, detail }: ItemWords) {
    const item = { title, detail };
    dispatch({ type: 'doneMarked', item, at: new Date().toISOString() });
    const { data, error } = await sendJsonFull<{ id: string }>('/api/briefing/done', 'POST', item);
    if (data?.id && !error) dispatch({ type: 'doneSaved', item, id: data.id });
    else dispatch({ type: 'doneFailed', item, problem: error ?? 'That could not be marked done.' });
  }

  async function putBack(done: HomeDone) {
    if (!done.id) return;
    dispatch({ type: 'putBack', id: done.id });
    const { error, status } = await sendJsonFull(`/api/briefing/done/${done.id}`, 'DELETE');
    // Already put back, in another window: that is what was asked for.
    if (error && status !== 404) dispatch({ type: 'putBackFailed', done, problem: error });
  }

  function followUp(title: string, ask: string | null) {
    dispatch({ type: 'followedUp', title, ask });
  }

  async function refresh() {
    dispatch({ type: 'refreshAsked' });
    const { error } = await sendJsonFull('/api/briefing/refresh', 'POST');
    if (error) dispatch({ type: 'refreshFailed', problem: error });
    else void read();
  }

  /** Into a voice conversation that reads the briefing, then listens. */
  async function talk() {
    const handOver = speaker.talk();
    dispatch({ type: 'sendStarted' });
    const chat = await sendJsonFull<{ chatId: string }>(
      '/api/chat/chats',
      'POST',
      chatRequest(state)
    );
    if (!chat.data?.chatId) {
      dispatch({
        type: 'sendFailed',
        problem: chat.error ?? 'The conversation could not be started.',
      });
      return;
    }
    handOver(chat.data.chatId);
    router.push(`/chat/${chat.data.chatId}`);
  }

  // The chat the box writes in, once a file or a send has made it.
  const started = useRef<Promise<{ chatId: string | null; error: string | null }> | null>(null);
  const picks = useRef(chatRequest(state));
  picks.current = chatRequest(state);
  const openChat = useCallback(() => {
    started.current ??= chatClient.createChat(picks.current).then(({ data, error }) => {
      const chatId = data?.chatId ?? null;
      // Not made: the next file or send tries again.
      if (!chatId) started.current = null;
      return { chatId, error };
    });
    return started.current;
  }, []);
  const startChat = useCallback(async () => (await openChat()).chatId, [openChat]);

  // A chat made for a file nobody sent goes when Home does.
  const sent = useRef(false);
  useEffect(
    () => () => {
      if (sent.current) return;
      void started.current?.then(({ chatId }) => {
        if (chatId) void chatClient.deleteChat(chatId);
      });
    },
    []
  );

  async function send(input: ComposerSubmit): Promise<boolean> {
    speaker.stop();
    dispatch({ type: 'sendStarted' });
    const alreadyThere = started.current !== null;
    const { chatId, error } = await openChat();
    if (!chatId) {
      dispatch({ type: 'sendFailed', problem: error ?? 'The chat could not be started.' });
      return false;
    }
    const picked = alreadyThere ? await chatClient.updateChat(chatId, chatUpdate(state)) : null;
    const problem =
      picked?.error ??
      (await chatClient.sendTurn(chatId, sendRequest(state, input, modelId))).error;
    if (problem) {
      dispatch({ type: 'sendFailed', problem });
      return false;
    }
    sent.current = true;
    router.push(`/chat/${chatId}`);
    return true;
  }

  const onText = useCallback((text: string) => dispatch({ type: 'typed', text }), []);

  const face = homeFace(state);
  const now = new Date();
  const shownZone = state.briefing?.timeZone ?? zone.current ?? 'UTC';
  const inZone = writtenZone(state.briefing, shownZone);
  const away = awayLine(state.briefing, zone.current, now);
  const elsewhere = away ?? zoneLine(state.briefing, shownZone);
  const said = notice(state);
  const written = state.briefing?.document ?? null;
  const centred = composerPlace(state) === 'centre';
  const suggestions = suggestionsShown(state);
  const ready = waitingOnHome(waiting);
  const line = centredLine(state);
  const connect = connectLine(state);
  const aloud = voice ? readAloudOffer(state) : null;
  const modelId = modelInUse(state, models, preferredModelId);

  const warning = said ? (
    <Notice tone="warning" className="flex flex-wrap items-center justify-between gap-2 text-left">
      <span>{said.words}</span>
      {said.signIn ? (
        <Link href={signInUrl('/')} className="font-medium underline">
          Sign in again
        </Link>
      ) : null}
    </Notice>
  ) : null;

  return (
    <div
      ref={page}
      data-full-width
      className="relative -mb-6 flex min-h-[calc(100dvh-5rem)] flex-col"
    >
      <div
        aria-hidden={state.leaving}
        className={`flex-1 motion-safe:transition motion-safe:duration-200 motion-safe:ease-in ${
          centred ? 'flex flex-col justify-end' : ''
        } ${state.leaving ? 'pointer-events-none -translate-y-6 opacity-0' : ''}`}
      >
        {face === 'loading' ? (
          <div className="space-y-5" role="status" aria-label="Loading your briefing">
            <Skeleton className="h-9 w-72" />
            <Skeleton className="h-44 w-full rounded-2xl" />
            <SkeletonText lines={3} />
          </div>
        ) : null}

        {face !== 'loading' && centred ? (
          <div className="mx-auto w-full max-w-3xl space-y-3 text-center">
            <CoachTarget name="home-feed">
              <h1 className="text-3xl font-bold tracking-tight">
                {face === 'chat' ? 'What can I help with?' : greeting(now, shownZone, name)}
              </h1>
            </CoachTarget>
            {line ? (
              <p className="flex flex-wrap items-center justify-center gap-x-2 text-gray-600 dark:text-gray-400">
                <span aria-live="polite">{line}</span>
                {face === 'first' && !isUpdating(state) ? (
                  <Button
                    variant="quiet"
                    size="sm"
                    disabled={!canRefresh(state, now)}
                    onClick={() => void refresh()}
                  >
                    Write it now
                  </Button>
                ) : null}
              </p>
            ) : null}
            {face === 'connect' ? (
              <p>
                <Link href={CONNECT_HREF} className={buttonClass('primary', 'lg')}>
                  Connect something
                </Link>
              </p>
            ) : null}
            {warning}
            {ready ? (
              <p>
                <Link href={NEEDS_YOU_HREF} className={chipClass()}>
                  {readyLine(waiting.length)}
                  <Icon path={ICONS.chevron} className="ml-1 inline h-3.5 w-3.5" />
                </Link>
              </p>
            ) : null}
          </div>
        ) : null}

        {face !== 'loading' && !centred ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <CoachTarget name="home-feed">
                <h1 className="text-3xl font-bold tracking-tight">
                  {face === 'chat' ? 'What can I help with?' : greeting(now, shownZone, name)}
                </h1>
              </CoachTarget>
              {face === 'chat' ? null : (
                <div className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
                  <span aria-live="polite">{line ?? updatedLine(state, now, shownZone)}</span>
                  {/* Not there within the hour of the last one written: `refreshOffered`. */}
                  {refreshOffered(state, now) ? (
                    <IconButton
                      label="Update my briefing now"
                      size="sm"
                      disabled={!canRefresh(state, now)}
                      onClick={() => void refresh()}
                    >
                      <Icon
                        path={ICONS.refresh}
                        className={`h-4 w-4 ${isUpdating(state) ? 'motion-safe:animate-spin' : ''}`}
                      />
                    </IconButton>
                  ) : null}
                </div>
              )}
            </div>
            {aloud ? (
              <HomeListen
                ready={aloud.ready}
                listening={state.listening}
                onListen={() => {
                  dispatch({ type: 'listenAsked' });
                  void speaker.listen();
                }}
                onPause={speaker.pause}
                onResume={speaker.resume}
                onStop={speaker.stop}
                onTalk={() => void talk()}
              />
            ) : null}
            {warning}
            {connect ? (
              <Notice className="flex flex-wrap items-center justify-between gap-2">
                <span>{connect}</span>
                <Link href={CONNECT_HREF} className="font-medium underline">
                  Connect something
                </Link>
              </Notice>
            ) : null}
            {face === 'briefing' && elsewhere ? (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {elsewhere}{' '}
                {away ? (
                  <Link href="/preferences/time-zone" className="font-medium underline">
                    Change time zone
                  </Link>
                ) : null}
              </p>
            ) : null}
            {face === 'briefing' && written ? (
              <Briefing
                briefing={written}
                state={state}
                presses={{
                  onDone: (item) => void markDone(item),
                  onPutBack: (done) => void putBack(done),
                  onFollowUp: followUp,
                }}
                ready={ready ? <ReadyForOk count={waiting.length} ready={ready} /> : null}
                activeHours={state.briefing?.activeHours ?? { from: 480, to: 1200 }}
                timeZone={inZone}
                showDay={dayShown(state.briefing, now, inZone)}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {/*
        Docked, the box and the suggestions over it stand on the page's own
        colour, solid, with a line over them: what scrolls behind does not
        show through. In the middle of the page there is nothing behind it.
      */}
      <div
        className={
          centred
            ? 'mt-6 pb-4'
            : 'sticky bottom-0 z-10 -mx-4 mt-6 border-t border-gray-200 bg-gray-50 px-4 pt-3 pb-4 sm:-mx-6 sm:px-6 dark:border-gray-800 dark:bg-black'
        }
        onFocus={() => dispatch({ type: 'boxEntered' })}
        onBlur={(event) => {
          // Moving between the box, a suggestion and Send is not leaving.
          if (!event.currentTarget.contains(event.relatedTarget)) dispatch({ type: 'boxLeft' });
        }}
      >
        <div className="mx-auto w-full max-w-3xl">
          {state.problem ? (
            <Notice tone="error" className="mb-2">
              {state.problem}
            </Notice>
          ) : null}
          {/*
            On a phone the suggestions wait until the person is in the box
            (`suggestionsShown`). A press on one keeps the box's focus, so
            the keyboard stays up and the words land where the caret is.
          */}
          {written && suggestions !== 'never' ? (
            <div
              className={`mb-2 flex-wrap gap-2 ${suggestions === 'always' ? 'flex' : 'hidden sm:flex'}`}
              aria-label="Things to ask"
            >
              {written.prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => dispatch({ type: 'suggested', text: prompt })}
                  className={`${chipClass()} max-w-full`}
                >
                  <span className="block truncate">{prompt}</span>
                </button>
              ))}
            </div>
          ) : null}
          {/* The chat tour is the chat page's: its marks do not come here. */}
          <CoachAnchorContext.Provider value={null}>
            <Composer
              frame="card"
              chatId={null}
              startChat={startChat}
              disabled={false}
              sendBlocked={sendBlocked(
                state,
                models.find((model) => model.id === modelId)
              )}
              running={false}
              queue={[]}
              onRemoveQueued={() => {}}
              onClearQueue={() => {}}
              uploads={uploads}
              dropZone={page}
              massUploadThreshold={massUploadThreshold}
              onSubmit={send}
              onCompact={null}
              onStop={async () => {}}
              editing={null}
              onCancelEdit={() => {}}
              filled={state.filled}
              onText={onText}
              idlePlaceholder={
                face === 'briefing' ? 'Ask about your day, or anything else' : 'Ask anything'
              }
              agents={{ spaceId: null, addressRequest: null }}
              tools={{
                count: triggerCount(state.connectors),
                onOpen: () => setToolsOpen(true),
              }}
              modelControl={
                models.length > 0 ? (
                  <ModelSelect
                    models={models}
                    value={modelId}
                    onChange={(id) => dispatch({ type: 'modelPicked', modelId: id })}
                    thinking={state.thinking}
                    onThinking={(on) => dispatch({ type: 'thinkingSet', on })}
                    hasHistory={false}
                  />
                ) : null
              }
              dictation={
                voice
                  ? {
                      locale: voice.prefs.locale ?? voice.defaultLocale,
                      detectLanguage: voice.prefs.detectLanguage,
                      onStart: speaker.stop,
                      onHeard: () => {},
                      accent: voice.prefs.userAccent,
                      echoCancellation,
                      microphone,
                    }
                  : null
              }
            />
          </CoachAnchorContext.Provider>
        </div>
      </div>
      <ToolsDialog
        selected={state.connectors}
        onChange={(connectors) => dispatch({ type: 'toolsPicked', connectors })}
        open={toolsOpen}
        onOpenChange={setToolsOpen}
        trigger={false}
      />
      {/* What holds the box in the middle; a send lets it go, and the box settles at the bottom. */}
      <div
        aria-hidden="true"
        className="motion-safe:transition-[flex-grow] motion-safe:duration-300 motion-safe:ease-in-out"
        style={{ flexGrow: centred && !state.leaving ? 1 : 0 }}
      />
    </div>
  );
}
