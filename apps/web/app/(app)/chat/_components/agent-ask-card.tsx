'use client';

/**
 * A bot spoken to in the thread (agent-ask-card.model.ts), drawn as two
 * messages of a conversation rather than a tool's card: the task, as a
 * message from the chat addressed "To" the bot, and under it the bot's
 * own message — its face and name, where it stands, its reply, the bots
 * it handed part of the work to, and a way to write back to it or open
 * the task. The page reads the ask as it loads (agent-asks-context.tsx),
 * so an answered bot shows its answer at once; while it, or a bot it
 * handed work to, can still move on its own the card checks on it every
 * few seconds.
 */

import Link from 'next/link';
import { useEffect, useReducer, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { Spinner } from '@/components/skeleton';
import BotFace from '@/components/bot-face';
import { chatClient } from '@/lib/chat/client';
import type { AskableAgent } from '@/lib/chat/agent-ask-view';
import { badgeClass } from '@renkei/ui';
import PendingAskCard from '@/components/pending-ask';
import Markdown from './markdown';
import { useAgentAsksFromPage } from './agent-asks-context';
import {
  agentAskCardFromPage,
  agentAskCardReducer,
  agentAskCardView,
  agentIdOf,
  nextCheckDelay,
  shouldPoll,
  type AskCallState,
} from './agent-ask-card.model';

/** How often a card checks on an agent still at work. */
const POLL_MS = 5_000;

export default function AgentAskCard({
  chatId,
  toolUseId,
  call,
  onReply,
}: {
  chatId: string;
  toolUseId: string;
  call: {
    /** The tool that made the call: asking a bot in the chat, or bringing one in. */
    name: string;
    state: AskCallState;
    input: unknown;
    result: { content: string; isError?: boolean } | null;
  };
  /** Address the composer to this agent; absent where the thread cannot send. */
  onReply: ((agent: AskableAgent) => void) | null;
}) {
  const fromPage = useAgentAsksFromPage();
  const [state, dispatch] = useReducer(
    agentAskCardReducer,
    fromPage.asks[toolUseId],
    agentAskCardFromPage
  );
  const poll = shouldPoll(call.state, state);

  useEffect(() => {
    if (!poll) return;
    let live = true;
    const check = async () => {
      const result = await chatClient.agentAsk(chatId, toolUseId);
      if (!live) return;
      if (result.data) dispatch({ type: 'loaded', ask: result.data.ask });
      else {
        dispatch({
          type: 'loadFailed',
          message: result.error ?? 'Could not check on the bot',
          notFound: result.error === 'No bot was asked by that call',
        });
      }
    };
    // The first check right away unless the page read it, and one right
    // after the person decided an ask on the card; otherwise every few
    // seconds while it is live.
    const timer = setTimeout(() => void check(), nextCheckDelay(state, POLL_MS));
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [poll, chatId, toolUseId, state]);

  // Before there is an ask to read (the person has not said yes, or the
  // call was refused) the bot's name comes from the list of bots they may
  // ask, so the card can say who the chat means; the page read it ahead
  // for the calls it loaded.
  const namedId = agentIdOf(call.input);
  const pageName = namedId ? (fromPage.names[namedId] ?? null) : null;
  const needsName =
    state.ask === null && call.state !== 'done' && namedId !== null && pageName === null;
  const [fetched, setFetched] = useState<string | null>(null);
  useEffect(() => {
    if (!needsName) return;
    let live = true;
    void chatClient.askableAgents(null, chatId).then((result) => {
      if (!live || !result.data) return;
      setFetched(result.data.agents.find((agent) => agent.id === namedId)?.name ?? null);
    });
    return () => {
      live = false;
    };
  }, [needsName, namedId, chatId]);

  const view = agentAskCardView(call, state, pageName ?? fetched);
  return (
    <div data-agent-ask data-agent-ask-tone={view.tone} className="my-3 space-y-3 text-sm">
      {view.task ? (
        <div data-agent-ask-task className="max-w-[85%]">
          <p className="mb-1 flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
            <Icon path={ICONS.send} className="h-3 w-3" />
            <span>{view.to}</span>
          </p>
          <div className="rounded-2xl rounded-tl-sm bg-gray-100 px-3.5 py-2.5 text-gray-800 dark:bg-gray-800/70 dark:text-gray-200">
            <div
              className={
                view.taskClamped
                  ? 'max-h-24 overflow-hidden [mask-image:linear-gradient(to_bottom,black_60%,transparent)]'
                  : undefined
              }
            >
              <Markdown text={view.task} />
            </div>
            {view.taskLong ? (
              <button
                type="button"
                aria-expanded={!view.taskClamped}
                onClick={() => dispatch({ type: 'toggleTask' })}
                className="mt-1 text-xs font-medium text-indigo-700 hover:underline dark:text-indigo-300"
              >
                {view.taskClamped ? 'Show more' : 'Show less'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {view.joined ? (
        <p
          data-agent-joined
          className="flex items-center gap-2 text-xs text-gray-500 before:h-px before:flex-1 before:bg-gray-200 after:h-px after:flex-1 after:bg-gray-200 dark:before:bg-gray-800 dark:after:bg-gray-800"
        >
          {view.joined}
        </p>
      ) : null}
      <div data-agent-ask-message className="flex items-start gap-2.5">
        {view.agentId ? (
          <BotFace id={view.agentId} name={view.title} size="md" className="mt-0.5" />
        ) : (
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
            <Icon path={ICONS.agent} className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-semibold text-gray-900 dark:text-gray-100">
              {view.title}
            </span>
            <span className={badgeClass('neutral', 'outline', 'xs')}>bot</span>
            <span
              className={`inline-flex min-w-0 items-center gap-1.5 ${badgeClass(view.badge)}`}
              data-agent-ask-status
            >
              {view.busy ? <Spinner size={3} /> : null}
              <span className="min-w-0">{view.line}</span>
            </span>
          </p>
          {view.working ? (
            <div
              data-agent-ask-working
              role="status"
              aria-label={`${view.title} is working`}
              className="mt-1.5 inline-flex items-center gap-1 rounded-2xl rounded-tl-sm bg-gray-100 px-3 py-2.5 dark:bg-gray-800/70"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-gray-400 motion-safe:animate-pulse" />
              <span className="h-1.5 w-1.5 rounded-full bg-gray-400 motion-safe:animate-pulse [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 rounded-full bg-gray-400 motion-safe:animate-pulse [animation-delay:300ms]" />
            </div>
          ) : null}
          {view.reply ? (
            <div data-agent-ask-reply className="mt-1">
              <Markdown text={view.reply} />
            </div>
          ) : null}
          {view.pending ? (
            <div className="mt-2">
              <PendingAskCard
                key={view.pending.cardId ?? 'waiting'}
                ask={view.pending}
                onDecided={() => dispatch({ type: 'decided' })}
              />
            </div>
          ) : null}
          {view.handoffs.length > 0 ? (
            <ul
              aria-label={`Bots ${view.title} handed work to`}
              className="mt-2 space-y-2 border-l-2 border-gray-200 pl-3 dark:border-gray-800"
            >
              {view.handoffs.map((handoff) => (
                <li key={handoff.runId} data-agent-handoff className="flex items-start gap-2">
                  <BotFace id={handoff.agentId} name={handoff.name} size="sm" className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-gray-900 dark:text-gray-100">
                        {handoff.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 ${badgeClass(handoff.badge, 'soft', 'xs')}`}
                      >
                        {handoff.busy ? <Spinner size={3} /> : null}
                        {handoff.line}
                      </span>
                      {handoff.runPath ? (
                        <Link
                          href={handoff.runPath}
                          className="text-xs text-gray-500 hover:text-gray-800 hover:underline dark:hover:text-gray-200"
                        >
                          View task
                        </Link>
                      ) : null}
                    </p>
                    {handoff.reply ? (
                      <div className="mt-0.5">
                        <Markdown text={handoff.reply} />
                      </div>
                    ) : null}
                    {handoff.pending ? (
                      <div className="mt-1.5">
                        <PendingAskCard
                          key={handoff.pending.cardId ?? 'waiting'}
                          ask={handoff.pending}
                          onDecided={() => dispatch({ type: 'decided' })}
                        />
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {view.runPath || (view.replyTo && onReply) ? (
            <p className="mt-1.5 flex flex-wrap items-center gap-1 text-xs">
              {view.replyTo && onReply ? (
                <button
                  type="button"
                  onClick={() => view.replyTo && onReply(view.replyTo)}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950/40"
                >
                  <Icon path={ICONS.send} className="h-3.5 w-3.5" />
                  Reply to {view.replyTo.name}
                </button>
              ) : null}
              {view.runPath ? (
                <Link
                  href={view.runPath}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                >
                  View task
                  <Icon path={ICONS.externalLink} className="h-3 w-3" />
                </Link>
              ) : null}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
