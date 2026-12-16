/**
 * why: a queued run has not started, so there is nothing for the engine to
 * wind down. It is canceled in the request (agentRuns.cancelQueued, which
 * only applies while the run is still queued) and its queued jobs discarded,
 * instead of waiting behind every job ahead of it in the agent's queue. The
 * cancel request is recorded too, so a worker that claimed the run's job a
 * moment before still stops at its first checkpoint, before any model call.
 *
 * invariant: any other live run belongs to the engine (approvals.ts's header,
 * the same rule). This writes `cancel_requested_at`, a one-way flag, and for
 * a waiting run wakes an executor the way an approval decision does. A
 * `running` run needs no wake: its one continuous executeRun call notices the
 * flag itself between steps (engine.ts's per-step checkpoint).
 *
 * why: the route and the MCP tool are both callers, so the semantics live
 * here once, as with decideApproval/answerQuestion.
 */

import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import type { QueueProducer } from '@renkei/queue';
import { recordAgentRunOutcome } from '@renkei/agents/runs';
import { logger } from '@/lib/logger';
import { whoIs, whichAgent } from '@/lib/log-actor';
import { discardRunJobs } from './run-jobs';

export type RequestCancelRunResult =
  /** invariant: it was queued, and is canceled now. */
  | { outcome: 'canceled' }
  /** invariant: it had started; the engine stops it at its next checkpoint. */
  | { outcome: 'canceling' }
  | { outcome: 'already-final'; status: string }
  | { outcome: 'not-found' };

export async function requestRunCancellation(
  producer: QueueProducer,
  input: {
    agentId: string;
    runId: string;
    /** invariant: the run's owner_subject, whose grants it acts under. */
    ownerSubject: string;
    /** invariant: the owner, or a grantee troubleshooting for them. */
    canceledBySubject: string;
  }
): Promise<RequestCancelRunResult> {
  if (!isUuid(input.runId) || !isUuid(input.agentId)) return { outcome: 'not-found' };
  const runs = getDataStore().agentRuns;
  const run = await runs.findStatus({
    agentId: input.agentId,
    runId: input.runId,
    ownerSubject: input.ownerSubject,
  });
  if (!run) return { outcome: 'not-found' };
  if (
    run.status === 'succeeded' ||
    run.status === 'failed' ||
    run.status === 'stopped' ||
    run.status === 'canceled'
  ) {
    return { outcome: 'already-final', status: run.status };
  }

  // why: false means a worker started it (or it finished) in the gap above;
  // fall through to asking the engine.
  if (run.status === 'queued' && (await runs.cancelQueued(input.runId, input.canceledBySubject))) {
    await discardRunJobs(input.runId);
    await recordAgentRunOutcome({
      agentId: input.agentId,
      runId: input.runId,
      ownerSubject: input.ownerSubject,
      status: 'canceled',
    });
    logger.info('{actor} canceled run {runId} of agent "{agent}" of {owner} before it started', {
      component: 'agents/cancel',
      ...(await whoIs(input.canceledBySubject)),
      ...(await whichAgent(input.agentId)),
      runId: input.runId,
    });
    return { outcome: 'canceled' };
  }

  // invariant: the claim is one-way. The first request wins; a repeat click
  // or a second caller racing it is a no-op rather than a second wake.
  const claimed = await runs.requestCancel(input.runId, input.canceledBySubject);
  if (!claimed) {
    // why: already requested, or it reached a terminal status in the gap
    // above. Either way there is nothing more for this call to do.
    return { outcome: 'canceling' };
  }

  logger.info(
    '{actor} asked to cancel run {runId} of agent "{agent}" of {owner} while it was {status}; the engine stops it next',
    {
      component: 'agents/cancel',
      ...(await whoIs(input.canceledBySubject)),
      ...(await whichAgent(input.agentId)),
      runId: input.runId,
      status: run.status,
    }
  );

  // why: queued and waiting runs have no worker driving them right now.
  // Waking one, the way an approval decision does, gets the flag noticed
  // promptly instead of at the next unrelated poll.
  if (run.status === 'queued' || run.status === 'waiting') {
    await producer.enqueue({
      source: `agents:${input.agentId}`,
      type: 'run',
      payload: { runId: input.runId },
      orderingKey: `agent:${input.agentId}`,
    });
  }

  return { outcome: 'canceling' };
}
