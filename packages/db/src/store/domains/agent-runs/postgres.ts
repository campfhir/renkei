import { sql, type Kysely } from 'kysely';
import type { DB, Json } from '../../../db.types';
import {
  batchFromRow,
  batchStateFromRow,
  executionColumns,
  executionFromRow,
  TURN_CARD_INDEX,
  turnCardValues,
  turnFromRow,
  turnWriteColumns,
  LIVE_STATUSES,
  likePattern,
  newRunValues,
  runLogFromRow,
  stepFromRow,
  summaryFromRow,
} from './record';
import { postgresAgentRunSweeps } from './sweep-postgres';
import type { AgentRunStore } from './types';

const RUN_COLUMNS = [
  'id',
  'agent_id',
  'status',
  'title',
  'trigger_kind',
  'error_kind',
  'error',
  'created_at',
  'started_at',
  'finished_at',
  'resume_count',
  'resumed_at',
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * invariant: the bot that handed a run its task is the nearest ancestor in its
 * lineage, when it has one.
 */
function handedOnBy(lineage: unknown): string | null {
  if (!Array.isArray(lineage)) return null;
  const last: unknown = lineage[lineage.length - 1];
  return typeof last === 'string' && UUID.test(last) ? last : null;
}

// security: the trigger payload and the resume note come back for the admin
// audience only on a failed run. A CASE, so content an admin may not see never
// leaves the database.
//
// why: built on use, not at import: the store barrel is imported everywhere,
// including tests that stub kysely.
const FAILED_INITIAL_STATE = () =>
  sql<Json | null>`
  case when status = 'failed' then initial_state end
`.as('initial_state');
// why: built on use, not at import, as above.
const FAILED_RESUME_GUIDANCE = () =>
  sql<string | null>`
  case when status = 'failed' then resume_guidance end
`.as('resume_guidance');

export function postgresAgentRuns(db: () => Kysely<DB>): AgentRunStore {
  function pendingCards(
    subject: string,
    options: { kind: string; agentId?: string; limit: number }
  ) {
    let query = db()
      .selectFrom('actionable_items as c')
      .innerJoin('agents as a', 'a.id', 'c.created_by_agent_id')
      .leftJoin('agent_runs as r', 'r.id', 'c.run_id')
      .select([
        'c.id as cardId',
        'c.run_id as runId',
        'c.title as title',
        'c.summary as summary',
        'c.suggested_action as suggestedAction',
        'c.created_at as createdAt',
        'a.id as agentId',
        'a.name as agentName',
        'r.waiting_until as waitingUntil',
      ])
      .where('c.owner_subject', '=', subject)
      .where('c.kind', '=', options.kind)
      .where('c.status', '=', 'suggested')
      .where('c.archived_at', 'is', null)
      .orderBy('c.created_at', 'asc')
      .orderBy('c.id')
      .limit(options.limit);
    if (options.agentId) query = query.where('a.id', '=', options.agentId);
    return query;
  }

  return {
    ...postgresAgentRunSweeps(db),
    async list({
      agentId,
      ownerSubject,
      audience,
      status,
      statuses,
      errorKinds,
      excludeErrorKinds,
      clockStartedBefore,
      q,
      matchId,
      limit,
      offset,
    }) {
      let query = db().selectFrom('agent_runs').select(RUN_COLUMNS).where('agent_id', '=', agentId);
      if (ownerSubject !== null) query = query.where('owner_subject', '=', ownerSubject);
      if (status) query = query.where('status', '=', status);
      if (statuses) {
        query =
          statuses.length > 0
            ? query.where('status', 'in', [...statuses])
            : query.where(sql<boolean>`false`);
      }
      if (errorKinds) {
        query =
          errorKinds.length > 0
            ? query.where('error_kind', 'in', [...errorKinds])
            : query.where(sql<boolean>`false`);
      }
      if (excludeErrorKinds && excludeErrorKinds.length > 0) {
        const excluded = [...excludeErrorKinds];
        query = query.where((eb) =>
          eb.or([eb('error_kind', 'is', null), eb('error_kind', 'not in', excluded)])
        );
      }
      if (clockStartedBefore) {
        query = query.where(sql<Date>`coalesce(resumed_at, created_at)`, '<', clockStartedBefore);
      }
      if (q) {
        const pattern = likePattern(q);
        query = query.where((eb) =>
          eb.or([
            eb('error', 'ilike', pattern),
            eb('trigger_kind', 'ilike', pattern),
            eb('title', 'ilike', pattern),
            audience === 'owner'
              ? eb(sql<string>`initial_state::text`, 'ilike', pattern)
              : eb(
                  sql<string>`case when status = 'failed' then initial_state::text end`,
                  'ilike',
                  pattern
                ),
            ...(matchId ? [eb('id', '=', matchId)] : []),
          ])
        );
      }
      const rows = await query
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(limit)
        .offset(offset ?? 0)
        .execute();
      return rows.map(summaryFromRow);
    },
    async summarizeLive(agentIds) {
      if (agentIds.length === 0) return [];
      // why: parked on a teammate's answer is the bot's own work going on.
      const liveStatus = sql<string>`case when status = 'waiting' and error_kind = 'awaiting-teammate' then 'running' else status end`;
      const rows = await db()
        .selectFrom('agent_runs')
        .select((eb) => [
          'agent_id',
          liveStatus.as('status'),
          eb.fn.countAll<string>().as('count'),
          eb.fn.min('created_at').as('oldest'),
          // invariant: the oldest run of the group, the same one whichever
          // store answers.
          sql<string | null>`(array_agg(title order by created_at, id))[1]`.as('oldest_title'),
          sql<string>`(array_agg(trigger_kind order by created_at, id))[1]`.as('oldest_kind'),
        ])
        .where('agent_id', 'in', [...agentIds])
        .where('status', 'in', [...LIVE_STATUSES])
        .groupBy(['agent_id', liveStatus])
        .orderBy('agent_id')
        .orderBy(liveStatus)
        .execute();
      return rows.map((row) => ({
        agentId: row.agent_id,
        status: row.status,
        count: Number(row.count),
        oldestCreatedAt: new Date(row.oldest),
        oldestTitle: row.oldest_title,
        oldestTriggerKind: row.oldest_kind,
      }));
    },
    async listLiveForOrg({ statuses, limit, offset }) {
      const wanted = (statuses ?? LIVE_STATUSES).filter((status) =>
        LIVE_STATUSES.some((live) => live === status)
      );
      if (wanted.length === 0) return [];
      const rows = await db()
        .selectFrom('agent_runs as r')
        .innerJoin('agents as a', 'a.id', 'r.agent_id')
        .leftJoin('identities as i', (join) => join.onRef('i.subject', '=', 'r.owner_subject'))
        .select([
          'r.id',
          'r.agent_id',
          'a.name',
          'r.owner_subject',
          'i.email',
          'r.status',
          'r.error_kind',
          'r.title',
          'r.trigger_kind',
          'r.created_at',
          'r.started_at',
          'r.resumed_at',
          'r.cancel_requested_at',
        ])
        .where('r.status', 'in', wanted)
        .orderBy('r.created_at')
        .orderBy('r.id')
        .limit(limit)
        .offset(offset ?? 0)
        .execute();
      return rows.map((row) => ({
        id: row.id,
        agentId: row.agent_id,
        agentName: row.name,
        ownerSubject: row.owner_subject,
        ownerEmail: row.email,
        status: row.status,
        errorKind: row.error_kind ?? null,
        title: row.title,
        triggerKind: row.trigger_kind,
        createdAt: new Date(row.created_at),
        startedAt: row.started_at ? new Date(row.started_at) : null,
        resumedAt: row.resumed_at ? new Date(row.resumed_at) : null,
        cancelRequestedAt: row.cancel_requested_at ? new Date(row.cancel_requested_at) : null,
      }));
    },
    async countLiveForOrg() {
      const rows = await db()
        .selectFrom('agent_runs')
        .select((eb) => ['status', eb.fn.countAll<string>().as('count')])
        .where('status', 'in', [...LIVE_STATUSES])
        .groupBy('status')
        .orderBy('status')
        .execute();
      return rows.map((row) => ({ status: row.status, count: Number(row.count) }));
    },
    async findDetail({ agentId, runId, ownerSubject, audience }) {
      let query = db()
        .selectFrom('agent_runs')
        .select([
          ...RUN_COLUMNS,
          'owner_subject',
          'definition_snapshot',
          'active_ms',
          ...(audience === 'owner'
            ? (['initial_state', 'resume_guidance'] as const)
            : [FAILED_INITIAL_STATE(), FAILED_RESUME_GUIDANCE()]),
        ])
        .where('agent_id', '=', agentId)
        .where('id', '=', runId);
      if (ownerSubject !== null) query = query.where('owner_subject', '=', ownerSubject);
      const row = await query.executeTakeFirst();
      if (!row) return null;
      const [steps, batches] = await Promise.all([
        db()
          .selectFrom('agent_run_steps')
          .selectAll()
          .where('run_id', '=', row.id)
          // why: iteration between index and attempt: a looped step's rounds
          // stay grouped under its block, in execution order.
          .orderBy('step_index')
          .orderBy('iteration')
          .orderBy('attempt')
          .orderBy('step_id')
          .execute(),
        db()
          .selectFrom('agent_action_batches')
          .selectAll()
          .where('run_id', '=', row.id)
          .orderBy('turn')
          .execute(),
      ]);
      return {
        ...summaryFromRow(row),
        ownerSubject: row.owner_subject,
        definitionSnapshot: row.definition_snapshot,
        initialState: row.initial_state,
        resumeGuidance: row.resume_guidance,
        activeMs: Number(row.active_ms ?? 0),
        steps: steps.map(stepFromRow),
        batches: batches.map(batchFromRow),
      };
    },
    async findPauseCard(runId, ownerSubject) {
      const row = await db()
        .selectFrom('actionable_items')
        .select(['id', 'kind', 'status', 'summary', 'suggested_action'])
        .where('run_id', '=', runId)
        .where((eb) => eb.or([eb('kind', '=', 'approval'), eb('kind', '=', 'question')]))
        .where('status', '=', 'suggested')
        .where('owner_subject', '=', ownerSubject)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .executeTakeFirst();
      return row
        ? {
            id: row.id,
            kind: row.kind,
            status: row.status,
            summary: row.summary,
            suggestedAction: row.suggested_action,
          }
        : null;
    },
    async findStatus({ agentId, runId, ownerSubject }) {
      let query = db()
        .selectFrom('agent_runs')
        .select(['id', 'status', 'owner_subject'])
        .where('id', '=', runId)
        .where('agent_id', '=', agentId);
      if (ownerSubject !== undefined) query = query.where('owner_subject', '=', ownerSubject);
      const row = await query.executeTakeFirst();
      return row ? { id: row.id, status: row.status, ownerSubject: row.owner_subject } : null;
    },
    async findRestartSource({ agentId, runId, ownerSubject }) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['id', 'status', 'title', 'initial_state', 'trigger_id', 'trigger_kind'])
        .where('agent_id', '=', agentId)
        .where('id', '=', runId)
        .where('owner_subject', '=', ownerSubject)
        .executeTakeFirst();
      return row
        ? {
            id: row.id,
            status: row.status,
            title: row.title,
            triggerKind: row.trigger_kind,
            triggerId: row.trigger_id,
            initialState: row.initial_state,
          }
        : null;
    },
    async cancelQueued(runId, bySubject) {
      const result = await db()
        .updateTable('agent_runs')
        .set({
          status: 'canceled',
          finished_at: sql`NOW()`,
          updated_at: sql`NOW()`,
          cancel_requested_at: sql`COALESCE(cancel_requested_at, NOW())`,
          cancel_requested_by: sql`COALESCE(cancel_requested_by, ${bySubject})`,
        })
        .where('id', '=', runId)
        .where('status', '=', 'queued')
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
    async forceCancel(runId, { bySubject, errorKind, error }) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const claimed = await trx
            .updateTable('agent_runs')
            .set({
              status: 'canceled',
              error_kind: errorKind,
              error,
              finished_at: sql`NOW()`,
              updated_at: sql`NOW()`,
              cancel_requested_at: sql`COALESCE(cancel_requested_at, NOW())`,
              cancel_requested_by: sql`COALESCE(cancel_requested_by, ${bySubject})`,
            })
            .where('id', '=', runId)
            .where('status', 'in', [...LIVE_STATUSES])
            .executeTakeFirst();
          if (Number(claimed.numUpdatedRows ?? 0) === 0) return false;
          await trx
            .updateTable('agent_run_steps')
            .set({ status: 'canceled', finished_at: sql`NOW()`, updated_at: sql`NOW()` })
            .where('run_id', '=', runId)
            .where('status', '=', 'running')
            .execute();
          return true;
        });
    },
    async requestCancel(runId, bySubject) {
      const claimed = await db()
        .updateTable('agent_runs')
        .set({
          cancel_requested_at: sql`NOW()`,
          cancel_requested_by: bySubject,
          updated_at: sql`NOW()`,
        })
        .where('id', '=', runId)
        .where('cancel_requested_at', 'is', null)
        .where('status', 'in', [...LIVE_STATUSES])
        .executeTakeFirst();
      return Number(claimed.numUpdatedRows ?? 0) > 0;
    },
    async requeueWaiting(ownerSubject, errorKind) {
      const rows = await db()
        .updateTable('agent_runs')
        .set({ status: 'queued', error: null, error_kind: null, updated_at: sql`NOW()` })
        .where('owner_subject', '=', ownerSubject)
        .where('status', '=', 'waiting')
        .where('error_kind', '=', errorKind)
        .returning(['id', 'agent_id'])
        .execute();
      return rows
        .map((row) => ({ id: row.id, agentId: row.agent_id }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    async listPendingCards(subject, options) {
      const rows = await pendingCards(subject, options).execute();
      return rows.map((row) => ({
        cardId: row.cardId,
        runId: row.runId,
        title: row.title,
        summary: row.summary,
        suggestedAction: row.suggestedAction,
        createdAt: new Date(row.createdAt),
        agentId: row.agentId,
        agentName: row.agentName,
        waitingUntil: row.waitingUntil ? new Date(row.waitingUntil) : null,
      }));
    },
    async findCard(cardId, subject) {
      const row = await db()
        .selectFrom('actionable_items')
        .select(['id', 'kind', 'status', 'run_id', 'summary', 'suggested_action'])
        .where('id', '=', cardId)
        .where('owner_subject', '=', subject)
        .executeTakeFirst();
      return row
        ? {
            id: row.id,
            kind: row.kind,
            status: row.status,
            runId: row.run_id,
            summary: row.summary,
            suggestedAction: row.suggested_action,
          }
        : null;
    },
    async claimCard(cardId, { status, result, decidedBy }) {
      const claimed = await db()
        .updateTable('actionable_items')
        .set({
          status,
          result: JSON.stringify(result),
          decided_by: decidedBy,
          decided_at: sql`NOW()`,
          archived_at: sql`NOW()`,
          archived_by: decidedBy,
          updated_at: sql`NOW()`,
        })
        .where('id', '=', cardId)
        .where('status', '=', 'suggested')
        .executeTakeFirst();
      return Number(claimed.numUpdatedRows ?? 0) > 0;
    },
    async findRunAgent(runId) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['id', 'agent_id'])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row ? { id: row.id, agentId: row.agent_id } : null;
    },
    async findRunOrigin(runId) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['agent_id', 'trigger_kind'])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row ? { agentId: row.agent_id, triggerKind: row.trigger_kind } : null;
    },
    async findRunError(runId) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['error'])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row ? { error: row.error } : null;
    },
    async optimizationEvidence({ ownerSubject, agentId, days, maxFailures, maxTools, now }) {
      const since = sql<Date>`${now}::timestamptz - MAKE_INTERVAL(days => ${days})`;
      const [failureRows, statRow, toolRows] = await Promise.all([
        db()
          .selectFrom('agent_run_log')
          .select([
            'created_at',
            'trigger_kind',
            'error_kind',
            'outcome_code',
            'error',
            'input_tokens',
            'output_tokens',
            'tool_calls',
          ])
          .where('owner_subject', '=', ownerSubject)
          .where('agent_id', '=', agentId)
          .where('status', '=', 'failed')
          .where('created_at', '>=', since)
          .orderBy('created_at', 'desc')
          .orderBy('run_id')
          .limit(maxFailures)
          .execute(),
        // why: run-level numbers from the durable log, so the window is
        // honoured even past run retention; the tool profile below reads live
        // turn rows and is bounded by it.
        sql<{
          runs: string;
          succeeded: string;
          failed: string;
          avg_tokens: string | null;
          max_tokens: string | null;
          avg_turns: string | null;
          avg_calls: string | null;
        }>`
          SELECT COUNT(*) AS runs,
                 COUNT(*) FILTER (WHERE status = 'succeeded') AS succeeded,
                 COUNT(*) FILTER (WHERE status = 'failed') AS failed,
                 AVG(input_tokens + output_tokens) AS avg_tokens,
                 MAX(input_tokens + output_tokens) AS max_tokens,
                 AVG(attempts) AS avg_turns,
                 AVG(tool_calls) AS avg_calls
          FROM agent_run_log
          WHERE owner_subject = ${ownerSubject}
            AND agent_id = ${agentId}
            AND created_at >= ${since}
            AND status IN ('succeeded', 'failed', 'stopped')
        `.execute(db()),
        // why: the clear half of each turn's detail outlines its tool calls
        // (name and error flag, never content), which is all this needs.
        sql<{ tool: string; calls: string; failed: string }>`
          SELECT call->>'tool' AS tool,
                 COUNT(*) AS calls,
                 COUNT(*) FILTER (WHERE call->>'isError' = 'true') AS failed
          FROM agent_run_steps s
          JOIN agent_runs r ON r.id = s.run_id
          CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(s.detail->'toolCalls') = 'array'
                 THEN s.detail->'toolCalls' ELSE '[]'::jsonb END
          ) AS call
          WHERE r.owner_subject = ${ownerSubject}
            AND r.agent_id = ${agentId}
            AND r.created_at >= ${since}
            AND call->>'tool' IS NOT NULL
            AND COALESCE(call->>'free', 'false') <> 'true'
          GROUP BY 1
          ORDER BY calls DESC, 1
          LIMIT ${maxTools}
        `.execute(db()),
      ]);
      const stat = statRow.rows[0];
      const numberOrNull = (value: string | null | undefined) =>
        value === null || value === undefined ? null : Number(value);
      return {
        failures: failureRows.map((row) => ({
          createdAt: row.created_at,
          triggerKind: row.trigger_kind,
          errorKind: row.error_kind,
          outcomeCode: row.outcome_code,
          error: row.error,
          inputTokens: row.input_tokens,
          outputTokens: row.output_tokens,
          toolCalls: row.tool_calls,
        })),
        stats: {
          runs: Number(stat?.runs ?? 0),
          succeeded: Number(stat?.succeeded ?? 0),
          failed: Number(stat?.failed ?? 0),
          avgTokens: numberOrNull(stat?.avg_tokens),
          maxTokens: numberOrNull(stat?.max_tokens),
          avgTurns: numberOrNull(stat?.avg_turns),
          avgCalls: numberOrNull(stat?.avg_calls),
        },
        tools: toolRows.rows.map((row) => ({
          tool: row.tool,
          calls: Number(row.calls),
          failed: Number(row.failed),
        })),
      };
    },
    async countCreatedSince(since, scope) {
      let query = db()
        .selectFrom('agent_runs')
        .select(({ fn }) => fn.countAll<string>().as('count'))
        .where('created_at', '>', since);
      if (scope?.ownerSubject !== undefined) {
        query = query.where('owner_subject', '=', scope.ownerSubject);
      }
      if (scope?.triggerId !== undefined) query = query.where('trigger_id', '=', scope.triggerId);
      const row = await query.executeTakeFirst();
      return Number(row?.count ?? 0);
    },
    async createQueued(run) {
      await db().insertInto('agent_runs').values(newRunValues(run)).execute();
    },
    async deleteRun(runId) {
      const result = await db().deleteFrom('agent_runs').where('id', '=', runId).executeTakeFirst();
      return Number(result.numDeletedRows ?? 0);
    },
    async logRunCreated(entry) {
      await db()
        .insertInto('agent_run_log')
        .values({
          run_id: entry.runId,
          agent_id: entry.agentId,
          owner_subject: entry.ownerSubject,
          trigger_kind: entry.triggerKind,
          status: entry.status,
          asked_by_subject: entry.askedBySubject,
          asked_by_agent_id: entry.askedByAgentId,
        })
        .execute();
    },
    async findInProgress(agentId) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['id', 'status'])
        .where('agent_id', '=', agentId)
        .where('status', 'in', ['queued', 'running'])
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirst();
      return row ?? null;
    },
    async findForResume(runId, agentId, ownerSubject) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['status', 'error', 'error_kind'])
        .where('id', '=', runId)
        .where('agent_id', '=', agentId)
        .where('owner_subject', '=', ownerSubject)
        .executeTakeFirst();
      return row ? { status: row.status, error: row.error, errorKind: row.error_kind } : null;
    },
    async markResumed(runId, resume) {
      const result = await db()
        .updateTable('agent_runs')
        .set({
          status: 'queued',
          error: null,
          error_kind: null,
          started_at: null,
          finished_at: null,
          waiting_until: null,
          active_ms: 0,
          cancel_requested_at: null,
          cancel_requested_by: null,
          resumed_at: sql`NOW()`,
          resumed_by: resume.resumedBy,
          resume_count: sql`resume_count + 1`,
          resume_guidance: resume.guidance,
          resume_failure: resume.failure,
          updated_at: sql`NOW()`,
        })
        .where('id', '=', runId)
        // why: optimistic on the status: a second click, or a janitor racing
        // this, finds the row no longer 'failed' and changes nothing.
        .where('status', '=', 'failed')
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
    async restoreFailure(runId, failure) {
      await db()
        .updateTable('agent_runs')
        .set({
          status: 'failed',
          error: failure.error,
          error_kind: failure.errorKind,
          finished_at: sql`NOW()`,
          updated_at: sql`NOW()`,
        })
        .where('id', '=', runId)
        .where('status', '=', 'queued')
        .execute();
    },
    async findRunLog(runId) {
      const row = await db()
        .selectFrom('agent_run_log')
        .selectAll()
        .where('run_id', '=', runId)
        .executeTakeFirst();
      return row ? runLogFromRow(row) : null;
    },
    async markLogQueued(runId) {
      await db()
        .updateTable('agent_run_log')
        .set({ status: 'queued', finished_at: null })
        .where('run_id', '=', runId)
        .execute();
    },
    async recordOutcome(outcome) {
      const [run, spend, lastFailed] = await Promise.all([
        db()
          .selectFrom('agent_runs')
          .select(['trigger_kind', 'created_at', 'triggered_by_subject', 'lineage'])
          .where('id', '=', outcome.runId)
          .executeTakeFirst(),
        db()
          .selectFrom('agent_run_steps')
          .select(({ fn }) => [
            fn.sum<string>('input_tokens').as('input_tokens'),
            fn.sum<string>('output_tokens').as('output_tokens'),
            fn.sum<string>('tool_call_count').as('tool_calls'),
            fn.countAll<string>().as('attempts'),
          ])
          .where('run_id', '=', outcome.runId)
          .executeTakeFirst(),
        outcome.failed
          ? db()
              .selectFrom('agent_run_steps')
              .select('outcome_code')
              .where('run_id', '=', outcome.runId)
              .where('status', '=', 'failed')
              .orderBy('step_index', 'desc')
              .orderBy('iteration', 'desc')
              .orderBy('attempt', 'desc')
              .orderBy('id', 'desc')
              .executeTakeFirst()
          : Promise.resolve(undefined),
      ]);
      const outcomeCode = lastFailed?.outcome_code ? lastFailed.outcome_code.slice(0, 64) : null;
      const inputTokens = Number(spend?.input_tokens ?? 0);
      const outputTokens = Number(spend?.output_tokens ?? 0);
      const toolCalls = Number(spend?.tool_calls ?? 0);
      const attempts = Number(spend?.attempts ?? 0);
      // why: the log's step columns belong to the step model; a run has no
      // steps, so they stay empty (the kind, code and message say why).
      await sql`
        INSERT INTO agent_run_log (
          run_id, agent_id, owner_subject, trigger_kind, status, created_at, finished_at,
          step_id, step_name, error_kind, outcome_code, error,
          input_tokens, output_tokens, tool_calls, attempts, steps_version,
          asked_by_subject, asked_by_agent_id
        ) VALUES (
          ${outcome.runId}, ${outcome.agentId}, ${outcome.ownerSubject},
          ${run?.trigger_kind ?? 'manual'}, ${outcome.status}, ${run?.created_at ?? sql`NOW()`}, NOW(),
          ${null}, ${null}, ${outcome.errorKind}, ${outcomeCode}, ${outcome.error},
          ${inputTokens}, ${outputTokens}, ${toolCalls}, ${attempts}, ${null},
          ${run?.triggered_by_subject ?? null}, ${handedOnBy(run?.lineage)}
        )
        ON CONFLICT (run_id) DO UPDATE SET
          status = excluded.status,
          finished_at = excluded.finished_at,
          step_id = excluded.step_id,
          step_name = excluded.step_name,
          error_kind = excluded.error_kind,
          outcome_code = excluded.outcome_code,
          error = excluded.error,
          input_tokens = excluded.input_tokens,
          output_tokens = excluded.output_tokens,
          tool_calls = excluded.tool_calls,
          attempts = excluded.attempts,
          steps_version = excluded.steps_version
      `.execute(db());
    },
    async findForExecution(runId) {
      const row = await db()
        .selectFrom('agent_runs')
        .select([
          'id',
          'agent_id',
          'owner_subject',
          'definition_snapshot',
          'llm_model_id',
          'initial_state',
          'status',
          'started_at',
          'waiting_until',
          'cancel_requested_at',
          'resumed_at',
          'resume_guidance',
          'resume_failure',
          'error_kind',
          'title',
          'trigger_kind',
          'triggered_by_subject',
          'parent_run_id',
          'active_ms',
        ])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row ? executionFromRow(row) : null;
    },
    async updateExecution(runId, patch) {
      await db()
        .updateTable('agent_runs')
        .set({ ...executionColumns(patch), updated_at: sql`NOW()` })
        .where('id', '=', runId)
        .execute();
    },
    async nameIfUnnamed(runId, title) {
      const result = await db()
        .updateTable('agent_runs')
        .set({ title, updated_at: sql`NOW()` })
        .where('id', '=', runId)
        .where('title', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
    async findCancelState(runId) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['cancel_requested_at', 'status'])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row ? { status: row.status, cancelRequestedAt: row.cancel_requested_at } : null;
    },
    async findChainLink(runId) {
      const row = await db()
        .selectFrom('agent_runs')
        .select(['trigger_kind', 'parent_run_id', 'lineage', 'owner_subject'])
        .where('id', '=', runId)
        .executeTakeFirst();
      return row
        ? {
            triggerKind: row.trigger_kind,
            parentRunId: row.parent_run_id,
            lineage: row.lineage,
            ownerSubject: row.owner_subject,
          }
        : null;
    },
    async listTurns(runId, stepId) {
      const rows = await db()
        .selectFrom('agent_run_steps')
        .select(['id', 'attempt', 'status', 'created_at', 'tool_call_count', 'detail'])
        .where('run_id', '=', runId)
        .where('step_id', '=', stepId)
        .orderBy('attempt')
        .orderBy('id')
        .execute();
      return rows.map(turnFromRow);
    },
    async listLastTurns(runIds) {
      if (runIds.length === 0) return [];
      const rows = await db()
        .selectFrom('agent_run_steps')
        .distinctOn('run_id')
        .select(['run_id', 'detail'])
        .where('run_id', 'in', [...runIds])
        .where('step_id', '=', 'turn')
        .orderBy('run_id')
        .orderBy('attempt', 'desc')
        .orderBy('id', 'desc')
        .execute();
      return rows.map((row) => ({ runId: row.run_id, detail: row.detail }));
    },
    async openTurn(turn) {
      await db()
        .insertInto('agent_run_steps')
        .values({
          id: turn.id,
          run_id: turn.runId,
          step_id: turn.stepId,
          step_index: turn.attempt,
          attempt: turn.attempt,
          iteration: 0,
          status: 'running',
          started_at: sql`NOW()`,
          detail: turn.detail,
        })
        .execute();
    },
    async writeTurn(turnId, write) {
      await db()
        .updateTable('agent_run_steps')
        .set({
          ...turnWriteColumns(write),
          ...(write.finished ? { finished_at: sql`NOW()` } : {}),
          updated_at: sql`NOW()`,
        })
        .where('id', '=', turnId)
        .execute();
    },
    async closeOpenTurns(runId, status) {
      await db()
        .updateTable('agent_run_steps')
        .set({ status, finished_at: sql`NOW()`, updated_at: sql`NOW()` })
        .where('run_id', '=', runId)
        .where('status', 'in', ['running', 'waiting'])
        .execute();
    },
    async finishExecution(runId, { status, errorKind, error }) {
      await db()
        .transaction()
        .execute(async (trx) => {
          await trx
            .updateTable('agent_runs')
            .set({
              status,
              error_kind: errorKind,
              error,
              waiting_until: null,
              finished_at: sql`NOW()`,
              updated_at: sql`NOW()`,
            })
            .where('id', '=', runId)
            .execute();
          await trx
            .updateTable('agent_run_steps')
            .set({ status: 'canceled', finished_at: sql`NOW()`, updated_at: sql`NOW()` })
            .where('run_id', '=', runId)
            .where('status', 'in', ['running', 'waiting'])
            .execute();
        });
    },
    async cancelWaiting(runId, reason) {
      await db()
        .transaction()
        .execute(async (trx) => {
          await trx
            .updateTable('agent_runs')
            .set({
              status: 'canceled',
              waiting_until: null,
              finished_at: sql`NOW()`,
              updated_at: sql`NOW()`,
            })
            .where('id', '=', runId)
            .execute();
          await trx
            .updateTable('actionable_items')
            .set({
              status: 'expired',
              decided_at: sql`NOW()`,
              archived_at: sql`NOW()`,
              result: JSON.stringify({ reason }),
              updated_at: sql`NOW()`,
            })
            .where('run_id', '=', runId)
            .where('status', '=', 'suggested')
            .execute();
          await trx
            .updateTable('agent_action_batches')
            .set({ status: 'expired', updated_at: sql`NOW()` })
            .where('run_id', '=', runId)
            .where('status', '=', 'proposed')
            .execute();
          await trx
            .updateTable('agent_run_steps')
            .set({ status: 'canceled', finished_at: sql`NOW()`, updated_at: sql`NOW()` })
            .where('run_id', '=', runId)
            .where('status', 'in', ['running', 'waiting'])
            .execute();
        });
    },
    async stageBatch(batch) {
      await db()
        .insertInto('agent_action_batches')
        .values({
          id: batch.id,
          run_id: batch.runId,
          agent_id: batch.agentId,
          owner_subject: batch.ownerSubject,
          turn: batch.turn,
          status: batch.status,
          summary: batch.summary,
          actions: JSON.stringify(batch.actions),
          review_reason: batch.reviewReason,
          accepted_by: batch.acceptedBy,
          decided_at: batch.decided ? sql`NOW()` : null,
          waiting_until: batch.waitingUntil,
        })
        .execute();
    },
    async findBatchState(batchId) {
      const row = await db()
        .selectFrom('agent_action_batches as b')
        .innerJoin('agent_runs as r', 'r.id', 'b.run_id')
        .innerJoin('agents as a', 'a.id', 'b.agent_id')
        .select([
          'b.id',
          'b.run_id',
          'b.agent_id',
          'b.owner_subject',
          'b.status',
          'b.actions',
          'b.results',
          'b.accepted_by',
          'b.comment',
          'b.waiting_until',
          'b.updated_at',
          'r.status as run_status',
          'r.cancel_requested_at',
          'r.trigger_kind',
          'r.triggered_by_subject',
          'a.name as agent_name',
        ])
        .where('b.id', '=', batchId)
        .executeTakeFirst();
      return row ? batchStateFromRow(row) : null;
    },
    async settleProposedBatch(batchId, { status, acceptedBy, decidedBy, comment }) {
      const moved = await db()
        .updateTable('agent_action_batches')
        .set({
          status,
          accepted_by: acceptedBy,
          decided_by: decidedBy,
          decided_at: sql`NOW()`,
          comment,
          updated_at: sql`NOW()`,
        })
        .where('id', '=', batchId)
        .where('status', '=', 'proposed')
        .executeTakeFirst();
      return Number(moved.numUpdatedRows ?? 0) > 0;
    },
    async expireLiveBatch(batchId, comment) {
      await db()
        .updateTable('agent_action_batches')
        .set({
          status: 'expired',
          comment,
          finished_at: sql`NOW()`,
          updated_at: sql`NOW()`,
        })
        .where('id', '=', batchId)
        .where('status', 'in', ['accepted', 'executing'])
        .execute();
    },
    async claimBatch(batchId) {
      const claimed = await db()
        .updateTable('agent_action_batches')
        .set({ status: 'executing', started_at: sql`NOW()`, updated_at: sql`NOW()` })
        .where('id', '=', batchId)
        .where('status', '=', 'accepted')
        .executeTakeFirst();
      return Number(claimed.numUpdatedRows ?? 0) > 0;
    },
    async saveBatchProgress(batchId, results) {
      await db()
        .updateTable('agent_action_batches')
        .set({
          ...(results === undefined ? {} : { results: JSON.stringify(results) }),
          updated_at: sql`NOW()`,
        })
        .where('id', '=', batchId)
        .execute();
    },
    async completeBatch(batchId, results) {
      await db()
        .updateTable('agent_action_batches')
        .set({
          status: 'completed',
          results: JSON.stringify(results),
          finished_at: sql`NOW()`,
          updated_at: sql`NOW()`,
        })
        .where('id', '=', batchId)
        .execute();
    },
    async raiseTurnCard(card) {
      try {
        await db().insertInto('actionable_items').values(turnCardValues(card)).execute();
        return true;
      } catch (error) {
        if (error instanceof Error && error.message.includes(TURN_CARD_INDEX)) return false;
        throw error;
      }
    },
    async findTurnCard(runId, stepId, attempt) {
      const row = await db()
        .selectFrom('actionable_items')
        .select(['id', 'status', 'result', 'decided_by'])
        .where('run_id', '=', runId)
        .where('step_id', '=', stepId)
        .where('attempt', '=', attempt)
        .orderBy('id')
        .executeTakeFirst();
      return row
        ? { id: row.id, status: row.status, result: row.result, decidedBy: row.decided_by }
        : null;
    },
    async expireCard(cardId, result) {
      const claimed = await db()
        .updateTable('actionable_items')
        .set({
          status: 'expired',
          decided_at: sql`NOW()`,
          archived_at: sql`NOW()`,
          result: JSON.stringify(result),
          updated_at: sql`NOW()`,
        })
        .where('id', '=', cardId)
        .where('status', '=', 'suggested')
        .executeTakeFirst();
      return Number(claimed.numUpdatedRows ?? 0) > 0;
    },
  };
}
