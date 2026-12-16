import type { Json } from '../../../db.types';
import type { AgentRunSweepStore } from './sweep-types';

/** security: the owner sees content; an operator sees it only on failed runs. */
export type RunAudience = 'owner' | 'admin';

/** invariant: content-free columns only, safe for every audience. */
export interface RunSummaryRecord {
  id: string;
  agentId: string;
  status: string;
  /**
   * invariant: stored in the clear. Null when nothing has named the task (the
   * screen then says how it reached the agent).
   */
  title: string | null;
  triggerKind: string;
  errorKind: string | null;
  error: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  resumeCount: number;
  resumedAt: Date | null;
}

export interface AgentLiveRunsRecord {
  agentId: string;
  status: string;
  count: number;
  oldestCreatedAt: Date;
  /**
   * invariant: the oldest by created, then id; the title is null when it has
   * none.
   *
   * why: so a line about one task can name it.
   */
  oldestTitle: string | null;
  oldestTriggerKind: string;
}

export interface OrgLiveRunRecord {
  id: string;
  agentId: string;
  agentName: string;
  ownerSubject: string;
  /** invariant: null when no identity row has one. */
  ownerEmail: string | null;
  status: string;
  /** Why a waiting run waits, when it says: `needs-sign-in` for a run parked for its owner's key. */
  errorKind: string | null;
  title: string | null;
  triggerKind: string;
  createdAt: Date;
  startedAt: Date | null;
  resumedAt: Date | null;
  cancelRequestedAt: Date | null;
}

