/**
 * invariant: the callers, the agents worker's run sweeps (apps/worker-agents:
 * approval-sweep.ts, maintenance.ts), pass the cutoffs; the store compares
 * against them.
 */

export interface AgentRunRefRecord {
  id: string;
  agentId: string;
}

export interface AgentRunStaleRecord {
  id: string;
  agentId: string;
  ownerSubject: string;
  startedAt: Date | null;
}

export interface AgentRunDeadRecord {
  id: string;
  agentId: string;
  ownerSubject: string;
  status: string;
}

export interface AgentRunSweepStore {
  /** invariant: a wait that ran out at or before `now` is due; soonest first (ties by id). */
  listDueWaiting(now: Date, limit: number): Promise<AgentRunRefRecord[]>;
  /**
   * invariant: false when no card was still suggested: someone decided first.
   * The expired card is decided and archived now, with `{ reason }` as its
   * result.
   */
  expireWaitingCard(runId: string, reason: string): Promise<boolean>;
  /**
   * invariant: decided means approved, declined, expired or answered, at or
   * before `decidedBefore`. One entry per such card, not per run, by run id
   * then card id.
   */
  listWaitingWithDecidedCard(decidedBefore: Date, limit: number): Promise<AgentRunRefRecord[]>;
  /** invariant: last updated at or before `updatedBefore`; by id. */
  listWaitingWithoutCard(updatedBefore: Date, limit: number): Promise<AgentRunRefRecord[]>;
  /**
   * invariant: a run has ended when it is no longer waiting, running or queued.
   * Its still-suggested cards are archived with `{ reason: 'run-ended' }`.
   */
  expireCardsOfEndedRuns(): Promise<number>;
  /**
   * invariant: settled means succeeded, failed, canceled or stopped. Oldest
   * first (ties by id); their steps cascade.
   */
  pruneFinishedBefore(before: Date, limit: number): Promise<number>;
  /** invariant: oldest first (ties by id). */
  listStaleInProgress(createdBefore: Date, limit: number): Promise<AgentRunStaleRecord[]>;
  /**
   * invariant: a live run is dead when it is queued or running and its clock
   * (the latest resume, else creation) started before `clockBefore`; waiting,
   * and its wait ran out before `waitDueBefore`; or waiting with no deadline,
   * and its clock started before `clockBefore`. Oldest first (created, then
   * id).
   *
   * why: a run parked for its owner's sign-in (error_kind `needs-sign-in`) is
   * left out: it waits without a deadline on purpose.
   */
  listDead(
    cutoffs: { clockBefore: Date; waitDueBefore: Date },
    limit: number
  ): Promise<AgentRunDeadRecord[]>;
  /**
   * invariant: one write, finished now. A run someone had asked to cancel
   * becomes canceled with no error, as a cancel the engine carried out reads;
   * any other becomes failed with this error. Null when it had already left
   * queued and running.
   */
  closeAbandoned(
    runId: string,
    failure: { errorKind: string; error: string }
  ): Promise<'failed' | 'canceled' | null>;
}
