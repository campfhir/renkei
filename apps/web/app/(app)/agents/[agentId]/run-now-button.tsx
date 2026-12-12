'use client';

/**
 * "Check for work now" on a bot's page: the way to see it work once without
 * waiting for what it watches ("does this thing actually work before 8am
 * tomorrow?"). The press itself is a row of the header's menu
 * (bot-actions.tsx), and a menu closes when pressed, so what the press led
 * to is drawn outside it: `useStartTask` holds the call and its answer,
 * `StartTaskOutcome` shows the link to the new task, the reason it did not
 * start, or the question asked when one is already under way.
 *
 * Same endpoint as the bots list's button (POST .../invoke), so the run is
 * `manual`, executes on the OWNER's grants, and records the presser. On
 * success the new task is linked directly — the reason for pressing it is
 * to watch what happens — and the page refreshes so the Tasks tab catches
 * up.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useRefresh } from '@/lib/use-refresh';
import { invokeAgentRun } from '@/lib/agents/invoke-client';
import ConfirmRunModal from '../confirm-run-modal';

export interface StartTask {
  start: (confirm?: boolean) => Promise<void>;
  busy: boolean;
  startedRunId: string | null;
  error: string | null;
  confirmMessage: string | null;
  dismissConfirm: () => void;
}

export function useStartTask(agentId: string): StartTask {
  const { refresh, pending } = useRefresh();
  const [busy, setBusy] = useState(false);
  const [startedRunId, setStartedRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);

  const start = async (confirm = false) => {
    setBusy(true);
    setError(null);
    setStartedRunId(null);
    const result = await invokeAgentRun(agentId, confirm);
    setBusy(false);
    switch (result.kind) {
      case 'needs-confirm':
        setConfirmMessage(result.message);
        return;
      case 'error':
        setError(result.message);
        return;
      case 'started':
        setConfirmMessage(null);
        setStartedRunId(result.runId);
        refresh();
    }
  };

  return {
    start,
    busy: busy || pending,
    startedRunId,
    error,
    confirmMessage,
    dismissConfirm: () => setConfirmMessage(null),
  };
}

export function StartTaskOutcome({
  agentId,
  agentName,
  task,
}: {
  agentId: string;
  agentName: string;
  task: StartTask;
}) {
  return (
    <>
      {task.startedRunId ? (
        <Link
          href={`/agents/${agentId}/runs/${task.startedRunId}`}
          className="text-xs text-blue-600 hover:underline dark:text-blue-400"
        >
          Task started — open it
        </Link>
      ) : null}
      {task.error ? (
        <span role="alert" className="text-right text-xs text-red-600 dark:text-red-400">
          {task.error}
        </span>
      ) : null}
      {task.confirmMessage ? (
        <ConfirmRunModal
          agentName={agentName}
          message={task.confirmMessage}
          busy={task.busy}
          onCancel={task.dismissConfirm}
          onConfirm={() => void task.start(true)}
        />
      ) : null}
    </>
  );
}
