/**
 * invariant: the web process touches no embeddings endpoint and no model. It
 * enqueues the first `knowledge/reindex.batch` link and the embedding worker
 * chains the rest (apps/worker/src/handlers/knowledge-reindex.ts). Pause stops
 * the chain after its in-flight link without discarding progress.
 *
 * why: one active run per kind per org. A second 'start' while one is running
 * is answered 409 rather than doubled, since two chains over the same rows
 * would do the same work twice and race on the tallies.
 *
 * why: resume picks a paused or failed run back up from its own stored
 * `cursor`. `embed` is the one kind where a fresh run at cursor null would
 * silently redo every chunk the run already got through; a rate limit stopping
 * a run partway is the case that motivated this. `lexical` and `keywords` have
 * no real cursor (they select the rows still NULL), so resuming them re-enters
 * the same idempotent sweep a fresh run would.
 */

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { embeddingJobsQueue } from '@renkei/queue';
import { getOrgSettings } from '@renkei/settings';
import { isReindexKind, REINDEX_KINDS, resolveEmbeddingProvider } from '@renkei/knowledge';
import type { ReindexKind } from '@renkei/knowledge';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

/** why: enough to show each kind's latest run. */
const RECENT_RUNS = 12;

export interface ReindexRunView {
  id: string;
  kind: ReindexKind;
  status: string;
  processed: number;
  skipped: number;
  failed: number;
  lastError: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function listRuns(): Promise<ReindexRunView[]> {
  const rows = await getDataStore().knowledgeReindexRuns.listRecent(RECENT_RUNS);
  return rows.flatMap((row) =>
    isReindexKind(row.kind)
      ? [
          {
            id: row.id,
            kind: row.kind,
            status: row.status,
            processed: row.processed,
            skipped: row.skipped,
            failed: row.failed,
            lastError: row.lastError,
            createdAt: iso(row.createdAt) ?? '',
            startedAt: iso(row.startedAt),
            finishedAt: iso(row.finishedAt),
          },
        ]
      : []
  );
}

export async function GET(_request: NextRequest): Promise<NextResponse> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({ runs: await listRuns() });
}

/** why: says up front what the worker would otherwise discover one link in. */
async function unmetPrerequisite(kind: ReindexKind): Promise<string | null> {
  if (kind === 'embed' && !(await resolveEmbeddingProvider())) {
    return 'No embedding provider is configured; save one above first.';
  }
  if (kind === 'keywords') {
    const settings = await getOrgSettings();
    if (!settings.ok || !settings.val.knowledgeKeywordEnrichment) {
      return 'Keyword enrichment is off for this organization (Settings → Knowledge search).';
    }
  }
  return null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  const kind = typeof body === 'object' && body !== null ? Reflect.get(body, 'kind') : undefined;
  if (!isReindexKind(kind)) {
    return NextResponse.json(
      { error: `kind must be one of: ${REINDEX_KINDS.join(', ')}` },
      { status: 400 }
    );
  }
  const rawAction =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'action') : undefined;
  const action = rawAction === 'pause' || rawAction === 'resume' ? rawAction : 'start';
  const rawRunId =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'runId') : undefined;
  const runId = typeof rawRunId === 'string' ? rawRunId : '';
  if (action !== 'start' && !runId) {
    return NextResponse.json({ error: 'runId is required.' }, { status: 400 });
  }

  const runs = getDataStore().knowledgeReindexRuns;

  if (action === 'pause') {
    const updated = await runs.pause(runId, kind);
    if (updated === 0) {
      return NextResponse.json({ error: `No active ${kind} reindex to pause.` }, { status: 409 });
    }
    recordAuditEvent({
      actorSubject: access.subject,
      action: 'knowledge.reindex.paused',
      targetKind: 'knowledge',
      details: { kind, runId },
    });
    return NextResponse.json({ runs: await listRuns() });
  }

  if (action === 'resume') {
    const unmet = await unmetPrerequisite(kind);
    if (unmet) return NextResponse.json({ error: unmet }, { status: 400 });

    const run = await runs.find(runId, kind);
    if (!run || (run.status !== 'paused' && run.status !== 'failed')) {
      return NextResponse.json(
        { error: `No paused or failed ${kind} reindex to resume.` },
        { status: 409 }
      );
    }

    const updated = await runs.resume(runId);
    if (updated === 0) {
      return NextResponse.json(
        { error: `No paused or failed ${kind} reindex to resume.` },
        { status: 409 }
      );
    }

    const enqueued = await embeddingJobsQueue().producer.enqueue({
      source: 'knowledge:reindex',
      type: 'reindex.batch',
      payload: { provider: 'reindex', runId, kind, ...(run.cursor ? { cursor: run.cursor } : {}) },
      orderingKey: `reindex/${runId}`,
    });
    if (!enqueued.ok) {
      await runs.markFailed(runId, 'could not enqueue the resumed batch');
      logger.error(
        '{actor} resumed the {kind} knowledge reindex (run {runId}), but its next batch was not queued; the run is marked failed: {error}',
        {
          component: 'api/admin/connectors/embeddings/reindex',
          ...who(access),
          kind,
          runId,
          error: enqueued.err.message ?? enqueued.err.type,
        }
      );
      return NextResponse.json({ error: 'Could not resume the reindex.' }, { status: 500 });
    }

    recordAuditEvent({
      actorSubject: access.subject,
      action: 'knowledge.reindex.resumed',
      targetKind: 'knowledge',
      details: { kind, runId, cursor: run.cursor },
    });
    return NextResponse.json({ runs: await listRuns() });
  }

  const unmet = await unmetPrerequisite(kind);
  if (unmet) return NextResponse.json({ error: unmet }, { status: 400 });

  const active = await runs.findActive(kind);
  if (active) {
    return NextResponse.json({ error: `A ${kind} reindex is already running.` }, { status: 409 });
  }

  const newRunId = randomUUID();
  await runs.create({ id: newRunId, kind, requestedBy: access.subject });

  const enqueued = await embeddingJobsQueue().producer.enqueue({
    source: 'knowledge:reindex',
    type: 'reindex.batch',
    payload: { provider: 'reindex', runId: newRunId, kind },
    orderingKey: `reindex/${newRunId}`,
  });
  if (!enqueued.ok) {
    await runs.markFailed(newRunId, 'could not enqueue the first batch');
    logger.error(
      '{actor} started a {kind} knowledge reindex (run {runId}), but its first batch was not queued; the run is marked failed: {error}',
      {
        component: 'api/admin/connectors/embeddings/reindex',
        ...who(access),
        kind,
        runId: newRunId,
        error: enqueued.err.message ?? enqueued.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not start the reindex.' }, { status: 500 });
  }

  recordAuditEvent({
    actorSubject: access.subject,
    action: 'knowledge.reindex.started',
    targetKind: 'knowledge',
    details: { kind, runId: newRunId },
  });

  return NextResponse.json({ runs: await listRuns() });
}
