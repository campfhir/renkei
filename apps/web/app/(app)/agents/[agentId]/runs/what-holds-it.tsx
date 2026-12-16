import React from 'react';
import { QUEUE_PANEL_LIMIT, listAgentQueue, listLiveRunCounts } from '@/lib/agents/runs-view';
import { STUCK_AFTER_MS } from '@/lib/agents/stuck';
import { ageWords } from '../../agents-overview.model';
import HaltButton from './halt-button';
import QueuePanel from './queue-panel';
import { queuePanel } from './queue-panel.model';

export default async function WhatHoldsIt({
  agentId,
}: {
  agentId: string;
}): Promise<React.ReactNode> {
  const loadedAt = Date.now();
  const [counts, queue] = await Promise.all([
    listLiveRunCounts([agentId]),
    listAgentQueue(agentId),
  ]);

  const stuckSince = counts
    .filter((count) => count.status === 'queued' || count.status === 'running')
    .map((count) => loadedAt - Date.parse(count.oldestCreatedAt))
    .filter((age) => age > STUCK_AFTER_MS);
  const oldestStuck = stuckSince.length > 0 ? Math.max(...stuckSince) : null;
  const panel = queuePanel(queue.jobs, queue.dead, loadedAt, QUEUE_PANEL_LIMIT);

  return (
    <>
      {oldestStuck !== null ? (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>
            Tasks have been stuck for over two hours (the oldest for {ageWords(oldestStuck)}). A
            cancel never reaches a stuck task; halting closes them out.
          </span>
          <HaltButton agentId={agentId} label="Halt stuck tasks" />
        </div>
      ) : null}
      <QueuePanel agentId={agentId} panel={panel} />
    </>
  );
}
