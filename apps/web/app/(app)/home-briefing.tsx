'use client';

/**
 * Home: the person's briefing, with the chat box docked under it.
 *
 * The briefing is what the agents worker last wrote for them (GET
 * /api/briefing), drawn by what matters: the one thing to do first, what
 * is waiting on them, what they are waiting on, their day, a figure or
 * two, and the rest. Nothing on it says where anything came from.
 *
 * The chat box starts a chat. Sending pushes the briefing away, makes a
 * chat, sends the message with the briefing for the model to read, and
 * opens the chat's own page, where the reply is already on its way: from
 * there on it is an ordinary chat. With the briefing turned off, the chat
 * box is all of Home.
 *
 * What the screen decides is home.model.ts.
 */

import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, IconButton, Notice, cardClass, chipClass } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import { Skeleton, SkeletonText } from '@/components/skeleton';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { signInUrl } from '@/lib/sign-in-url';
import {
  canRefresh,
  canSend,
  eventTime,
  figureShare,
  greeting,
  homeFace,
  homeReducer,
  initHome,
  isUpdating,
  notice,
  sendRequest,
  shouldPoll,
  updatedLine,
  zoneToSave,
  type HomeBriefing,
  type HomeDocument,
  type HomeItem,
} from './home.model';

/** How often Home reads again while a briefing is being written. */
const POLL_MS = 4_000;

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

