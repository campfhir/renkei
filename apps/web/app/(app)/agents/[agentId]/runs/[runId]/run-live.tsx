'use client';

/**
 * The run detail page, kept current by the server rather than by us asking
 * for it: one `EventSource` onto the run's stream route replaces the
 * page's initial data whenever the run row, a turn, or its pause
 * card changes, and every child here — the status pill, the pause card,
 * the debug text, the Cancel/Rerun swap, the activity feed, the timeline —
 * re-renders off that same state. No polling interval, no page reload.
 *
 * Owns the whole content area (not just the dynamic slivers) so the
 * flex header stays one component instead of a server/client split that
 * would have to agree on layout twice.
 */

import { useEffect, useState } from 'react';
import BackLink from '@/components/back-link';
import LocalTime from '@/components/local-time';
import CopyDebugButton from '@/components/copy-debug-button';
import { BatchBlock, RunTimeline, StatusPill } from '../../../run-timeline';
import RunActivitySection from '../../../run-activity';
import ApprovalActions from '../../../../approval-actions';
import QuestionActions from '../../../../question-actions';
import RerunButton from './rerun-button';
import ResumeButton from './resume-button';
import CancelButton from './cancel-button';
import HaltButton from '../halt-button';
import { isStuckRun } from '@/lib/agents/stuck';
import { renderRunDebugMarkdown } from '@/lib/agents/run-debug';
import { isRunSettled } from '@/lib/agents/run-labels';
import { taskName } from '@/lib/bots/task-words';
import type { OwnerRunPageData } from '@/lib/agents/run-page-data';
import { clientLogger } from '@/lib/client-logger';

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

  const { run, pauseCard, questionForm } = data;
  // The batch an approval card waits on is the latest one still proposed.
  const pendingBatch = [...run.batches].reverse().find((batch) => batch.status === 'proposed');
  // The heading is the task's own name; a task nothing has named is "Task",
  // and the small line beside it says how it reached the bot either way.
  const named = taskName(run.title, run.triggerKind);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <BackLink href={`/agents/${agentId}/runs`} label={`Everything “${agentName}” looked at`} />
        <h1 className="min-w-0 break-words text-xl font-bold">
          {named.source ? named.name : 'Task'}
        </h1>
        <StatusPill status={run.status} errorKind={run.errorKind} />
        <span className="text-sm text-gray-500">
          {named.source ?? named.name} · <LocalTime at={run.createdAt} />
        </span>
        {/* Offered on EVERY run, not only failed ones. An agent that
            "misbehaved" has usually succeeded at doing the wrong thing, and
            that is exactly the run someone needs to paste somewhere. */}
        <CopyDebugButton text={renderRunDebugMarkdown(agentName, run)} />
        {/* Exactly one of these two is ever offered: a run that hasn't
            settled can be canceled; a settled one can be rerun. Never
            both — a rerun while it is still going would put two runs on
            the same message at once. */}
        {!isRunSettled(run.status) ? (
          <>
            <CancelButton agentId={agentId} runId={runId} />
            {/* A cancel only asks, and a stuck run is never reached to be
                asked: past two hours queued or running, offer to close it
                out directly (run-halt.ts). */}
            {isStuckRun(run, loadedAt) ? (
              <HaltButton agentId={agentId} runId={runId} label="Halt stuck task" />
            ) : null}
          </>
        ) : (
          <>
            {/* A failed run gets a third option beside rerun: pick THIS
                run back up where it stopped, keeping its conversation —
                for when the instructions were fine and the run needs
                another go, with a word from the owner on how. */}
            {run.status === 'failed' ? (
              <ResumeButton agentId={agentId} runId={runId} agentName={agentName} />
            ) : null}
            <RerunButton agentId={agentId} runId={runId} agentName={agentName} />
          </>
        )}
      </div>
      {pauseCard ? (
        <div className="mb-4 rounded-lg border border-sky-200 bg-sky-50/50 p-4 dark:border-sky-900 dark:bg-sky-950/30">
          {/* A batch states its own summary below; a question's is the question. */}
          {pauseCard.kind === 'question' || !pendingBatch ? (
            <p className="mb-2 whitespace-pre-wrap break-words text-sm font-medium">
              {pauseCard.summary}
            </p>
          ) : null}
          {pauseCard.kind === 'question' ? (
            <QuestionActions itemId={pauseCard.id} form={questionForm} />
          ) : (
            <>
              {pendingBatch ? (
                <div className="mb-2 text-xs">
                  <BatchBlock batch={pendingBatch} />
                </div>
              ) : null}
              <ApprovalActions itemId={pauseCard.id} />
            </>
          )}
        </div>
      ) : null}
      {run.error ? (
        <p className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          {run.error}
        </p>
      ) : null}
      {run.resumeCount > 0 ? (
        <p className="mb-4 rounded-md border border-sky-200 bg-sky-50/50 p-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200">
          Resumed {run.resumeCount === 1 ? 'once' : `${run.resumeCount} times`}
          {run.resumedAt ? (
            <>
              , last <LocalTime at={run.resumedAt} />
            </>
          ) : null}
          .
          {run.resumeGuidance ? (
            <>
              {' '}
              Guidance given: <span className="italic">“{run.resumeGuidance}”</span>
            </>
          ) : null}
        </p>
      ) : null}
      <RunActivitySection run={run} />
      <RunTimeline run={run} />
    </>
  );
}
