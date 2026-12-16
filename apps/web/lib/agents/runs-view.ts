/**
 * security: the visibility rule is applied at the query seam. Two audiences,
 * one schema: status, outcome and timing columns are content-free and safe
 * for any org operator; the turns' `detail` jsonb and the staged batches'
 * actions are content. The owner gets content always; an admin only on a
 * failed run, enough to troubleshoot a broken agent and nothing of a working
 * one's inner life. The projection happens in the functions pages call, so no
 * page can forget to redact: the admin functions never even select what they
 * must not show.
 */

import {
  getDataStore,
  type AgentAdminRecord,
  type Json,
  type RunAudience,
  type RunDetailRecord,
  type RunSummaryRecord,
} from '@renkei/db';
import {
  mergeOpenedDetail,
  parseAgentDefinition,
  parseStoredActions,
  parseStoredResults,
  sealedDetailOf,
  type ActionResult,
  type AgentDefinition,
  type StagedAction,
} from '@renkei/agents';
import { delegateClient } from '@renkei/delegate-client';
import { isUuid } from '@/lib/uuid';
import type { RunViewFilter } from './run-views';
import { unavailableMarker } from '@/lib/chat/content-crypto';
import { unavailableReasonOf } from '@/lib/chat/chat-keys';

export interface RunSummary {
  id: string;
  status: string;
  /**
   * invariant: a few plain words stored in the clear; null when nothing has
   * named it. Screens show it through taskName (lib/bots/task-words.ts), for
   * every audience.
   */
  title: string | null;
  triggerKind: string;
  errorKind: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** invariant: milliseconds, when both ends exist. */
  durationMs: number | null;
  /**
   * invariant: how many times an owner resumed this run from a failure
   * (migration 099).
   */
  resumeCount: number;

  resumedAt: string | null;
}

/**
 * invariant: one model turn of a run is an agent_run_steps row with step_id
 * 'turn'.
 */
export interface AttemptView {
  stepId: string;
  stepIndex: number;
  /** invariant: the turn number, from 1. */
  attempt: number;
  iteration: number;
  status: string;
  outcome: string | null;
  outcomeCode: string | null;
  toolCallCount: number;
  startedAt: string | null;
  finishedAt: string | null;
  /** security: absent means redacted (an admin viewing a non-failed attempt). */
  detail?: Json;
  redacted: boolean;
}

export interface ActionBatchView {
  id: string;

  turn: number;
  status: string;
  /**
   * invariant: why a person had to accept it ('owner' | 'high-risk' |
   * 'policy'); null means auto-accepted.
   */
  reviewReason: string | null;
  acceptedBy: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** security: content, absent when redacted by the same rule as the turns'. */
  summary?: string;
  actions?: StagedAction[];
  results?: ActionResult[];
  comment?: string | null;
  /**
   * invariant: how many actions it held stays visible even when the content
   * is not.
   */
  actionCount: number;
}

export interface RunDetail extends RunSummary {
  /** invariant: the instructions and tools as frozen at the run's start. */
  definition: AgentDefinition | null;

  attempts: AttemptView[];

