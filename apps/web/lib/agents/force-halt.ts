/**
 * why: the escape hatch for a run the normal machinery will never close.
 * `cancel_requested_at` (run-cancellation.ts) only reaches a live executor; a
 * run whose worker has wedged (not crashed, not merely slow) never rereads
 * it. The stuck-run janitor (apps/worker-agents/src/maintenance.ts) closes an
 * abandoned run only once its agent_jobs row is gone and it has sat for two
 * hours. A run whose row is still 'processing' (a stale claim not yet
 * reclaimed, or a reclaim that keeps rehanging on the same bug) is invisible
 * to it on purpose, so the janitor never races a worker that is still alive.
 * Restarting the container does not help either: the row only becomes
 * claimable once its lease goes stale, and a fresh worker rehangs on the same
 * bug.
 *
 * invariant: this is the deliberate exception to "run-status transitions
 * belong to the engine alone" (run-cancellation.ts, approvals.ts), for
 * exactly the case that rule cannot reach.
 *
 * invariant: it clears the run's agent_jobs row, live or dead-lettered, so a
 * stale-claim reclaim or a later dead-letter requeue can never resume or
 * double-process a run closed out from under it. It closes out any 'running'
 * agent_run_steps row as finalizeRun's own cleanup does (engine.ts);
 * otherwise the timeline would show the run as Canceled while its last
 * attempt sits forever as "Running".
 *
 * why: that row is marked canceled rather than deleted. Force-halt exists
 * because the attempt looked stuck, so its started_at and which step it was
 * on are the evidence worth keeping. A 'waiting' row (parked behind an
 * approval or a question) is left alone on purpose: it already carries a
 * complete summary, and the engine's own graceful-cancel path for a waiting
 * run leaves it untouched too.
 */

import { getDataStore } from '@renkei/db';
import { recordAgentRunOutcome } from '@renkei/agents/runs';
import { logger } from '@/lib/logger';
import { whoIs, whichAgent } from '@/lib/log-actor';
import { discardRunJobs } from './run-jobs';

export type ForceHaltRunResult =
  { outcome: 'halted' } | { outcome: 'already-final'; status: string } | { outcome: 'not-found' };

/**
 * invariant: the same whoever halted it (an operator, or the owner side
 * through run-halt.ts).
 */
const HALTED_ERROR = 'Halted — the task was stuck and not making progress.';

export async function forceHaltRun(input: {
  agentId: string;
  runId: string;
  /** invariant: recorded the same way a graceful cancel would be. */
  haltedBySubject: string;
}): Promise<ForceHaltRunResult> {
  const errorKind = 'force_halted';
  const error = HALTED_ERROR;
  const runs = getDataStore().agentRuns;
  const run = await runs.findStatus({ agentId: input.agentId, runId: input.runId });
  if (!run) return { outcome: 'not-found' };
  if (
    run.status === 'succeeded' ||
    run.status === 'failed' ||
    run.status === 'stopped' ||
    run.status === 'canceled'
  ) {
    return { outcome: 'already-final', status: run.status };
  }

  const claimed = await runs.forceCancel(input.runId, {
    bySubject: input.haltedBySubject,
    errorKind,
    error,
  });
  if (!claimed) {
    // why: the run reached a terminal status in the gap above, so nothing is
    // left to force.
    return { outcome: 'already-final', status: run.status };
  }

  await discardRunJobs(input.runId);

  logger.warn(
    '{actor} halted run {runId} of agent "{agent}" of {owner}, which was stuck while {status}; its queued jobs were discarded',
    {
      component: 'agents/halt',
      ...(await whoIs(input.haltedBySubject)),
      ...(await whichAgent(input.agentId)),
      runId: input.runId,
      status: run.status,
    }
  );

  // why: best-effort, same posture as the janitor: the status flip above is
  // what matters, the usage and history ledger is secondary.
  await recordAgentRunOutcome({
    agentId: input.agentId,
    runId: input.runId,
    ownerSubject: run.ownerSubject,
    status: 'canceled',
    errorKind,
    error,
  });

  return { outcome: 'halted' };
}