/** invariant: `detail` is as stored, its content half sealed. */
export interface RunStepRecord {
  stepId: string;
  stepIndex: number;
  attempt: number;
  iteration: number;
  status: string;
  outcome: string | null;
  outcomeCode: string | null;
  toolCallCount: number;
  detail: Json | null;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export interface RunBatchRecord {
  id: string;
  turn: number;
  status: string;
  reviewReason: string | null;
  acceptedBy: string | null;
  summary: string;
  actions: Json;
  results: Json;
  comment: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

/**
 * security: for the admin audience the trigger input and resume guidance come
 * back only on a failed run. Otherwise they never leave the database (null in
 * their place).
 */
export interface RunDetailRecord extends RunSummaryRecord {
  ownerSubject: string;
  definitionSnapshot: Json | null;
  initialState: Json | null;
  resumeGuidance: string | null;
  activeMs: number;
  /** invariant: by step index, iteration, attempt (ties by step id). */
  steps: RunStepRecord[];
  /** invariant: by turn. */
  batches: RunBatchRecord[];
}

export interface PendingCardRecord {
  cardId: string;
  runId: string | null;
  title: string;
  summary: string;
  suggestedAction: Json | null;
  createdAt: Date;
  agentId: string;
  agentName: string;
  waitingUntil: Date | null;
}

export interface CardRecord {
  id: string;
  kind: string;
  status: string;
  runId: string | null;
  summary: string;
  suggestedAction: Json | null;
}

export interface AgentRunNewInput {
  id: string;
  agentId: string;
  ownerSubject: string;
  triggerId: string | null;
  triggerKind: string;
  triggeredBySubject: string | null;
  parentRunId: string | null;
  /** invariant: ancestor agent ids; `depth` is its length. */
  lineage: string[];
  definitionSnapshot: unknown;
  llmModelId: string | null;
  initialState: Record<string, unknown> | null;
  /** invariant: already cleaned by the caller; left out or null for none. */
  title?: string | null;
}

export interface AgentRunLogRecord {
  runId: string;
  agentId: string;
  ownerSubject: string;
  triggerKind: string;
  status: string;
  createdAt: Date;
  finishedAt: Date | null;
  errorKind: string | null;
  outcomeCode: string | null;
  error: string | null;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  attempts: number;
  /** invariant: null when no person asked for the task. */
  askedBySubject: string | null;
  /** invariant: null when no bot handed it the task. */
  askedByAgentId: string | null;
}

export interface AgentRunOutcomeInput {
  runId: string;
  agentId: string;
  ownerSubject: string;
  status: string;
  /** invariant: already clipped by the caller; null unless the run failed. */
  errorKind: string | null;
  error: string | null;
  /**
   * invariant: when true, only the newest failed attempt's outcome code is kept
   * (clipped to 64).
   */
  failed: boolean;
}

export type * from './sweep-types';

export interface AgentRunStore extends AgentRunSweepStore {
  /**
   * invariant: newest first (ties by id), at most `limit`. `ownerSubject`
   * narrows to the owner's runs (the owner's pages); null reads every run of
   * the agent (the operator's).
   *
   * invariant: `q` matches, case-insensitively and literally, the title, the
   * error text, the trigger kind, or the trigger input's JSON text; `matchId`
   * (a run id the caller recognised in the search) matches exactly as well.
   *
   * security: for the admin audience `q` reads the trigger input only on failed
   * runs.
   */
  list(options: {
    agentId: string;
    ownerSubject: string | null;
    audience: RunAudience;
    status?: string;
    /** invariant: with `status`, both must hold. */
    statuses?: readonly string[];
    errorKinds?: readonly string[];
    /** invariant: a run with no error kind stays. */
    excludeErrorKinds?: readonly string[];
    /**
     * invariant: the clock is the latest resume when there was one, else
     * creation: the stuck-run rule's clock.
     */
    clockStartedBefore?: Date;
    q?: string;
    matchId?: string;
    limit: number;
    /** invariant: pages through the same order; default 0. */
    offset?: number;
  }): Promise<RunSummaryRecord[]>;
  /**
   * invariant: live means queued, running or waiting. One row per agent and
   * status, by agent id, then status; an agent with no live run has no row.
   *
   * why: a run waiting on the answer of a bot it handed work to (error kind
   * 'awaiting-teammate') is counted as running: it waits on no person.
   *
   * security: content-free apart from the oldest run's title, which is not
   * sealed, so the caller's access check on the agents is enough.
   */
  summarizeLive(agentIds: readonly string[]): Promise<AgentLiveRunsRecord[]>;
  /**
   * invariant: live means queued, running or waiting. Oldest first (created,
   * then id).
   *
   * security: content-free apart from the title, which is not sealed. The
   * caller checks the operator role.
   */
  listLiveForOrg(options: {
    statuses?: readonly string[];
    limit: number;
    offset?: number;
  }): Promise<OrgLiveRunRecord[]>;
  /** invariant: by status. */
  countLiveForOrg(): Promise<{ status: string; count: number }[]>;
  /** invariant: scoped like `list`. */
  findDetail(options: {
    agentId: string;
    runId: string;
    ownerSubject: string | null;
    audience: RunAudience;
  }): Promise<RunDetailRecord | null>;
  /**
   * invariant: the newest undecided approval or question card, and only on a
   * run that is this owner's.
   */
  findPauseCard(
    runId: string,
    ownerSubject: string
  ): Promise<{
    id: string;
    kind: string;
    status: string;
    summary: string;
    suggestedAction: Json | null;
  } | null>;
  /** invariant: scoped to the agent, and to the owner when given. */
  findStatus(options: {
    agentId: string;
    runId: string;
    ownerSubject?: string;
  }): Promise<{ id: string; status: string; ownerSubject: string } | null>;
  /** invariant: scoped to the agent and owner. */
  findRestartSource(options: {
    agentId: string;
    runId: string;
    ownerSubject: string;
  }): Promise<RunRestartSourceRecord | null>;
  /**
   * invariant: only while the run is still queued. False when it had left
   * queued (a worker started it in the meantime, or it had already finished). A
   * cancel request already recorded is kept.
   */
  cancelQueued(runId: string, bySubject: string): Promise<boolean>;
  /**
   * invariant: the operator's override, in one transaction: a live run straight
   * to canceled with the given error, and its running attempt rows closed out
   * as canceled. A cancel request already recorded is kept. False when the run
   * was no longer live.
   */
  forceCancel(
    runId: string,
    input: { bySubject: string; errorKind: string; error: string }
  ): Promise<boolean>;
  /**
   * invariant: a live run (queued, running, waiting) is flagged once: false
   * when it was already flagged or is no longer live.
   */
  requestCancel(runId: string, bySubject: string): Promise<boolean>;
  /**
   * invariant: only waiting runs with this error kind go back to queued, their
   * error cleared; returned by id.
   */
  requeueWaiting(
    ownerSubject: string,
    errorKind: string
  ): Promise<{ id: string; agentId: string }[]>;
  /** invariant: undecided, unarchived cards only; oldest first (ties by id), at most `limit`. */
  listPendingCards(
    subject: string,
    options: { kind: string; agentId?: string; limit: number }
  ): Promise<PendingCardRecord[]>;
  findCard(cardId: string, subject: string): Promise<CardRecord | null>;
  /**
   * invariant: a decided card is archived at once. False when it was no longer
   * undecided: someone else won.
   */
  claimCard(
    cardId: string,
    decision: { status: string; result: Json; decidedBy: string }
  ): Promise<boolean>;
  findRunAgent(runId: string): Promise<{ id: string; agentId: string } | null>;
  /** invariant: whoever owns the run. */
  findRunOrigin(runId: string): Promise<{ agentId: string; triggerKind: string } | null>;
  /**
   * invariant: whoever owns the run. A null `error` is a run with none; a null
   * answer is no such run.
   */
  findRunError(runId: string): Promise<{ error: string | null } | null>;
  /**
   * invariant: the window is the `days` before `now`. Failed runs come from the
   * durable log, newest first (ties by run id), at most `maxFailures`; the
   * statistics are over settled runs; the tool-call profile is over retained
   * turns (each turn's `detail.toolCalls`, free calls left out), most calls
   * first (ties by tool), at most `maxTools`.
   */
  optimizationEvidence(options: {
    ownerSubject: string;
    agentId: string;
    days: number;
    maxFailures: number;
    maxTools: number;
    now: Date;
  }): Promise<OptimizationEvidenceRecord>;
  /** invariant: after `since`, not at it. With no scope, everyone's runs. */
  countCreatedSince(
    since: Date,
    scope?: { ownerSubject?: string; triggerId?: string }
  ): Promise<number>;
  createQueued(run: AgentRunNewInput): Promise<void>;
  /** why: for a queued row whose message never landed. */
  deleteRun(runId: string): Promise<number>;
  logRunCreated(entry: {
    runId: string;
    agentId: string;
    ownerSubject: string;
    triggerKind: string;
    status: string;
    /** invariant: null when no person asked (a watch, the clock, another system). */
    askedBySubject: string | null;
    /** invariant: null when no bot handed it the task. */
    askedByAgentId: string | null;
  }): Promise<void>;
  /** invariant: the newest (ties by id, descending). */
  findInProgress(agentId: string): Promise<{ id: string; status: string } | null>;
  /** invariant: null unless the run is this agent's and this owner's. */
  findForResume(
    runId: string,
    agentId: string,
    ownerSubject: string
  ): Promise<{ status: string; error: string | null; errorKind: string | null } | null>;
  /**
   * invariant: only a FAILED run; false when it was not. Failure, timing,
   * budget and cancel flags are cleared, and the resume recorded (time, who,
   * count + 1, guidance, the failure it replaces).
   */
  markResumed(
    runId: string,
    resume: { resumedBy: string; guidance: string | null; failure: string | null }
  ): Promise<boolean>;
  /**
   * why: undoes a resume whose message never landed. Only a still-'queued' run
   * goes back to failed.
   */
  restoreFailure(
    runId: string,
    failure: { error: string | null; errorKind: string | null }
  ): Promise<void>;
  findRunLog(runId: string): Promise<AgentRunLogRecord | null>;
  markLogQueued(runId: string): Promise<void>;
  /**
   * invariant: an upsert: the row is written even when creation's insert was
   * missed. What the run cost comes from its attempts (agent_run_steps): summed
   * tokens and tool calls, the attempt count, and for a failure the newest
   * failed attempt's outcome code.
   */
  recordOutcome(outcome: AgentRunOutcomeInput): Promise<void>;

  // invariant: in the executor's own reads and writes below (worker-agents:
  // engine, actions), every write stamps `updated_at`, and "now" is the
  // database's clock.

  findForExecution(runId: string): Promise<AgentRunExecutionRecord | null>;
  /** invariant: only the fields given are written. */
  updateExecution(runId: string, patch: AgentRunExecutionPatch): Promise<void>;
  /**
   * invariant: the name a run was given when it was created stays. False when
   * it already had one or there is no such run.
   */
  nameIfUnnamed(runId: string, title: string): Promise<boolean>;
  findCancelState(
    runId: string
  ): Promise<{ status: string; cancelRequestedAt: Date | null } | null>;
  /** invariant: `lineage` comes back as stored. */
  findChainLink(runId: string): Promise<{
    triggerKind: string;
    parentRunId: string | null;
    lineage: Json;
    ownerSubject: string;
  } | null>;
  /** invariant: by attempt (ties by id). */
  listTurns(runId: string, stepId: string): Promise<AgentRunTurnRecord[]>;
  /**
   * invariant: the last model turn is the highest attempt (ties by the higher
   * id), where a finished task's answer is kept. By run id; a run with no turn
   * yet has no entry.
   *
   * security: the detail is as stored, sealed content and all; the caller opens
   * it for whoever may read it.
   */
  listLastTurns(runIds: readonly string[]): Promise<{ runId: string; detail: Json | null }[]>;
  /**
   * invariant: a row opens running, started now, iteration 0, step index =
   * attempt.
   *
   * why: a second row for the same (run, step, iteration, attempt) is refused
   * (23505), the tripwire against two executors of one run.
   */
  openTurn(turn: AgentRunTurnInput): Promise<void>;
  writeTurn(turnId: string, write: AgentRunTurnWrite): Promise<void>;
  /** invariant: only the run's running and waiting rows. */
  closeOpenTurns(runId: string, status: string): Promise<void>;
  /**
   * invariant: one transaction: the run ends with no deadline, finished now,
   * and every row still running or waiting is canceled.
   */
  finishExecution(
    runId: string,
    outcome: { status: string; errorKind: string | null; error: string | null }
  ): Promise<void>;
  /**
   * invariant: one transaction: the run canceled and finished, its undecided
   * cards expired with `{ reason }` as their result, its proposed batches
   * expired, its running and waiting rows canceled.
   */
  cancelWaiting(runId: string, reason: string): Promise<void>;
  /** invariant: a second batch for the same (run, turn) is refused (23505). */
  stageBatch(batch: AgentRunNewBatchInput): Promise<void>;
  findBatchState(batchId: string): Promise<AgentRunBatchStateRecord | null>;
  /** invariant: false when the batch was no longer proposed: someone else moved it first. */
  settleProposedBatch(
    batchId: string,
    decision: {
      status: string;
      acceptedBy: string | null;
      decidedBy: string | null;
      comment: string | null;
    }
  ): Promise<boolean>;
  /** invariant: only an accepted or executing batch. */
  expireLiveBatch(batchId: string, comment: string): Promise<void>;
  /** invariant: false when the batch was not accepted. */
  claimBatch(batchId: string): Promise<boolean>;
  /** invariant: with no results only the touch is written, which says a call began. */
  saveBatchProgress(batchId: string, results?: unknown): Promise<void>;
  completeBatch(batchId: string, results: unknown): Promise<void>;
  /**
   * invariant: one card per (run, step, iteration 0, attempt). False when it
   * already has one: a racing executor raised it.
   */
  raiseTurnCard(card: AgentRunTurnCardInput): Promise<boolean>;
  /** invariant: iteration 0; ties by id. */
  findTurnCard(
    runId: string,
    stepId: string,
    attempt: number
  ): Promise<{
    id: string;
    status: string;
    result: Json | null;
    decidedBy: string | null;
  } | null>;
  /** invariant: false when the card was decided meanwhile. */
  expireCard(cardId: string, result: unknown): Promise<boolean>;
}

export interface AgentRunExecutionRecord {
  id: string;
  agentId: string;
  ownerSubject: string;
  definitionSnapshot: Json | null;
  llmModelId: string | null;
  initialState: Json | null;
  status: string;
  startedAt: Date | null;
  waitingUntil: Date | null;
  cancelRequestedAt: Date | null;
  resumedAt: Date | null;
  resumeGuidance: string | null;
  resumeFailure: string | null;
  errorKind: string | null;
  title: string | null;
  triggerKind: string;
  /** invariant: who pressed Run (a manual run); null for a machine start. */
  triggeredBySubject: string | null;
  parentRunId: string | null;
  activeMs: number;
}

/** invariant: a field left out is left as it is. */
export interface AgentRunExecutionPatch {
  status?: string;
  startedAt?: Date;
  waitingUntil?: Date | null;
  llmModelId?: string | null;
  errorKind?: string | null;
  error?: string | null;
  activeMs?: number;
}

/** invariant: `detail` is as stored. */
export interface AgentRunTurnRecord {
  id: string;
  attempt: number;
  status: string;
  createdAt: Date;
  toolCallCount: number;
  detail: Json | null;
}

/** invariant: `detail` is JSON text, its content half already sealed. */
export interface AgentRunTurnInput {
  id: string;
  runId: string;
  stepId: string;
  attempt: number;
  detail: string;
}

/** invariant: `detail` is JSON text. */
export interface AgentRunTurnWrite {
  status: string;
  toolCallCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number | null;
  cacheWriteInputTokens: number | null;
  outcome: string | null;
  detail: string;
  /** invariant: true stamps finished_at now, for a row that is neither running nor waiting. */
  finished: boolean;
}

/** invariant: `actions` is stored as JSON. */
export interface AgentRunNewBatchInput {
  id: string;
  runId: string;
  agentId: string;
  ownerSubject: string;
  turn: number;
  status: string;
  summary: string;
  actions: unknown;
  reviewReason: string | null;
  acceptedBy: string | null;
  /** invariant: true stamps decided_at now (an auto-accepted batch). */
  decided: boolean;
  waitingUntil: Date | null;
}

export interface AgentRunBatchStateRecord {
  id: string;
  runId: string;
  agentId: string;
  ownerSubject: string;
  status: string;
  actions: Json;
  results: Json;
  acceptedBy: string | null;
  comment: string | null;
  waitingUntil: Date | null;
  updatedAt: Date;
  runStatus: string;
  runCancelRequestedAt: Date | null;
  agentName: string;
  /** invariant: `runTriggeredBySubject` is set only when a person started the run. */
  runTriggerKind: string;
  runTriggeredBySubject: string | null;
}

/** invariant: stored with source 'agents', suggested, no evidence. */
export interface AgentRunTurnCardInput {
  id: string;
  kind: string;
  title: string;
  summary: string;
  /** invariant: stored as JSON. */
  suggestedAction: unknown;
  ownerSubject: string;
  agentId: string;
  runId: string;
  stepId: string;
  attempt: number;
}

export interface RunRestartSourceRecord {
  id: string;
  status: string;
  /** invariant: a task started again keeps its name. */
  title: string | null;
  triggerKind: string;
  triggerId: string | null;
  /** invariant: the trigger.* variables the run started with, as stored. */
  initialState: Json | null;
}

export interface OptimizationEvidenceRecord {
  failures: {
    createdAt: Date;
    triggerKind: string;
    errorKind: string | null;
    outcomeCode: string | null;
    error: string | null;
    inputTokens: number;
    outputTokens: number;
    toolCalls: number;
  }[];
  /**
   * invariant: over succeeded, failed and stopped runs; averages and the max
   * are null without any.
   */
  stats: {
    runs: number;
    succeeded: number;
    failed: number;
    avgTokens: number | null;
    maxTokens: number | null;
    avgTurns: number | null;
    avgCalls: number | null;
  };
  tools: { tool: string; calls: number; failed: number }[];
}
