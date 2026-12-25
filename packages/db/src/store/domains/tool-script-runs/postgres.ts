import { sql, type Kysely, type Selectable } from 'kysely';
import type { DB, ToolScriptRuns } from '../../../db.types';
import type {
  ToolScriptOwner,
  ToolScriptRunRecord,
  ToolScriptRunStatus,
  ToolScriptRunStore,
} from './types';

const STATUSES: readonly ToolScriptRunStatus[] = ['running', 'completed', 'failed', 'interrupted'];

function fromRow(row: Selectable<ToolScriptRuns>): ToolScriptRunRecord {
  return {
    id: row.id,
    chatId: row.chat_id,
    agentRunId: row.agent_run_id,
    callId: row.call_id,
    status: STATUSES.find((status) => status === row.status) ?? 'interrupted',
    spec: row.spec,
    progress: row.progress,
    unsafe: row.unsafe,
    resumes: row.resumes,
    deadlineAt: row.deadline_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const ownerColumns = (owner: ToolScriptOwner) =>
  'chatId' in owner
    ? { chat_id: owner.chatId, agent_run_id: null }
    : { chat_id: null, agent_run_id: owner.agentRunId };

export function postgresToolScriptRuns(db: () => Kysely<DB>): ToolScriptRunStore {
  return {
    async create(run) {
      const row = await db()
        .insertInto('tool_script_runs')
        .values({
          ...ownerColumns(run.owner),
          call_id: run.callId,
          spec: run.spec,
          deadline_at: run.deadlineAt,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return fromRow(row);
    },
    async find(id) {
      const row = await db()
        .selectFrom('tool_script_runs')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? fromRow(row) : null;
    },
    async findByCall(owner, callId) {
      const row = await db()
        .selectFrom('tool_script_runs')
        .selectAll()
        .where((eb) =>
          'chatId' in owner
            ? eb('chat_id', '=', owner.chatId)
            : eb('agent_run_id', '=', owner.agentRunId)
        )
        .where('call_id', '=', callId)
        .executeTakeFirst();
      return row ? fromRow(row) : null;
    },
    async update(id, change) {
      const row = await db()
        .updateTable('tool_script_runs')
        .set({
          ...(change.status ? { status: change.status } : {}),
          ...(change.unsafe === undefined ? {} : { unsafe: change.unsafe }),
          ...(change.spec === undefined ? {} : { spec: change.spec }),
          ...(change.progress === undefined ? {} : { progress: change.progress }),
          ...(change.resumed ? { resumes: sql<number>`resumes + 1` } : {}),
          updated_at: sql<Date>`NOW()`,
        })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirst();
      return row ? fromRow(row) : null;
    },
    async saveCheckpoint(runId, checkpoint) {
      await db()
        .insertInto('tool_script_checkpoints')
        .values({ run_id: runId, ...checkpoint })
        .onConflict((oc) =>
          oc.columns(['run_id', 'key']).doUpdateSet({
            name: checkpoint.name,
            value: checkpoint.value,
            bytes: checkpoint.bytes,
          })
        )
        .execute();
    },
    async listCheckpoints(runId) {
      const rows = await db()
        .selectFrom('tool_script_checkpoints')
        .selectAll()
        .where('run_id', '=', runId)
        .orderBy('created_at')
        .orderBy('key')
        .execute();
      return rows.map((row) => ({
        key: row.key,
        name: row.name,
        value: row.value,
        bytes: row.bytes,
        createdAt: row.created_at,
      }));
    },
    async copyCheckpoints(fromRunId, toRunId) {
      const result = await db()
        .insertInto('tool_script_checkpoints')
        .columns(['run_id', 'key', 'name', 'value', 'bytes', 'created_at'])
        .expression((eb) =>
          eb
            .selectFrom('tool_script_checkpoints')
            .select([
              sql<string>`${toRunId}::uuid`.as('run_id'),
              'key',
              'name',
              'value',
              'bytes',
              'created_at',
            ])
            .where('run_id', '=', fromRunId)
        )
        .onConflict((oc) => oc.columns(['run_id', 'key']).doNothing())
        .executeTakeFirst();
      return Number(result.numInsertedOrUpdatedRows ?? 0);
    },
  };
}
