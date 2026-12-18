'use client';

/**
 * A task's page: what was asked, what came of it, and how the bot did it
 * (lib/bots/task-story.ts says what each of those is).
 *
 * Most people open a task for the first two, so they are the page. A task
 * waiting on a person shows what it asks as a card to decide right here
 * (components/pending-ask.tsx). "How it did it" follows, open, and reads
 * as the chat does (task-transcript.tsx): the bot's words, each tool it
 * called as a line with what came back beneath it, the changes it staged
 * where it staged them, then the record to copy when asking for help.
 *
 * A task still under way can be stopped; one that failed can be picked
 * back up with a word on what to do differently. There is no "do it
 * again": a task is asked for by messaging the bot.
 *
 * Kept current by the server rather than by us asking for it: one
 * `EventSource` onto the task's stream route replaces the page's data
 * whenever the task, a turn, or its ask changes, and everything here
 * re-renders off that same state. No polling interval, no page reload.
 */

import { useEffect, useState } from 'react';
import BackLink from '@/components/back-link';
import LocalTime from '@/components/local-time';
import CopyDebugButton from '@/components/copy-debug-button';
import PendingAskCard from '@/components/pending-ask';
import Markdown from '@/app/(app)/chat/_components/markdown';
import { StatusPill } from '../../../run-timeline';
import { runTimesLine } from '../../../run-timeline.model';
import TaskTranscript from '../../../task-transcript';
import { taskTranscript } from '../../../task-transcript.model';
import ResumeButton from './resume-button';
import CancelButton from './cancel-button';
import HaltButton from '../halt-button';
import { isStuckRun } from '@/lib/agents/stuck';
import { renderRunDebugMarkdown } from '@/lib/agents/run-debug';
import { isRunSettled } from '@/lib/agents/run-labels';
import { taskName } from '@/lib/bots/task-words';
import { stepsLine, taskAsk, taskOutcome, taskSteps } from '@/lib/bots/task-story';
import type { OwnerRunPageData } from '@/lib/agents/run-page-data';
import { clientLogger } from '@/lib/client-logger';
import { cardClass } from '@renkei/ui';

/** The small heading over a card of the page. */
const LABEL_CLASS =
  'text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400';