  batches: ActionBatchView[];
  /** invariant: the run's active-time clock in ms, waits on a person excluded. */
  activeMs: number;
  /**
   * security: the `trigger.*` variables the run started with are content (an
   * email's subject, a message's text), so they cannot be treated as the
   * content-free status columns are. Absent when redacted, by the same rule
   * as the per-attempt detail: the owner always, an admin only on a failed
   * run.
   */
  initialState?: Json;
  initialStateRedacted: boolean;
  /**
   * security: what the owner said to do differently when they last resumed
   * the run is content the owner wrote, so it follows the owner-always,
   * admin-on-failure rule the turn detail does.
   */
  resumeGuidance: string | null;
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function summaryOf(row: RunSummaryRecord): RunSummary {
  return {
    id: row.id,
    status: row.status,
    title: row.title,
    triggerKind: row.triggerKind,
    errorKind: row.errorKind,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
    durationMs:
      row.startedAt && row.finishedAt ? row.finishedAt.getTime() - row.startedAt.getTime() : null,
    resumeCount: row.resumeCount,
    resumedAt: iso(row.resumedAt),
  };
}

/**
 * invariant: the one authoritative list of run statuses. The runs pages'
 * filter tabs, the MCP surface and the query options all read it, so a status
 * added later cannot be missed by one of them.
 */
export const RUN_STATUSES = [
  'queued',
  'running',
  'waiting',
  'succeeded',
  'failed',
  'stopped',
  'canceled',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export function isRunStatus(value: string | undefined): value is RunStatus {
  return RUN_STATUSES.some((status) => status === value);
}

interface RunListOptions {
  status?: RunStatus;
  /**
   * invariant: a quick filter's conditions (run-views.ts runViewFilter)
   * combine with `status`.
   */
  filter?: RunViewFilter;
  /**
   * security: the owner sees everything about their own runs, so their search
   * may read content: the error text, the trigger kind and the trigger input
   * (the payload the run started from, the thing a person remembers about a
   * particular run). An admin's matches the input only on failed runs: a
   * match count over healthy runs' content would leak by side channel what
   * the admin cannot read.
   *
   * invariant: a pasted run id matches exactly.
   */
  q?: string;
  limit?: number;

  offset?: number;
}

async function listRuns(
  agentId: string,
  ownerSubject: string | null,
  audience: RunAudience,
  options: RunListOptions
): Promise<RunSummary[]> {
  if (!isUuid(agentId)) return [];
  const q = options.q?.trim();
  const rows = await getDataStore().agentRuns.list({
    agentId,
    ownerSubject,
    audience,
    ...(options.filter ?? {}),
    ...(options.status ? { status: options.status } : {}),
    ...(q ? { q } : {}),
    ...(q && isUuid(q) ? { matchId: q } : {}),
    limit: options.limit ?? 50,
    ...(options.offset ? { offset: options.offset } : {}),
  });
  return rows.map(summaryOf);
}

export interface LiveRunCount {
  agentId: string;
  status: 'queued' | 'running' | 'waiting';
  count: number;
  oldestCreatedAt: string;
  /**
   * invariant: the oldest of them, for a line that names one task: its title
   * and how it was started.
   */
  oldestTitle: string | null;
  oldestTriggerKind: string;
}

function isLiveStatus(status: string): status is LiveRunCount['status'] {
  return status === 'queued' || status === 'running' || status === 'waiting';
}

/**
 * security: content-free (counts, times and the oldest task's name, which is
 * not sealed), so it is the same for every audience. The caller passes only
 * agents it has already resolved access to: the viewer's own, and those
 * shared with them.
 */
export async function listLiveRunCounts(agentIds: readonly string[]): Promise<LiveRunCount[]> {
  const ids = agentIds.filter(isUuid);
  if (ids.length === 0) return [];
  const rows = await getDataStore().agentRuns.summarizeLive(ids);
  return rows.flatMap((row) =>
    isLiveStatus(row.status)
      ? [
          {
            agentId: row.agentId,
            status: row.status,
            count: row.count,
            oldestCreatedAt: row.oldestCreatedAt.toISOString(),
            oldestTitle: row.oldestTitle,
            oldestTriggerKind: row.oldestTriggerKind,
          },
        ]
      : []
  );
}

export async function listRunsForOwner(
  ownerSubject: string,
  agentId: string,
  options: RunListOptions = {}
): Promise<RunSummary[]> {
  return listRuns(agentId, ownerSubject, 'owner', options);
}

/**
 * security: the content half of a finished attempt is one `uenc1:` envelope
 * under the owner's automation key. The delegate opens it as the run's owner
 * for whoever may read the row: the owner through their session, an admin on
 * a failed run through the owner's automation delegation, which is the key
 * the run itself wrote under.
 *
 * why: when that delegation is not live (the owner has not signed in for a
 * month, or has paused their agents) the row renders the marker the chat uses
 * for a locked row, in place of the summary, rather than failing the page.
 * Rows without an envelope (pauses, rows from before sealing) pass through as
 * they are.
 */
async function openAttemptDetails<T extends { detail: Json | null }>(
  ownerSubject: string,
  rows: T[]
): Promise<T[]> {
  const envelopes = rows.map((row) => sealedDetailOf(row.detail));
  const stored = envelopes.flatMap((envelope) => (envelope === null ? [] : [envelope]));
  if (stored.length === 0) return rows;
  const opened = await delegateClient().openForSubject(ownerSubject, stored);
  const marker = opened.ok
    ? unavailableMarker('failed')
    : unavailableMarker(unavailableReasonOf(opened.err.type));
  let next = 0;
  return rows.map((row, index) => {
    if (envelopes[index] === null) return row;
    const plaintext = opened.ok ? (opened.val[next] ?? null) : null;
    next += 1;
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return { ...row, detail: mergeOpenedDetail(row.detail, plaintext, marker) as Json };
  });
}

/**
 * invariant: a run's last turn is where a finished task's answer is kept
 * (lib/bots/task-story.ts reads it out). A run with no turn yet has no entry.
 *
 * security: opened as the owner, for the owner's own list of tasks and
 * whoever the owner shared the bot with to manage.
 */
export async function listLastTurnsForOwner(
  ownerSubject: string,
  runIds: readonly string[]
): Promise<Map<string, Json | null>> {
  const ids = runIds.filter(isUuid);
  if (ids.length === 0) return new Map();
  const rows = await getDataStore().agentRuns.listLastTurns(ids);
  const opened = await openAttemptDetails(ownerSubject, rows);
  return new Map(opened.map((row) => [row.runId, row.detail]));
}

async function runDetail(record: RunDetailRecord, audience: RunAudience): Promise<RunDetail> {
  const storedRows = record.steps;
  // security: the visibility rule. Content for the owner always; for an admin
  // only when the run failed (troubleshooting is their job, reading a working
  // agent's content is not). A run's turns are one conversation, so the rule
  // is the run's, not the turn's. Only what this audience may see is opened:
  // an admin's view of a working run never asks the delegate.
  const contentVisible = audience === 'owner' || record.status === 'failed';
  const contentRows = contentVisible ? storedRows : [];
  const openedById = new Map(
    (await openAttemptDetails(record.ownerSubject, contentRows)).map(
      (row) => [`${row.stepId}:${row.iteration}:${row.attempt}`, row.detail] as const
    )
  );
  const attemptRows = storedRows.map((row) => ({
    ...row,
    detail: openedById.get(`${row.stepId}:${row.iteration}:${row.attempt}`) ?? row.detail,
  }));

  return {
    ...summaryOf(record),
    definition: parseAgentDefinition(record.definitionSnapshot),
    activeMs: record.activeMs,
    ...(contentVisible && record.initialState !== null
      ? { initialState: record.initialState }
      : {}),
    initialStateRedacted: !contentVisible,
    resumeGuidance: contentVisible ? record.resumeGuidance : null,
    batches: record.batches.map((row) => {
      const actions = parseStoredActions(row.actions);
      return {
        id: row.id,
        turn: row.turn,
        status: row.status,
        reviewReason: row.reviewReason,
        acceptedBy: row.acceptedBy,
        createdAt: row.createdAt.toISOString(),
        finishedAt: iso(row.finishedAt),
        actionCount: actions.length,
        ...(contentVisible
          ? {
              summary: row.summary,
              actions,
              results: parseStoredResults(row.results),
              comment: row.comment,
            }
          : {}),
      };
    }),
    attempts: attemptRows.map((row) => ({
      stepId: row.stepId,
      stepIndex: row.stepIndex,
      attempt: row.attempt,
      iteration: row.iteration,
      status: row.status,
      outcome: row.outcome,
      outcomeCode: row.outcomeCode,
      toolCallCount: row.toolCallCount,
      startedAt: iso(row.startedAt),
      finishedAt: iso(row.finishedAt),
      ...(contentVisible && row.detail !== null ? { detail: row.detail } : {}),
      redacted: !contentVisible,
    })),
  };
}

export async function getRunForOwner(
  ownerSubject: string,
  agentId: string,
  runId: string
): Promise<RunDetail | null> {
  if (!isUuid(agentId) || !isUuid(runId)) return null;
  const record = await getDataStore().agentRuns.findDetail({
    agentId,
    runId,
    ownerSubject,
    audience: 'owner',
  });
  return record ? runDetail(record, 'owner') : null;
}

/**
 * security: admin oversight sees any agent's runs: statuses always, content
 * on failures.
 */
export async function listRunsForAdmin(
  agentId: string,
  options: RunListOptions = {}
): Promise<RunSummary[]> {
  return listRuns(agentId, null, 'admin', options);
}

/**
 * security: the store withholds the trigger payload and resume note of a
 * non-failed run from this audience at the query itself, so content an admin
 * may not see never leaves the database. runDetail applies the same rule
 * again to the turns and batches.
 */
export async function getRunForAdmin(agentId: string, runId: string): Promise<RunDetail | null> {
  if (!isUuid(agentId) || !isUuid(runId)) return null;
  const record = await getDataStore().agentRuns.findDetail({
    agentId,
    runId,
    ownerSubject: null,
    audience: 'admin',
  });
  return record ? runDetail(record, 'admin') : null;
}

export interface AdminAgentRow {
  id: string;
  name: string;
  ownerSubject: string;
  ownerEmail: string | null;
  enabled: boolean;
  descriptionStatus: string;
  lastRunAt: string | null;
}

export interface AdminAgentDetail extends AdminAgentRow {
  description: string | null;
}

function adminRowOf(record: AgentAdminRecord): AdminAgentDetail {
  return {
    id: record.id,
    name: record.name,
    ownerSubject: record.ownerSubject,
    ownerEmail: record.ownerEmail,
    enabled: record.enabled,
    description: record.description,
    descriptionStatus: record.descriptionStatus,
    lastRunAt: iso(record.lastRunAt),
  };
}

export async function getAgentForAdmin(agentId: string): Promise<AdminAgentDetail | null> {
  if (!isUuid(agentId)) return null;
  const record = await getDataStore().agents.findForAdmin(agentId);
  return record ? adminRowOf(record) : null;
}

/**
 * why: run and failure tallies come from the run log (agent_run_log), not
 * from here: run rows are pruned by retention, the log is not.
 */
async function listAgentRows(ownerSubject: string | null): Promise<AdminAgentRow[]> {
  const records = await getDataStore().agents.listForAdmin({ ownerSubject });
  return records.map((record) => {
    const { description: _description, ...row } = adminRowOf(record);
    return row;
  });
}

export async function listAgentsForAdmin(): Promise<AdminAgentRow[]> {
  return listAgentRows(null);
}

export async function listAgentsForOwner(ownerSubject: string): Promise<AdminAgentRow[]> {
  return listAgentRows(ownerSubject);
}

export const QUEUE_PANEL_LIMIT = 50;

/**
 * invariant: live jobs come oldest first, the jobs the queue gave up on most
 * recent first.
 *
 * security: content-free (ids, states, delivery counts and the last error),
 * so any viewer the caller resolved access for may see it.
 */
export async function listAgentQueue(agentId: string): Promise<{
  jobs: {
    id: string;
    type: string;
    runId: string | null;
    batchId: string | null;
    status: string;
    attempts: number;
    lockedAt: string | null;
    runAfter: string;
    lastError: string | null;
    createdAt: string;
  }[];
  dead: {
    id: string;
    type: string;
    runId: string | null;
    batchId: string | null;
    attempts: number;
    lastError: string | null;
    deadAt: string;
  }[];
}> {
  if (!isUuid(agentId)) return { jobs: [], dead: [] };
  const queues = getDataStore().queues;
  const [jobs, dead] = await Promise.all([
    queues.listAgentJobs(agentId, QUEUE_PANEL_LIMIT),
    queues.listAgentDeadLetters(agentId, 10),
  ]);
  return {
    jobs: jobs.map((job) => ({
      id: job.id,
      type: job.type,
      runId: job.runId,
      batchId: job.batchId,
      status: job.status,
      attempts: job.attempts,
      lockedAt: iso(job.lockedAt),
      runAfter: job.runAfter.toISOString(),
      lastError: job.lastError,
      createdAt: job.createdAt.toISOString(),
    })),
    dead: dead.map((job) => ({
      id: job.id,
      type: job.type,
      runId: job.runId,
      batchId: job.batchId,
      attempts: job.attempts,
      lastError: job.lastError,
      deadAt: job.deadAt.toISOString(),
    })),
  };
}
