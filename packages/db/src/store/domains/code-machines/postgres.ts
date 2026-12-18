import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { codeMachineCallFromRow, codeMachineFromRow } from './record';
import type { CodeMachineStore } from './types';

export function postgresCodeMachines(db: () => Kysely<DB>): CodeMachineStore {
  return {
    async connect(input) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const row = await trx
            .insertInto('code_machines')
            .values({
              space_id: input.spaceId,
              subject: input.subject,
              label: input.label,
              root: input.root,
              connection: input.connection,
              sends_queue: input.sendsQueue,
              connected_at: input.now,
              seen_at: input.now,
              disconnected_at: null,
            })
            .onConflict((oc) =>
              oc.columns(['space_id', 'subject']).doUpdateSet({
                label: input.label,
                root: input.root,
                connection: input.connection,
                sends_queue: input.sendsQueue,
                connected_at: input.now,
                seen_at: input.now,
                disconnected_at: null,
              })
            )
            .returningAll()
            .executeTakeFirstOrThrow();
          await trx
            .updateTable('code_machine_calls')
            .set({ delivered_at: null })
            .where('machine_id', '=', row.id)
            .where('answered_at', 'is', null)
            .execute();
          return codeMachineFromRow(row);
        });
    },
    async touch(id, connection, now) {
      const result = await db()
        .updateTable('code_machines')
        .set({ seen_at: now })
        .where('id', '=', id)
        .where('connection', '=', connection)
        .where('disconnected_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async disconnect(id, connection, now) {
      await db()
        .transaction()
        .execute(async (trx) => {
          const gone = await trx
            .updateTable('code_machines')
            .set({ disconnected_at: now })
            .where('id', '=', id)
            .where('connection', '=', connection)
            .where('disconnected_at', 'is', null)
            .executeTakeFirst();
          if (Number(gone.numUpdatedRows) > 0) {
            await trx.deleteFrom('code_machine_calls').where('machine_id', '=', id).execute();
          }
        });
    },
    async getForSpace(spaceId, subject, since) {
      const row = await db()
        .selectFrom('code_machines')
        .selectAll()
        .where('space_id', '=', spaceId)
        .where('subject', '=', subject)
        .where('seen_at', '>=', since)
        .where('disconnected_at', 'is', null)
        .executeTakeFirst();
      return row ? codeMachineFromRow(row) : null;
    },
    async getLastForSpace(spaceId, subject) {
      const row = await db()
        .selectFrom('code_machines')
        .selectAll()
        .where('space_id', '=', spaceId)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row ? codeMachineFromRow(row) : null;
    },
    async getLastForFolder(subject, label, root) {
      const row = await db()
        .selectFrom('code_machines')
        .innerJoin('spaces', 'spaces.id', 'code_machines.space_id')
        .selectAll('code_machines')
        .where('code_machines.subject', '=', subject)
        .where('code_machines.label', '=', label)
        .where('code_machines.root', '=', root)
        .where('spaces.local', '=', true)
        .orderBy('code_machines.connected_at', 'desc')
        .orderBy('code_machines.id')
        .limit(1)
        .executeTakeFirst();
      return row ? codeMachineFromRow(row) : null;
    },
    async markFilesChanged(id, now) {
      const result = await db()
        .updateTable('code_machines')
        .set({ files_changed_at: now })
        .where('id', '=', id)
        .where('disconnected_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async get(id) {
      const row = await db()
        .selectFrom('code_machines')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? codeMachineFromRow(row) : null;
    },
    async createCall(input) {
      const row = await db()
        .insertInto('code_machine_calls')
        .values({
          machine_id: input.machineId,
          chat_id: input.chatId,
          tool: input.tool,
          input: input.input,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return codeMachineCallFromRow(row);
    },
    async getCall(id) {
      const row = await db()
        .selectFrom('code_machine_calls')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? codeMachineCallFromRow(row) : null;
    },
    async claimCalls(machineId, now) {
      const rows = await db()
        .updateTable('code_machine_calls')
        .set({ delivered_at: now })
        .where('machine_id', '=', machineId)
        .where('delivered_at', 'is', null)
        .where('answered_at', 'is', null)
        .where('canceled_at', 'is', null)
        .returningAll()
        .execute();
      return rows
        .map(codeMachineCallFromRow)
        .sort(
          (a, b) =>
            a.createdAt.getTime() - b.createdAt.getTime() ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        );
    },
    async answerCall(input) {
      const result = await db()
        .updateTable('code_machine_calls')
        .set({ result: input.result, is_error: input.isError, answered_at: input.now })
        .where('id', '=', input.id)
        .where('machine_id', '=', input.machineId)
        .where('answered_at', 'is', null)
        .where('canceled_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows);
    },
    async cancelCall(id, now) {
      const result = await db()
        .updateTable('code_machine_calls')
        .set({ canceled_at: now })
        .where('id', '=', id)
        .where('answered_at', 'is', null)
        .where('canceled_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows);
    },
    async takeCanceled(machineId) {
      const rows = await db()
        .deleteFrom('code_machine_calls')
        .where('machine_id', '=', machineId)
        .where('canceled_at', 'is not', null)
        .returning(['id', 'delivered_at'])
        .execute();
      return rows
        .filter((row) => row.delivered_at !== null)
        .map((row) => row.id)
        .sort();
    },
    async deleteCall(id) {
      await db().deleteFrom('code_machine_calls').where('id', '=', id).execute();
    },
  };
}