function ItemList({ heading, items }: { heading: string; items: HomeItem[] }) {
  if (items.length === 0) return null;
  const id = `home-${heading.toLowerCase().replace(/\s+/g, '-')}`;
  return (
    <section aria-labelledby={id} className={cardClass()}>
      <h2 id={id} className="text-sm font-semibold text-gray-600 dark:text-gray-400">
        {heading}
      </h2>
      <ul className="mt-3 space-y-3">
        {items.map((item) => (
          <li key={`${item.title}|${item.detail ?? ''}`}>
            <ItemTitle item={item} />
            {item.detail ? (
              <span className="block text-sm text-gray-600 dark:text-gray-400">{item.detail}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Briefing({ briefing }: { briefing: HomeDocument }) {
  const { lead } = briefing;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-5">
        {lead ? (
          <section
            aria-labelledby="home-lead"
            className="rounded-2xl bg-blue-950 p-6 text-white sm:p-8 dark:bg-blue-900/60"
          >
            <p className="text-xs font-semibold tracking-widest text-blue-200 uppercase">
              The one thing
            </p>
            <h2
              id="home-lead"
              className="mt-3 text-2xl leading-tight font-bold tracking-tight sm:text-3xl"
            >
              {lead.title}
            </h2>
            <p className="mt-3 text-base leading-relaxed text-blue-100">{lead.why}</p>
            {lead.url ? (
              <a
                href={lead.url}
                target="_blank"
                rel="noreferrer"
                className="mt-5 inline-flex min-h-11 items-center rounded-lg bg-white px-4 text-sm font-semibold text-blue-950 hover:bg-blue-50"
              >
                Open it
              </a>
            ) : null}
          </section>
        ) : null}
        <ItemList heading="Waiting on you" items={briefing.waitingOnYou} />
        <ItemList heading="You are waiting on" items={briefing.waitingOnOthers} />
      </div>

      <div className="min-w-0 space-y-5">
        {briefing.day.length > 0 ? (
          <section aria-labelledby="home-day" className={cardClass()}>
            <h2 id="home-day" className="text-sm font-semibold text-gray-600 dark:text-gray-400">
              Your day
            </h2>
            <ol className="mt-3 space-y-3">
              {briefing.day.map((event) => (
                <li key={`${event.start}|${event.title}`} className="flex gap-3">
                  <span className="w-24 shrink-0 text-sm text-gray-600 tabular-nums dark:text-gray-400">
                    {eventTime(event)}
                  </span>
                  <span className="min-w-0 font-medium">{event.title}</span>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
        {briefing.figures.map((figure) => (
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
        ))}
        <ItemList heading="Good to know" items={briefing.goodToKnow} />
      </div>
    </div>
  );
}

export default function HomeBriefing({
  name,
  children,
}: {
  /** How the person is named, for the greeting. */
  name: string | null;
  /** What sits under the briefing, above the chat box. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(homeReducer, initHome);
  const zone = useRef<string | null>(null);
  const zoneSaved = useRef(false);

  const read = useCallback(async () => {
    const { data } = await getJson<HomeBriefing>('/api/briefing');
    dispatch(data ? { type: 'read', briefing: data } : { type: 'readFailed' });
  }, []);

  useEffect(() => {
    zone.current = browserZone();
    void read();
  }, [read]);

  // While one is being written, read again until it is in.
  const polling = shouldPoll(state);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void read(), POLL_MS);
    return () => clearInterval(timer);
  }, [polling, read]);

  // A first visit tells the briefing where the person is, so "07:30" is their 07:30.
  const toSave = zoneToSave(state, zone.current);
  useEffect(() => {
    if (!toSave || zoneSaved.current) return;
    zoneSaved.current = true;
    void sendJsonFull('/api/preferences', 'PATCH', { briefing: { timeZone: toSave } });
  }, [toSave]);

  async function refresh() {
    dispatch({ type: 'refreshAsked' });
    const { error } = await sendJsonFull('/api/briefing/refresh', 'POST');
    if (error) dispatch({ type: 'refreshFailed', problem: error });
    else void read();
  }

  async function send() {
    if (!canSend(state)) return;
    const request = sendRequest(state, zone.current);
    dispatch({ type: 'sendStarted' });
    const chat = await sendJsonFull<{ chatId: string }>('/api/chat/chats', 'POST', {});
    if (!chat.data?.chatId) {
      dispatch({ type: 'sendFailed', problem: chat.error ?? 'The chat could not be started.' });
      return;
    }
    const turn = await sendJsonFull(`/api/chat/chats/${chat.data.chatId}/turns`, 'POST', request);
    if (turn.error) {
      dispatch({ type: 'sendFailed', problem: turn.error });
      return;
    }
    router.push(`/chat/${chat.data.chatId}`);
  }

  const face = homeFace(state);
  const now = new Date();
  const shownZone = state.briefing?.timeZone ?? zone.current ?? 'UTC';
  const said = notice(state);
  const written = state.briefing?.document ?? null;

  return (
    <div className="-mb-6 flex min-h-[calc(100dvh-5rem)] flex-col">
      <div
        aria-hidden={state.leaving}
        className={`flex-1 motion-safe:transition motion-safe:duration-200 motion-safe:ease-in ${
          state.leaving ? 'pointer-events-none -translate-y-6 opacity-0' : ''
        }`}
      >
        {face === 'loading' ? (
          <div className="space-y-5" role="status" aria-label="Loading your briefing">
            <Skeleton className="h-9 w-72" />
            <Skeleton className="h-44 w-full rounded-2xl" />
            <SkeletonText lines={3} />
          </div>
        ) : null}

        {face === 'chat' ? (
          <div className="flex h-full min-h-[40dvh] flex-col items-center justify-center text-center">
            <h1 className="text-3xl font-bold tracking-tight">What can I help with?</h1>
          </div>
        ) : null}

        {face === 'first' || face === 'quiet' || face === 'briefing' ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <h1 className="text-3xl font-bold tracking-tight">
                {greeting(now, shownZone, name)}
              </h1>
              <div className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
                <span aria-live="polite">{updatedLine(state, now, shownZone)}</span>
                <IconButton
                  label="Update my briefing now"
                  size="sm"
                  disabled={!canRefresh(state)}
                  onClick={() => void refresh()}
                >
                  <Icon
                    path={ICONS.loop}
                    className={`h-4 w-4 ${isUpdating(state) ? 'motion-safe:animate-spin' : ''}`}
                  />
                </IconButton>
              </div>
            </div>

            {said ? (
              <Notice tone="warning" className="flex flex-wrap items-center justify-between gap-2">
                <span>{said.words}</span>
                {said.signIn ? (
                  <Link href={signInUrl('/')} className="font-medium underline">
                    Sign in again
                  </Link>
                ) : null}
              </Notice>
            ) : null}

            {face === 'first' ? (
              <section className={`${cardClass()} text-center`}>
                <h2 className="text-lg font-semibold">
                  {isUpdating(state)
                    ? 'Your first briefing is being written'
                    : 'Your first briefing is on its way'}
                </h2>
                <p className="mx-auto mt-1 max-w-prose text-sm text-gray-600 dark:text-gray-400">
                  Twice a day, what needs you is read and put together here. You can ask for one
                  now, or just start with a question below.
                </p>
                <Button
                  className="mt-4"
                  disabled={!canRefresh(state)}
                  onClick={() => void refresh()}
                >
                  {isUpdating(state) ? 'Writing…' : 'Write it now'}
                </Button>
              </section>
            ) : null}

            {face === 'quiet' ? (
              <section className={`${cardClass()} text-center`}>
                <h2 className="text-lg font-semibold">Nothing needs you right now</h2>
                <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
                  Nothing new has come in since your last briefing.
                </p>
              </section>
            ) : null}

            {face === 'briefing' && written ? <Briefing briefing={written} /> : null}
          </div>
        ) : null}

        {children ? <div className="mx-auto mt-10 max-w-3xl">{children}</div> : null}
      </div>

      {/* Docked: the page's own colour behind it, so what scrolls under does not show through. */}
      <form
        className="sticky bottom-0 z-10 -mx-4 mt-6 bg-gradient-to-t from-gray-50 from-70% to-transparent px-4 pt-6 pb-4 sm:-mx-6 sm:px-6 dark:from-black"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <div className="mx-auto w-full max-w-3xl">
          {state.problem ? (
            <Notice tone="error" className="mb-2">
              {state.problem}
            </Notice>
          ) : null}
          {face === 'briefing' && written && written.prompts.length > 0 && !state.draft ? (
            <div className="mb-2 flex flex-wrap gap-2" aria-label="Things to ask">
              {written.prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => dispatch({ type: 'suggested', text: prompt })}
                  className={chipClass()}
                >
                  {prompt}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex items-end gap-2 rounded-2xl border border-gray-300 bg-white p-2 shadow-lg focus-within:border-blue-500 dark:border-gray-700 dark:bg-gray-950">
            <label htmlFor="home-message" className="sr-only">
              Message
            </label>
            <textarea
              id="home-message"
              rows={1}
              value={state.draft}
              placeholder={
                face === 'briefing' ? 'Ask about your day, or anything else' : 'Ask anything'
              }
              onChange={(event) => dispatch({ type: 'typed', text: event.target.value })}
              onKeyDown={(event) => {
                // Enter sends, Shift+Enter is a new line, as in a chat.
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
              className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-base outline-none placeholder:text-gray-500"
            />
            <IconButton label="Send" type="submit" disabled={!canSend(state)}>
              <Icon path={ICONS.send} className="h-5 w-5" />
            </IconButton>
          </div>
        </div>
      </form>
    </div>
  );
}
