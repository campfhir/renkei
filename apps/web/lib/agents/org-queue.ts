/**
 * security: content-free reads for the operator's queue page
 * (app/(app)/admin/agents/queue). Both callers gate on ROLE_OPERATOR.
 */

import { getDataStore } from '@renkei/db';
import { forceHaltRun } from './force-halt';
import { isUuid } from '@/lib/uuid';

export const ORG_QUEUE_PAGE_SIZE = 50;
/** invariant: the most runs one halt request takes: two pages' worth. */
export const MAX_ORG_HALT = 100;
/**
 * invariant: runs one "halt all" request halts; the page asks again until
 * none are left.
 */
export const ALL_HALT_BATCH = 200;

export interface OrgQueueRunView {
  id: string;
  agentId: string;
  agentName: string;
  ownerSubject: string;
  ownerEmail: string | null;
  status: string;
  /** invariant: null when the task has no name. */
  title: string | null;
  triggerKind: string;
  createdAt: string;
  startedAt: string | null;
  resumedAt: string | null;
  cancelRequestedAt: string | null;
}

const iso = (date: Date | null) => (date ? date.toISOString() : null);

export async function listOrgQueue(options: {
  statuses?: readonly string[];
  limit: number;
  offset: number;
}): Promise<OrgQueueRunView[]> {
  const rows = await getDataStore().agentRuns.listLiveForOrg(options);
  return rows.map((row) => ({
    id: row.id,
    agentId: row.agentId,
    agentName: row.agentName,
    ownerSubject: row.ownerSubject,
    ownerEmail: row.ownerEmail,
    status: row.status,
    title: row.title,
    triggerKind: row.triggerKind,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    resumedAt: iso(row.resumedAt),
    cancelRequestedAt: iso(row.cancelRequestedAt),
  }));
}

export async function countOrgQueue(): Promise<{ status: string; count: number }[]> {
  return getDataStore().agentRuns.countLiveForOrg();
}

export interface OrgHaltResult {
  halted: string[];
  refused: { runId: string; error: string }[];
}

/**
 * invariant: one at a time (force-halt.ts); a run that already finished or is
 * gone is reported, not fatal.
 */
export async function haltRunsAsOperator(
  runs: readonly { agentId: string; runId: string }[],
  bySubject: string
): Promise<OrgHaltResult> {
  const result: OrgHaltResult = { halted: [], refused: [] };
  for (const { agentId, runId } of runs) {
    if (!isUuid(agentId) || !isUuid(runId)) {
      result.refused.push({ runId, error: 'Not found.' });
      continue;
    }
    const outcome = await forceHaltRun({ agentId, runId, haltedBySubject: bySubject });
    if (outcome.outcome === 'halted') result.halted.push(runId);
    else if (outcome.outcome === 'not-found') result.refused.push({ runId, error: 'Not found.' });
    else {
      result.refused.push({
        runId,
        error: `This task already ${outcome.status === 'canceled' ? 'was canceled' : outcome.status}.`,
      });
    }
  }
  return result;
}

/**
 * invariant: takes the oldest ALL_HALT_BATCH live runs (of `statuses`, or
 * every live status) and returns how many still match afterwards. Halted and
 * refused runs both leave the live list, so the next batch starts from the
 * oldest again.
 */
export async function haltAllMatching(
  statuses: readonly string[] | undefined,
  bySubject: string
): Promise<OrgHaltResult & { remaining: number }> {
  const batch = await listOrgQueue({
    ...(statuses ? { statuses } : {}),
    limit: ALL_HALT_BATCH,
    offset: 0,
  });
  const result = await haltRunsAsOperator(
    batch.map((run) => ({ agentId: run.agentId, runId: run.id })),
    bySubject
  );
  const remaining = (await countOrgQueue())
    .filter((row) => !statuses || statuses.includes(row.status))
    .reduce((sum, row) => sum + row.count, 0);
  return { ...result, remaining };
}
