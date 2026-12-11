import { groupBy, like, orderBy, page } from '../../memory/order';
import { parseJson, toJson, uniqueViolation, type MemoryTables } from '../../memory/tables';
import { itemDefaults } from '../actionable-items/memory';
import { jsonbText, jsonField } from '../agents/json';
import {
  batchFromRow,
  batchStateFromRow,
  executionColumns,
  executionFromRow,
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
import { deleteRunRows, memoryAgentRunSweeps } from './sweep-memory';
import type { AgentRunStore } from './types';

const LIVE: readonly string[] = LIVE_STATUSES;
const SETTLED: readonly string[] = ['succeeded', 'failed', 'stopped'];

export function memoryAgentRuns(tables: MemoryTables): AgentRunStore {
  /** The run's running and waiting rows to `status`, finished now. */
  function closeTurns(run: unknown, status: string): void {
    const now = new Date();
    tables.update(
      'agent_run_steps',
      (r) => r.run_id === run && (r.status === 'running' || r.status === 'waiting'),
      { status, finished_at: now, updated_at: now }
    );
  }

  return {
    ...memoryAgentRunSweeps(tables),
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
      const agent = agentId;
      const id = matchId ? matchId : undefined;
      const pattern = q ? likePattern(q) : null;
      const rows = tables.select('agent_runs', (r) => {
        if (r.agent_id !== agent) return false;
        if (ownerSubject !== null && r.owner_subject !== ownerSubject) return false;
        if (status && r.status !== status) return false;
        if (statuses && !statuses.includes(r.status)) return false;
        const kind: string | null = r.error_kind ?? null;
        if (errorKinds && (kind === null || !errorKinds.includes(kind))) return false;
        if (excludeErrorKinds && kind !== null && excludeErrorKinds.includes(kind)) return false;
        if (clockStartedBefore) {
          const clock: Date = r.resumed_at ?? r.created_at;
          if (clock.getTime() >= clockStartedBefore.getTime()) return false;
        }
        if (pattern === null) return true;
        const input =
          r.initial_state === null || (audience === 'admin' && r.status !== 'failed')
            ? null
            : jsonbText(r.initial_state);
        return (
          like(r.error, pattern) ||
          like(r.trigger_kind, pattern) ||
          like(r.title ?? null, pattern) ||
          like(input, pattern) ||
          (id !== undefined && r.id === id)
        );
      });
      return page(
        orderBy(rows, [(r) => r.created_at, 'desc'], [(r) => r.id]),
        limit,
        offset ?? 0
      ).map(summaryFromRow);
    },
    async summarizeLive(agentIds) {
      const wanted = new Set(agentIds);
      const live = tables.select(
        'agent_runs',
        (r) => wanted.has(r.agent_id) && LIVE.includes(r.status)
      );
      // Parked on a teammate's answer is the bot's own work going on.
      const statusOf = (r: (typeof live)[number]) =>
        r.status === 'waiting' && r.error_kind === 'awaiting-teammate' ? 'running' : r.status;
      const groups = [...groupBy(live, (r) => `${r.agent_id} ${statusOf(r)}`).values()].map(
        (group) => {
          const [oldest] = orderBy(group, [(r) => r.created_at], [(r) => r.id]);
          return {
            agentId: oldest.agent_id,
            status: statusOf(oldest),
            count: group.length,
            oldestCreatedAt: new Date(oldest.created_at.getTime()),
            oldestTitle: oldest.title ?? null,
            oldestTriggerKind: oldest.trigger_kind,
          };
        }
      );
      return orderBy(groups, [(g) => g.agentId], [(g) => g.status]);
    },
    async listLiveForOrg({ statuses, limit, offset }) {
      const wanted = (statuses ?? LIVE).filter((status) => LIVE.includes(status));
      const rows = orderBy(
        tables.select('agent_runs', (r) => wanted.includes(r.status)),
        [(r) => r.created_at],
        [(r) => r.id]
      ).flatMap((r) => {
        const agent = tables.first('agents', (a) => a.id === r.agent_id);
        if (!agent) return [];
        const owner = tables.first('identities', (i) => i.subject === r.owner_subject);
        return [
          {
            id: r.id,
            agentId: r.agent_id,
            agentName: agent.name,
            ownerSubject: r.owner_subject,
            ownerEmail: owner?.email ?? null,
            status: r.status,
            errorKind: r.error_kind ?? null,
            title: r.title ?? null,
            triggerKind: r.trigger_kind,
            createdAt: r.created_at,
            startedAt: r.started_at ?? null,
            resumedAt: r.resumed_at ?? null,
            cancelRequestedAt: r.cancel_requested_at ?? null,
          },
        ];
      });
      return page(rows, limit, offset ?? 0);
    },
    async countLiveForOrg() {
      const live = tables.select('agent_runs', (r) => LIVE.includes(r.status));
      return orderBy(
        [...groupBy(live, (r) => r.status).values()].map((group) => ({
          status: group[0].status,
          count: group.length,
        })),
        [(g) => g.status]
      );
    },
    async findDetail({ agentId, runId: wanted, ownerSubject, audience }) {
      const agent = agentId;
      const id = wanted;
      const row = tables.first(
        'agent_runs',
        (r) =>
          r.agent_id === agent &&
          r.id === id &&
          (ownerSubject === null || r.owner_subject === ownerSubject)
      );
      if (!row) return null;
      const contentVisible = audience === 'owner' || row.status === 'failed';
      const steps = orderBy(
        tables.select('agent_run_steps', (r) => r.run_id === row.id),
        [(r) => r.step_index],
        [(r) => r.iteration],
        [(r) => r.attempt],
        [(r) => r.step_id]
      );
      const batches = orderBy(
        tables.select('agent_action_batches', (r) => r.run_id === row.id),
        [(r) => r.turn]
      );
      return {
        ...summaryFromRow(row),
        ownerSubject: row.owner_subject,
        definitionSnapshot: row.definition_snapshot,
        initialState: contentVisible ? row.initial_state : null,
        resumeGuidance: contentVisible ? row.resume_guidance : null,
        activeMs: Number(row.active_ms ?? 0),
        steps: steps.map(stepFromRow),
        batches: batches.map(batchFromRow),
      };
    },
    async findPauseCard(wanted, ownerSubject) {
      const id = wanted;
      const [row] = orderBy(
        tables.select(
          'actionable_items',
          (r) =>
            r.run_id === id &&
            (r.kind === 'approval' || r.kind === 'question') &&
            r.status === 'suggested' &&
            r.owner_subject === ownerSubject
        ),
        [(r) => r.created_at, 'desc'],
        [(r) => r.id]
      );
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
    async findStatus({ agentId, runId: wanted, ownerSubject }) {
      const id = wanted;
      const agent = agentId;
      const row = tables.first(
        'agent_runs',
        (r) =>
          r.id === id &&
          r.agent_id === agent &&
          (ownerSubject === undefined || r.owner_subject === ownerSubject)
      );
      return row ? { id: row.id, status: row.status, ownerSubject: row.owner_subject } : null;
    },
    async findRestartSource({ agentId, runId: wanted, ownerSubject }) {
      const id = wanted;
      const agent = agentId;
      const row = tables.first(
        'agent_runs',
        (r) => r.id === id && r.agent_id === agent && r.owner_subject === ownerSubject
      );
      return row
        ? {
            id: row.id,
            status: row.status,
            title: row.title ?? null,
            triggerKind: row.trigger_kind,
            triggerId: row.trigger_id,
            initialState: row.initial_state,
          }
        : null;
    },
    async cancelQueued(wanted, bySubject) {
      const id = wanted;
      const now = new Date();
      return (
        tables.update(
          'agent_runs',
          (r) => r.id === id && r.status === 'queued',
          (row) => ({
            status: 'canceled',
            finished_at: now,
            updated_at: now,
            cancel_requested_at: row.cancel_requested_at ?? now,
            cancel_requested_by: row.cancel_requested_by ?? bySubject,
          })
        ).length > 0
      );
    },
    async forceCancel(wanted, { bySubject, errorKind, error }) {
      const id = wanted;
      const now = new Date();
      const claimed = tables.update(
        'agent_runs',
        (r) => r.id === id && LIVE.includes(r.status),
        (row) => ({
          status: 'canceled',
          error_kind: errorKind,
          error,
          finished_at: now,
          updated_at: now,
          cancel_requested_at: row.cancel_requested_at ?? now,
          cancel_requested_by: row.cancel_requested_by ?? bySubject,
        })
      );
      if (claimed.length === 0) return false;
      tables.update('agent_run_steps', (r) => r.run_id === id && r.status === 'running', {
        status: 'canceled',
        finished_at: now,
        updated_at: now,
      });
      return true;
    },
    async requestCancel(wanted, bySubject) {
      const id = wanted;
      const now = new Date();
      return (
        tables.update(
          'agent_runs',
          (r) => r.id === id && r.cancel_requested_at === null && LIVE.includes(r.status),
          { cancel_requested_at: now, cancel_requested_by: bySubject, updated_at: now }
        ).length > 0
      );
    },
    async requeueWaiting(ownerSubject, errorKind) {
      const rows = tables.update(
        'agent_runs',
        (r) =>
          r.owner_subject === ownerSubject && r.status === 'waiting' && r.error_kind === errorKind,
        { status: 'queued', error: null, error_kind: null, updated_at: new Date() }
      );
      return rows
        .map((row) => ({ id: row.id, agentId: row.agent_id }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    async listPendingCards(subject, { kind, agentId, limit }) {
      const agent = agentId ? agentId : undefined;
      const rows = tables.select(
        'actionable_items',
        (r) =>
          r.owner_subject === subject &&
          r.kind === kind &&
          r.status === 'suggested' &&
          r.archived_at === null &&
          r.created_by_agent_id !== null &&
          (agent === undefined || r.created_by_agent_id === agent)
      );
      const joined = rows.flatMap((row) => {
        const owner = tables.first('agents', (a) => a.id === row.created_by_agent_id);
        if (!owner) return [];
        const run = row.run_id ? tables.first('agent_runs', (r) => r.id === row.run_id) : undefined;
        return [{ row, agent: owner, run }];
      });
      return page(orderBy(joined, [(j) => j.row.created_at], [(j) => j.row.id]), limit).map(
        ({ row, agent: owner, run }) => ({
          cardId: row.id,
          runId: row.run_id,
          title: row.title,
          summary: row.summary,
          suggestedAction: row.suggested_action,
          createdAt: row.created_at,
          agentId: owner.id,
          agentName: owner.name,
          waitingUntil: run?.waiting_until ?? null,
        })
      );
    },
    async findCard(cardId, subject) {
      const id = cardId;
      const row = tables.first(
        'actionable_items',
        (r) => r.id === id && r.owner_subject === subject
      );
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
      const id = cardId;
      const now = new Date();
      return (
        tables.update('actionable_items', (r) => r.id === id && r.status === 'suggested', {
          status,
          result: toJson(result),
          decided_by: decidedBy,
          decided_at: now,
          archived_at: now,
          archived_by: decidedBy,
          updated_at: now,
        }).length > 0
      );
    },
    async findRunAgent(wanted) {
      const id = wanted;
      const row = tables.first('agent_runs', (r) => r.id === id);
      return row ? { id: row.id, agentId: row.agent_id } : null;
    },
    async findRunOrigin(wanted) {
      const id = wanted;
      const row = tables.first('agent_runs', (r) => r.id === id);
      return row ? { agentId: row.agent_id, triggerKind: row.trigger_kind } : null;
    },
    async findRunError(wanted) {
      const id = wanted;
      const row = tables.first('agent_runs', (r) => r.id === id);
      return row ? { error: row.error } : null;
    },
    async optimizationEvidence({ ownerSubject, agentId, days, maxFailures, maxTools }) {
      const agent = agentId;
      const since = Date.now() - days * 86_400_000;
      const logged = tables.select(
        'agent_run_log',
        (r) =>
          r.owner_subject === ownerSubject &&
          r.agent_id === agent &&
          r.created_at.getTime() >= since
      );
      const failures = page(
        orderBy(
          logged.filter((r) => r.status === 'failed'),
          [(r) => r.created_at, 'desc'],
          [(r) => r.run_id]
        ),
        maxFailures
      );
      const settled = logged.filter((r) => SETTLED.includes(r.status));
      const average = (values: number[]) =>
        values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;
      const tokens = settled.map((r) => r.input_tokens + r.output_tokens);

      const runIds = new Set(
        tables
          .select(
            'agent_runs',
            (r) =>
              r.owner_subject === ownerSubject &&
              r.agent_id === agent &&
              r.created_at.getTime() >= since
          )
          .map((r) => r.id)
      );
      const calls = tables
        .select('agent_run_steps', (s) => runIds.has(s.run_id))
        .flatMap((step) => {
          const detail = step.detail;
          const list =
            typeof detail === 'object' && detail !== null && !Array.isArray(detail)
              ? Reflect.get(detail, 'toolCalls')
              : undefined;
          return Array.isArray(list) ? list : [];
        })
        .flatMap((call: unknown) => {
          const tool = jsonField(call, 'tool');
          if (tool === null || (jsonField(call, 'free') ?? 'false') === 'true') return [];
          return [{ tool, failed: jsonField(call, 'isError') === 'true' }];
        });
      const tools = [...groupBy(calls, (call) => call.tool).entries()].map(([tool, group]) => ({
        tool,
        calls: group.length,
        failed: group.filter((call) => call.failed).length,
      }));

      return {
        failures: failures.map((row) => ({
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
          runs: settled.length,
          succeeded: settled.filter((r) => r.status === 'succeeded').length,
          failed: settled.filter((r) => r.status === 'failed').length,
          avgTokens: average(tokens),
          maxTokens: tokens.length === 0 ? null : Math.max(...tokens),
          avgTurns: average(settled.map((r) => r.attempts)),
          avgCalls: average(settled.map((r) => r.tool_calls)),
        },
        tools: page(orderBy(tools, [(t) => t.calls, 'desc'], [(t) => t.tool]), maxTools),
      };
    },
    async countCreatedSince(since, scope) {
      return tables.select(
        'agent_runs',
        (r) =>
          r.created_at.getTime() > since.getTime() &&
          (scope?.ownerSubject === undefined || r.owner_subject === scope.ownerSubject) &&
          (scope?.triggerId === undefined || r.trigger_id === scope.triggerId)
      ).length;
    },
    async createQueued(run) {
      const values = newRunValues(run);
      const now = new Date();
      tables.insert('agent_runs', {
        ...values,
        lineage: parseJson(values.lineage),
        definition_snapshot: parseJson(values.definition_snapshot),
        initial_state: parseJson(values.initial_state),
        legacy_steps_snapshot: null,
        active_ms: '0',
        current_step_id: null,
        error: null,
        error_kind: null,
        started_at: null,
        finished_at: null,
        waiting_until: null,
        cancel_requested_at: null,
        cancel_requested_by: null,
        resume_count: 0,
        resume_failure: null,
        resume_guidance: null,
        resume_step_id: null,
        resumed_at: null,
        resumed_by: null,
        created_at: now,
        updated_at: now,
      });
    },
    async deleteRun(runId) {
      const key = runId;
      const deleted = tables.delete('agent_runs', (r) => r.id === key).length;
      if (deleted > 0) deleteRunRows(tables, [key]);
      return deleted;
    },
    async logRunCreated(entry) {
      tables.insert('agent_run_log', {
        run_id: entry.runId,
        agent_id: entry.agentId,
        owner_subject: entry.ownerSubject,
        trigger_kind: entry.triggerKind,
        status: entry.status,
        step_id: null,
        step_name: null,
        steps_version: null,
        attempts: 0,
        tool_calls: 0,
        input_tokens: 0,
        output_tokens: 0,
        error: null,
        error_kind: null,
        outcome_code: null,
        finished_at: null,
        created_at: new Date(),
      });
    },
    async findInProgress(agentId) {
      const key = agentId;
      const rows = tables.select(
        'agent_runs',
        (r) => r.agent_id === key && (r.status === 'queued' || r.status === 'running')
      );
      const row = orderBy(rows, [(r) => r.created_at, 'desc'], [(r) => r.id, 'desc'])[0];
      return row ? { id: row.id, status: row.status } : null;
    },
    async findForResume(runId, agentId, ownerSubject) {
      const id = runId;
      const agent = agentId;
      const row = tables.first(
        'agent_runs',
        (r) => r.id === id && r.agent_id === agent && r.owner_subject === ownerSubject
      );
      return row ? { status: row.status, error: row.error, errorKind: row.error_kind } : null;
    },
    async markResumed(runId, resume) {
      const id = runId;
      const now = new Date();
      return (
        tables.update(
          'agent_runs',
          (r) => r.id === id && r.status === 'failed',
          (r) => ({
            status: 'queued',
            error: null,
            error_kind: null,
            started_at: null,
            finished_at: null,
            waiting_until: null,
            active_ms: '0',
            cancel_requested_at: null,
            cancel_requested_by: null,
            resumed_at: now,
            resumed_by: resume.resumedBy,
            resume_count: r.resume_count + 1,
            resume_guidance: resume.guidance,
            resume_failure: resume.failure,
            updated_at: now,
          })
        ).length > 0
      );
    },
    async restoreFailure(runId, failure) {
      const id = runId;
      const now = new Date();
      tables.update('agent_runs', (r) => r.id === id && r.status === 'queued', {
        status: 'failed',
        error: failure.error,
        error_kind: failure.errorKind,
        finished_at: now,
        updated_at: now,
      });
    },
    async findRunLog(runId) {
      const id = runId;
      const row = tables.first('agent_run_log', (r) => r.run_id === id);
      return row ? runLogFromRow(row) : null;
    },
    async markLogQueued(runId) {
      const id = runId;
      tables.update('agent_run_log', (r) => r.run_id === id, {
        status: 'queued',
        finished_at: null,
      });
    },
    async recordOutcome(outcome) {
      const id = outcome.runId;
      const run = tables.first('agent_runs', (r) => r.id === id);
      const steps = tables.select('agent_run_steps', (r) => r.run_id === id);
      const lastFailed = outcome.failed
        ? orderBy(
            steps.filter((r) => r.status === 'failed'),
            [(r) => r.step_index, 'desc'],
            [(r) => r.iteration, 'desc'],
            [(r) => r.attempt, 'desc'],
            [(r) => r.id, 'desc']
          )[0]
        : undefined;
      const sum = (pick: (r: (typeof steps)[number]) => number) =>
        steps.reduce((total, r) => total + pick(r), 0);
      const now = new Date();
      const values = {
        run_id: outcome.runId,
        agent_id: outcome.agentId,
        owner_subject: outcome.ownerSubject,
        trigger_kind: run?.trigger_kind ?? 'manual',
        status: outcome.status,
        created_at: run?.created_at ?? now,
        finished_at: now,
        step_id: null,
        step_name: null,
        error_kind: outcome.errorKind,
        outcome_code: lastFailed?.outcome_code ? lastFailed.outcome_code.slice(0, 64) : null,
        error: outcome.error,
        input_tokens: sum((r) => r.input_tokens),
        output_tokens: sum((r) => r.output_tokens),
        tool_calls: sum((r) => r.tool_call_count),
        attempts: steps.length,
        steps_version: null,
      };
      const {
        run_id: _runId,
        agent_id: _agentId,
        owner_subject: _owner,
        trigger_kind: _kind,
        created_at: _created,
        ...update
      } = values;
      tables.upsert('agent_run_log', values, ['run_id'], update);
    },
    async findForExecution(wanted) {
      const id = wanted;
      const row = tables.first('agent_runs', (r) => r.id === id);
      return row ? executionFromRow(row) : null;
    },
    async updateExecution(wanted, patch) {
      const id = wanted;
      tables.update('agent_runs', (r) => r.id === id, {
        ...executionColumns(patch),
        updated_at: new Date(),
      });
    },
    async nameIfUnnamed(wanted, title) {
      const id = wanted;
      return (
        tables.update('agent_runs', (r) => r.id === id && (r.title ?? null) === null, {
          title,
          updated_at: new Date(),
        }).length > 0
      );
    },
    async findCancelState(wanted) {
      const id = wanted;
      const row = tables.first('agent_runs', (r) => r.id === id);
      return row ? { status: row.status, cancelRequestedAt: row.cancel_requested_at } : null;
    },
    async findChainLink(wanted) {
      const id = wanted;
      const row = tables.first('agent_runs', (r) => r.id === id);
      return row
        ? { triggerKind: row.trigger_kind, parentRunId: row.parent_run_id, lineage: row.lineage }
        : null;
    },
    async listTurns(wanted, stepId) {
      const id = wanted;
      return orderBy(
        tables.select('agent_run_steps', (r) => r.run_id === id && r.step_id === stepId),
        [(r) => r.attempt],
        [(r) => r.id]
      ).map(turnFromRow);
    },
    async openTurn(turn) {
      const now = new Date();
      // The executor's tripwire: a second executor of one run finds its turn taken.
      const taken = tables.first(
        'agent_run_steps',
        (r) =>
          r.run_id === turn.runId &&
          r.step_id === turn.stepId &&
          r.iteration === 0 &&
          r.attempt === turn.attempt
      );
      if (taken) throw uniqueViolation('agent_run_steps', 'agent_run_steps_run_step_attempt');
      tables.insert('agent_run_steps', {
        id: turn.id,
        run_id: turn.runId,
        step_id: turn.stepId,
        step_index: turn.attempt,
        attempt: turn.attempt,
        iteration: 0,
        status: 'running',
        started_at: now,
        detail: parseJson(turn.detail),
        finished_at: null,
        outcome: null,
        outcome_code: null,
        tool_call_count: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: null,
        cache_write_input_tokens: null,
        created_at: now,
        updated_at: now,
      });
    },
    async writeTurn(turnId, write) {
      const id = turnId;
      const now = new Date();
      tables.update('agent_run_steps', (r) => r.id === id, {
        ...turnWriteColumns(write),
        detail: parseJson(write.detail),
        ...(write.finished ? { finished_at: now } : {}),
        updated_at: now,
      });
    },
    async closeOpenTurns(wanted, status) {
      closeTurns(wanted, status);
    },
    async finishExecution(wanted, { status, errorKind, error }) {
      const id = wanted;
      const now = new Date();
      tables.update('agent_runs', (r) => r.id === id, {
        status,
        error_kind: errorKind,
        error,
        waiting_until: null,
        finished_at: now,
        updated_at: now,
      });
      closeTurns(id, 'canceled');
    },
    async cancelWaiting(wanted, reason) {
      const id = wanted;
      const now = new Date();
      tables.update('agent_runs', (r) => r.id === id, {
        status: 'canceled',
        waiting_until: null,
        finished_at: now,
        updated_at: now,
      });
      tables.update('actionable_items', (r) => r.run_id === id && r.status === 'suggested', {
        status: 'expired',
        decided_at: now,
        archived_at: now,
        result: toJson({ reason }),
        updated_at: now,
      });
      tables.update('agent_action_batches', (r) => r.run_id === id && r.status === 'proposed', {
        status: 'expired',
        updated_at: now,
      });
      closeTurns(id, 'canceled');
    },
    async stageBatch(batch) {
      const now = new Date();
      // The executor's tripwire: one batch per (run, turn).
      if (
        tables.first(
          'agent_action_batches',
          (r) => r.run_id === batch.runId && r.turn === batch.turn
        )
      ) {
        throw uniqueViolation('agent_action_batches', 'agent_action_batches_run_id_turn_key');
      }
      tables.insert('agent_action_batches', {
        id: batch.id,
        run_id: batch.runId,
        agent_id: batch.agentId,
        owner_subject: batch.ownerSubject,
        turn: batch.turn,
        status: batch.status,
        summary: batch.summary,
        actions: toJson(batch.actions),
        review_reason: batch.reviewReason,
        accepted_by: batch.acceptedBy,
        decided_at: batch.decided ? now : null,
        waiting_until: batch.waitingUntil,
        decided_by: null,
        comment: null,
        results: [],
        started_at: null,
        finished_at: null,
        created_at: now,
        updated_at: now,
      });
    },
    async findBatchState(wanted) {
      const id = wanted;
      const batch = tables.first('agent_action_batches', (r) => r.id === id);
      if (!batch) return null;
      const run = tables.first('agent_runs', (r) => r.id === batch.run_id);
      const agent = tables.first('agents', (r) => r.id === batch.agent_id);
      if (!run || !agent) return null;
      return batchStateFromRow({
        ...batch,
        run_status: run.status,
        cancel_requested_at: run.cancel_requested_at,
        agent_name: agent.name,
      });
    },
    async settleProposedBatch(wanted, { status, acceptedBy, decidedBy, comment }) {
      const id = wanted;
      const now = new Date();
      return (
        tables.update('agent_action_batches', (r) => r.id === id && r.status === 'proposed', {
          status,
          accepted_by: acceptedBy,
          decided_by: decidedBy,
          decided_at: now,
          comment,
          updated_at: now,
        }).length > 0
      );
    },
    async expireLiveBatch(wanted, comment) {
      const id = wanted;
      const now = new Date();
      tables.update(
        'agent_action_batches',
        (r) => r.id === id && (r.status === 'accepted' || r.status === 'executing'),
        { status: 'expired', comment, finished_at: now, updated_at: now }
      );
    },
    async claimBatch(wanted) {
      const id = wanted;
      const now = new Date();
      return (
        tables.update('agent_action_batches', (r) => r.id === id && r.status === 'accepted', {
          status: 'executing',
          started_at: now,
          updated_at: now,
        }).length > 0
      );
    },
    async saveBatchProgress(wanted, results) {
      const id = wanted;
      tables.update('agent_action_batches', (r) => r.id === id, {
        ...(results === undefined ? {} : { results: toJson(results) }),
        updated_at: new Date(),
      });
    },
    async completeBatch(wanted, results) {
      const id = wanted;
      const now = new Date();
      tables.update('agent_action_batches', (r) => r.id === id, {
        status: 'completed',
        results: toJson(results),
        finished_at: now,
        updated_at: now,
      });
    },
    async raiseTurnCard(card) {
      // The partial unique index (run, step, iteration, attempt) where
      // run_id is set, which the generated schema does not carry.
      const run = card.runId;
      const taken = tables.first(
        'actionable_items',
        (r) =>
          r.run_id === run &&
          r.step_id === card.stepId &&
          r.iteration === 0 &&
          r.attempt === card.attempt
      );
      if (taken) return false;
      const values = turnCardValues(card);
      tables.insert('actionable_items', {
        ...itemDefaults(new Date()),
        ...values,
        evidence: [],
        suggested_action: parseJson(values.suggested_action),
      });
      return true;
    },
    async findTurnCard(wanted, stepId, attempt) {
      const run = wanted;
      const [row] = orderBy(
        tables.select(
          'actionable_items',
          (r) => r.run_id === run && r.step_id === stepId && r.attempt === attempt
        ),
        [(r) => r.id]
      );
      return row
        ? { id: row.id, status: row.status, result: row.result, decidedBy: row.decided_by }
        : null;
    },
    async expireCard(cardId, result) {
      const id = cardId;
      const now = new Date();
      return (
        tables.update('actionable_items', (r) => r.id === id && r.status === 'suggested', {
          status: 'expired',
          decided_at: now,
          archived_at: now,
          result: toJson(result),
          updated_at: now,
        }).length > 0
      );
    },
  };
}