export default function RunLive({
  agentId,
  runId,
  agentName,
  initialData,
  loadedAt,
}: {
  agentId: string;
  runId: string;
  agentName: string;
  initialData: OwnerRunPageData;
  /** When the server rendered the page: the clock "stuck" is read against. */
  loadedAt: number;
}) {
  const [data, setData] = useState(initialData);

  // A resume flips a settled run back to queued and refreshes the page:
  // the fresh server data has to replace what this component captured on
  // first mount, or the effect below reopens the stream against a state
  // that still says "failed".
  useEffect(() => {
    setData(initialData);
  }, [initialData]);

  useEffect(() => {
    // A run that already loaded settled will never move again — nothing
    // for a stream to tell us.
    if (isRunSettled(initialData.run.status)) return;

    const source = new EventSource(`/api/agents/${agentId}/runs/${runId}/stream`);
    source.addEventListener('run', (event: MessageEvent<string>) => {
      try {
        const parsed: OwnerRunPageData = JSON.parse(event.data);
        setData(parsed);
        // The server ends the stream once a run settles, but a browser
        // EventSource retries a server-closed connection by default —
        // closing it ourselves the moment we see why is what stops that.
        if (isRunSettled(parsed.run.status)) source.close();
      } catch (error) {
        clientLogger.warn('agents/run-stream', 'malformed run event', error, { agentId, runId });
        // A malformed payload is not worth tearing the view down for —
        // the next event (or the server's own safety-net re-read) fixes it.
      }
    });
    return () => source.close();
  }, [agentId, runId, initialData.run.status]);

  const { run, pending } = data;
  // The heading is the task's own name; a task nothing has named is "Task",
  // and the small line under it says how it reached the bot either way.
  const named = taskName(run.title, run.triggerKind);
  const ask = taskAsk(run);
  const outcome = taskOutcome(run);
  const story = taskSteps(run);
  const transcript = taskTranscript(run, outcome.text);

  return (
    <div className="space-y-4">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <BackLink href={`/agents/${agentId}?tab=tasks`} label={`“${agentName}” · Tasks`} />
          <h1 className="min-w-0 flex-1 break-words text-xl font-bold">
            {named.source ? named.name : 'Task'}
          </h1>
          <StatusPill status={run.status} errorKind={run.errorKind} />
          {/* A task that hasn't settled can be stopped. A cancel only asks,
              and a stuck task is never reached to be asked: past two hours
              up next or working, offer to close it out directly
              (run-halt.ts). */}
          {!isRunSettled(run.status) ? (
            <>
              <CancelButton agentId={agentId} runId={runId} />
              {isStuckRun(run, loadedAt) ? (
                <HaltButton agentId={agentId} runId={runId} label="Halt stuck task" />
              ) : null}
            </>
          ) : run.status === 'failed' ? (
            // Pick THIS task back up where it stopped, keeping its
            // conversation, with a word from the owner on how.
            <ResumeButton agentId={agentId} runId={runId} agentName={agentName} />
          ) : null}
        </div>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          {named.source ?? named.name} · <LocalTime at={run.createdAt} />
        </p>
      </div>

      {ask.text ? (
        <section aria-labelledby="task-asked" className={cardClass()}>
          <h2 id="task-asked" className={LABEL_CLASS}>
            Asked
          </h2>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm">{ask.text}</p>
          {ask.from || ask.chat ? (
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              {[ask.from, ask.chat ? `in the chat “${ask.chat}”` : null]
                .filter((part) => part !== null)
                .join(' · ')}
            </p>
          ) : null}
        </section>
      ) : null}

      {pending ? <PendingAskCard key={pending.cardId ?? 'waiting'} ask={pending} /> : null}

      {outcome.text ? (
        <section
          aria-labelledby="task-outcome"
          data-task-outcome={outcome.tone}
          className={`${cardClass()} ${
            outcome.tone === 'failed' ? 'border-red-200 dark:border-red-900' : ''
          }`}
        >
          <h2 id="task-outcome" className={LABEL_CLASS}>
            {outcome.heading}
          </h2>
          <div className="mt-2 text-sm">
            <Markdown text={outcome.text} />
          </div>
        </section>
      ) : null}

      {run.resumeCount > 0 ? (
        <p className="rounded-md border border-sky-200 bg-sky-50/50 p-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200">
          Picked back up {run.resumeCount === 1 ? 'once' : `${run.resumeCount} times`}
          {run.resumedAt ? (
            <>
              , last <LocalTime at={run.resumedAt} />
            </>
          ) : null}
          .
          {run.resumeGuidance ? (
            <>
              {' '}
              You told it: <span className="italic">“{run.resumeGuidance}”</span>
            </>
          ) : null}
        </p>
      ) : null}

      {/* Read like the chat: the bot's words, each tool it called as a line
          with its arguments folded under it, and what came back as a bubble
          beneath. Open as it stands: it is the page's own record of the task,
          not a drawer. */}
      <section aria-labelledby="task-how" className={cardClass('none')}>
        <h2
          id="task-how"
          className="flex flex-wrap items-baseline gap-x-2 border-b border-gray-100 px-4 py-3 text-sm dark:border-gray-800"
        >
          <span className="font-semibold">How it did it</span>
          <span className="font-normal text-gray-500 dark:text-gray-400">· {stepsLine(story)}</span>
        </h2>
        <div className="space-y-3 px-4 py-3">
          <p className="text-xs text-gray-500 dark:text-gray-400" data-testid="run-times">
            {runTimesLine(run)}
          </p>
          {transcript.length > 0 ? (
            <TaskTranscript entries={transcript} />
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {run.attempts.length === 0 ? 'Nothing has run yet.' : 'It has said nothing yet.'}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
            {/* Offered on EVERY task, not only failed ones. A bot that
                "misbehaved" has usually succeeded at doing the wrong thing,
                and that is exactly the task someone needs to paste somewhere. */}
            <CopyDebugButton
              text={renderRunDebugMarkdown(agentName, run)}
              label="Copy for support"
            />
            <span>Everything on this page as text, to paste when asking for help.</span>
          </div>
        </div>
      </section>
    </div>
  );
}
