'use client';

/**
 * The indicator that floats just above the message box while something
 * is going on behind the chat: background sub-agents at work, the chat
 * asleep until a set time, a sub-agent that failed, a pull request a code
 * chat is watching. A pill of icons and numbers, in any chat — a plain
 * one, a space's, a code space's. Pressed, it opens a small panel
 * with one row per thing and what the person can do there: stop a
 * sub-agent, wake the chat now, stop watching a pull request.
 *
 * What it shows and when is background-activity.model.ts's; this asks
 * the server, ticks the clock for the countdown and renders.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Button, IconButton, chipClass, menuClass, useMenu } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import type { BackgroundAgentView, ChatBackgroundView } from '@/lib/chat/background-view';
import { chatClient } from '@/lib/chat/client';
import {
  BACKGROUND_POLL_MS,
  agentLine,
  agentStopLabel,
  agentTitle,
  backgroundReducer,
  canAct,
  countdown,
  initBackground,
  panelAgents,
  pillView,
  shouldPoll,
  stopping,
  unwatching,
  waking,
  watchLine,
  watchTitle,
} from './background-activity.model';
import { jumpLabel, type JumpOffer } from './message-list.model';

/** The failures this browser has looked at are remembered per chat, a convenience and no more. */
const seenKey = (chatId: string) => `renkei.background-seen.${chatId}`;
const SEEN_KEPT = 50;

/**
 * One thing the pill counts: its mark and its number. In a narrow thread
 * (a phone, or beside the code pane) the number sits under the mark and
 * the pill is taller, so every count fits in double digits with the way
 * back to the latest message beside them; with room, they sit side by
 * side. The thread leaves room for either height (message-list.tsx).
 */
const PILL_PART =
  'flex flex-col items-center gap-0.5 whitespace-nowrap text-[0.6875rem] leading-none @md:flex-row @md:gap-2 @md:text-xs';
/** The rule between two counts; the stacked pill's own gaps part them. */
const PILL_RULE = 'hidden h-3.5 w-px bg-gray-300 @md:block dark:bg-gray-700';
/** The pill's height: taller where its numbers sit under their marks. */
const PILL_HEIGHT = 'h-12 @md:h-9';
/**
 * The pill's two ends: the taller it is the deeper they curve, so what it
 * holds starts past the curve. The left one is the way back to the latest
 * message while that is offered, else the counts'.
 */
const PILL_LEFT_END = 'pl-4 @md:pl-3';
const PILL_RIGHT_END = 'pr-4 @md:pr-3';
/** With a single count the taller pill would be nearly round: it is at least this wide. */
const PILL_MIN_WIDTH = 'min-w-22 justify-center @md:min-w-0';

function clockTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function BackgroundActivity({
  chatId,
  initial,
  refreshKey,
  subagents,
  owner,
  onOpenTasks,
  onShowSubagent,
  jump,
  onJumpToLatest,
  onShown,
  onUnwatched,
  onWatching,
  onAgents,
}: {
  chatId: string;
  /** What the server found behind the chat as the page rendered: nothing is asked on opening. */
  initial: ChatBackgroundView | null;
  /** Bumped when a turn ends (it may have gone to sleep): ask again. */
  refreshKey: number;
  /** How many sub-agents the reply's stream has told of: one more may be a background one, so ask again. */
  subagents: number;
  /** Only the chat's owner stops a sub-agent, wakes the chat or stops a watch. */
  owner: boolean;
  onOpenTasks: () => void;
  /** Open a sub-agent's transcript, by the call that started it. */
  onShowSubagent: (toolUseId: string) => void;
  /** What the thread offers a reader who has scrolled up: the pill carries the way back. */
  jump: JumpOffer;
  onJumpToLatest: () => void;
  /** Told when the pill appears and when it goes, so the thread can leave room for it at its foot. */
  onShown: (shown: boolean) => void;
  /** A watch was stopped here: the server tells the chat, in a turn to follow. */
  onUnwatched: () => void;
  /** Told whether the chat watches a pull request: the thread then looks for the turn one wakes. */
  onWatching: (watching: boolean) => void;
  /** Told how the chat's background sub-agents are doing at each read, for their cards in the thread. */
  onAgents: (agents: BackgroundAgentView[]) => void;
}) {
  const [state, dispatch] = useReducer(backgroundReducer, initial, initBackground);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => dispatch({ type: 'closed' }), []);
  useMenu(state.open, root, close);

  const load = useCallback(async () => {
    const result = await chatClient.getBackground(chatId);
    if (result.data) dispatch({ type: 'loaded', view: result.data });
  }, [chatId]);

  // The page's own data, read again (a refresh on coming back to the tab,
  // or after a reply ends), is taken up as it arrives: the indicator shows
  // what the server last found without a request of its own.
  const adopted = useRef(initial);
  useEffect(() => {
    if (initial === adopted.current) return;
    adopted.current = initial;
    if (initial) dispatch({ type: 'loaded', view: initial });
  }, [initial]);

  // Asked again only when something may have changed: a turn ended, or the
  // stream told of a sub-agent. Opening the page asks nothing (`initial`).
  const asked = useRef({ refreshKey, subagents });
  useEffect(() => {
    if (asked.current.refreshKey === refreshKey && asked.current.subagents === subagents) return;
    asked.current = { refreshKey, subagents };
    void load();
  }, [load, refreshKey, subagents]);

  const polling = shouldPoll(state);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => void load(), BACKGROUND_POLL_MS);
    return () => clearInterval(timer);
  }, [polling, load]);

  // The countdown: a second at a time, only while the chat is asleep.
  const asleep = state.sleep !== null;
  useEffect(() => {
    if (!asleep) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [asleep]);

  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(seenKey(chatId)) ?? '[]');
      if (Array.isArray(stored)) {
        dispatch({
          type: 'seenRestored',
          seen: stored.filter((id): id is string => typeof id === 'string'),
        });
      }
    } catch {
      // No storage here: a failure is shown again after a reload, which is all it costs.
    }
  }, [chatId]);
  useEffect(() => {
    if (state.seen.length === 0) return;
    try {
      window.localStorage.setItem(seenKey(chatId), JSON.stringify(state.seen.slice(-SEEN_KEPT)));
    } catch {
      // As above.
    }
  }, [chatId, state.seen]);

  const stop = async (toolUseId: string) => {
    dispatch({ type: 'stopPressed', toolUseId });
    const result = await chatClient.stopSubagentRun(chatId, toolUseId);
    dispatch(
      result.error
        ? { type: 'actionFailed', message: result.error }
        : { type: 'stopped', toolUseId }
    );
    // How it ended, for its card: nothing else may be left to ask for.
    if (!result.error) void load();
  };
  const wake = async () => {
    dispatch({ type: 'wakePressed' });
    const result = await chatClient.wakeSleep(chatId);
    dispatch(result.error ? { type: 'actionFailed', message: result.error } : { type: 'woken' });
  };

  const unwatch = async (id: string) => {
    dispatch({ type: 'unwatchPressed', id });
    const result = await chatClient.stopWatch(chatId, id);
    dispatch(
      result.error ? { type: 'actionFailed', message: result.error } : { type: 'unwatched', id }
    );
    if (!result.error) onUnwatched();
  };

  const pill = pillView(state, now, jump);
  const shown = pill !== null;
  useEffect(() => {
    onShown(shown);
  }, [shown, onShown]);
  useEffect(() => {
    onAgents(state.agents);
  }, [state.agents, onAgents]);
  const watching = state.watches.length > 0;
  useEffect(() => {
    onWatching(watching);
  }, [watching, onWatching]);
  if (!pill) return null;
  const agents = panelAgents(state);
  const free = canAct(state);
  const warn = pill.failed > 0 ? 'border-amber-500 dark:border-amber-600' : '';

  return (
    <div
      ref={root}
      data-background-activity
      className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center px-3 @container"
    >
      {state.open ? (
        <section
          aria-label="Background activity"
          data-background-panel
          className={`${menuClass()} pointer-events-auto absolute bottom-full left-1/2 mb-2 w-[min(25rem,calc(100%-1.5rem))] -translate-x-1/2 overflow-hidden text-sm`}
        >
          <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-2 dark:border-gray-800">
            <h2 className="flex-1 text-xs font-semibold">In the background</h2>
            <button
              type="button"
              onClick={() => {
                close();
                onOpenTasks();
              }}
              className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
            >
              Open tasks
            </button>
          </div>
          <ul className="max-h-72 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-800">
            {agents.map((agent) => (
              <li
                key={agent.toolUseId}
                data-background-agent={agent.status}
                className="flex items-center gap-2.5 px-3 py-2"
              >
                <Icon
                  path={
                    agent.status === 'failed'
                      ? ICONS.warning
                      : agent.script
                        ? ICONS.steps
                        : ICONS.subagent
                  }
                  className={`h-4 w-4 shrink-0 ${
                    agent.status === 'failed'
                      ? 'text-amber-600 dark:text-amber-400'
                      : agent.script
                        ? 'text-purple-600 dark:text-purple-400'
                        : 'text-indigo-500 dark:text-indigo-400'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      onShowSubagent(agent.toolUseId);
                    }}
                    title="Open its transcript"
                    className="block max-w-full truncate text-left text-[0.8125rem] font-medium hover:underline"
                  >
                    {agentTitle(agent)}
                  </button>
                  <p className="truncate text-xs text-gray-600 dark:text-gray-400">
                    {agentLine(agent)}
                  </p>
                </div>
                {owner && agent.status === 'running' ? (
                  <IconButton
                    label={agentStopLabel(agent)}
                    size="sm"
                    disabled={!free}
                    onClick={() => void stop(agent.toolUseId)}
                    className="shrink-0 border border-gray-300 dark:border-gray-700"
                  >
                    <Icon
                      path={ICONS.stop}
                      className={`h-3.5 w-3.5 ${stopping(state, agent.toolUseId) ? 'motion-safe:animate-pulse' : ''}`}
                    />
                  </IconButton>
                ) : null}
              </li>
            ))}
            {state.sleep ? (
              <li data-background-sleep className="flex items-center gap-2.5 px-3 py-2">
                <Icon
                  path={ICONS.moon}
                  className="h-4 w-4 shrink-0 text-violet-600 dark:text-violet-300"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[0.8125rem] font-medium">
                    Asleep until {clockTime(state.sleep.deadlineAt)}
                  </p>
                  <p className="truncate text-xs text-gray-600 dark:text-gray-400">
                    {countdown(state.sleep.deadlineAt, now)} left
                    {state.sleep.reason ? ` · waiting for ${state.sleep.reason}` : ''}
                  </p>
                </div>
                {owner ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!free}
                    onClick={() => void wake()}
                    className="shrink-0 font-medium"
                  >
                    {waking(state) ? 'Waking…' : 'Wake now'}
                  </Button>
                ) : null}
              </li>
            ) : null}
            {state.watches.map((watch) => (
              <li
                key={watch.id}
                data-background-watch={watch.prNumber}
                className="flex items-center gap-2.5 px-3 py-2"
              >
                <Icon
                  path={ICONS.gitPullRequest}
                  className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[0.8125rem] font-medium">{watchTitle(watch)}</p>
                  <p
                    className="truncate text-xs text-gray-600 dark:text-gray-400"
                    // "Ends in" is the clock's: the server's day and the browser's can differ.
                    suppressHydrationWarning
                  >
                    {watchLine(watch, now)}
                  </p>
                </div>
                {owner ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!free}
                    onClick={() => void unwatch(watch.id)}
                    className="shrink-0 font-medium"
                  >
                    {unwatching(state, watch.id) ? 'Stopping…' : 'Stop watching'}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {state.error ? (
            <p
              role="alert"
              className="border-t border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
            >
              {state.error}
            </p>
          ) : null}
        </section>
      ) : null}

      {/* One pill of two presses: the way back to the latest message, then the details. */}
      <div className="pointer-events-auto flex rounded-full shadow-md">
        {pill.jump !== 'none' ? (
          <button
            type="button"
            data-background-jump={pill.jump}
            aria-label={jumpLabel(pill.jump)}
            title={jumpLabel(pill.jump)}
            onClick={onJumpToLatest}
            className={`${chipClass()} flex ${PILL_HEIGHT} items-center gap-1 rounded-r-none border-r-0 bg-white pr-2 ${PILL_LEFT_END} dark:bg-gray-900 ${warn}`}
          >
            {pill.jump === 'message' ? (
              <Icon path={ICONS.chat} className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            ) : null}
            <Icon path={ICONS.arrowDown} className="h-4 w-4" />
          </button>
        ) : null}
        <button
          type="button"
          data-background-pill
          aria-expanded={state.open}
          // The countdown is the clock's: the server's second and the browser's differ.
          suppressHydrationWarning
          aria-label={pill.label}
          onClick={() => dispatch({ type: 'toggled' })}
          className={`${chipClass()} flex ${PILL_HEIGHT} items-center gap-2.5 bg-white font-medium tabular-nums dark:bg-gray-900 ${warn} ${PILL_RIGHT_END} ${
            pill.jump !== 'none' ? 'rounded-l-none pl-2' : `${PILL_LEFT_END} ${PILL_MIN_WIDTH}`
          }`}
        >
          {pill.agents > 0 ? (
            <span
              aria-hidden="true"
              className="h-2 w-2 shrink-0 rounded-full bg-blue-600 ring-2 ring-blue-200 motion-safe:animate-pulse dark:bg-blue-400 dark:ring-blue-900"
            />
          ) : null}
          {pill.bots > 0 ? (
            <span className={PILL_PART}>
              <Icon path={ICONS.subagent} className="h-4 w-4" />
              <span data-background-count>{pill.bots}</span>
            </span>
          ) : null}
          {pill.scripts > 0 ? (
            <>
              {pill.bots > 0 ? <span aria-hidden="true" className={PILL_RULE} /> : null}
              <span className={PILL_PART}>
                <Icon path={ICONS.steps} className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                <span data-background-scripts>{pill.scripts}</span>
              </span>
            </>
          ) : null}
          {pill.failed > 0 ? (
            <>
              {pill.agents > 0 ? <span aria-hidden="true" className={PILL_RULE} /> : null}
              <span className={PILL_PART}>
                <Icon path={ICONS.warning} className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <span className="text-amber-700 dark:text-amber-400">{pill.failed}</span>
              </span>
            </>
          ) : null}
          {pill.sleepLeft ? (
            <>
              {pill.agents > 0 || pill.failed > 0 ? (
                <span aria-hidden="true" className={PILL_RULE} />
              ) : null}
              <span className={PILL_PART}>
                <Icon path={ICONS.moon} className="h-4 w-4 text-violet-600 dark:text-violet-300" />
                <span data-background-sleep-left suppressHydrationWarning>
                  {pill.sleepLeft}
                </span>
              </span>
            </>
          ) : null}
          {pill.watches > 0 ? (
            <>
              {pill.agents > 0 || pill.failed > 0 || pill.sleepLeft ? (
                <span aria-hidden="true" className={PILL_RULE} />
              ) : null}
              <span className={PILL_PART}>
                <Icon
                  path={ICONS.gitPullRequest}
                  className="h-4 w-4 text-teal-600 dark:text-teal-400"
                />
                <span data-background-watches>{pill.watches}</span>
              </span>
            </>
          ) : null}
          <Icon
            path={ICONS.chevron}
            className={`h-3 w-3 text-gray-500 ${state.open ? 'rotate-90' : '-rotate-90'}`}
          />
        </button>
      </div>
    </div>
  );
}
