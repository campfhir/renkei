'use client';

/**
 * A sub-agent's run as a chat: the task it was handed as the message that
 * opened it, then what the bot said and the tool calls it made, in order,
 * the latest at the foot. It stays at the foot as the run goes on, until
 * the reader scrolls up. Shown in its modal (subagent-modal.tsx).
 */

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { formatDurationMs } from '@/lib/duration';
import type { SubagentRunView } from '@/lib/chat/subagent-runs';
import Markdown from './markdown';
import { StepList } from './message-list';
import { isAtBottom } from './message-list.model';
import { chatEnd, sameTurn, turnsOf, type TranscriptTurn } from './subagent-modal.model';

const Turn = memo(
  function Turn({ turn, running }: { turn: TranscriptTurn; running: boolean }) {
    return (
      <div data-subagent-turn className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          {turn.text ? <Markdown text={turn.text} /> : null}
          {turn.steps.length > 0 ? (
            <StepList steps={turn.steps} isPending={(step) => running && !step.result} />
          ) : null}
        </div>
        {turn.durationMs !== null ? (
          <span
            title="How long the model took to answer"
            className="shrink-0 text-xs text-gray-400"
            data-model-call-duration
          >
            {formatDurationMs(turn.durationMs)}
          </span>
        ) : null}
      </div>
    );
  },
  (before, after) => before.running === after.running && sameTurn(before.turn, after.turn)
);

export default function SubagentChat({ run }: { run: SubagentRunView }) {
  const turns = useMemo(() => turnsOf(run.transcript), [run]);
  const running = run.status === 'running';
  const { thinking, replied } = chatEnd(turns, running);

  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  // At the foot, stay there as the chat grows: a new turn, or one drawn taller.
  useEffect(() => {
    const element = scroller.current;
    if (!element?.firstElementChild || !pinned) return;
    const observer = new ResizeObserver(() => {
      element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [pinned]);

  return (
    <div
      ref={scroller}
      data-subagent-chat
      onScroll={(event) => setPinned(isAtBottom(event.currentTarget))}
      className="relative min-h-0 flex-1 overflow-y-auto"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-4 py-2">
        {run.instructions ? (
          <details className="chat-fold">
            <summary>
              Instructions from the orchestrator
              <Icon path={ICONS.chevron} className="chat-fold-chevron h-3.5 w-3.5 text-gray-400" />
            </summary>
            <p className="whitespace-pre-wrap break-words">{run.instructions}</p>
          </details>
        ) : null}
        <div className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-blue-600 px-4 py-2.5 text-white">
          <Markdown text={run.task} variant="user" />
        </div>
        {turns.map((turn, index) => (
          <Turn key={index} turn={turn} running={running} />
        ))}
        {thinking ? (
          <p className="text-gray-500 dark:text-gray-400">
            Thinking
            <span className="chat-dots" aria-hidden="true" />
          </p>
        ) : null}
        {!running && turns.length === 0 ? (
          <p className="text-xs text-gray-500">No transcript was kept for this run.</p>
        ) : null}
        {run.report ? (
          <details className="chat-fold" open={!replied}>
            <summary>
              Report sent to the chat
              <Icon path={ICONS.chevron} className="chat-fold-chevron h-3.5 w-3.5 text-gray-400" />
            </summary>
            <Markdown text={run.report} />
          </details>
        ) : null}
      </div>
      {pinned ? null : (
        <button
          type="button"
          onClick={() => setPinned(true)}
          className="sticky bottom-2 left-1/2 flex w-fit -translate-x-1/2 items-center rounded-full border border-gray-300 bg-white px-3 py-1 text-xs shadow dark:border-gray-700 dark:bg-gray-900"
        >
          Jump to latest
        </button>
      )}
    </div>
  );
}
