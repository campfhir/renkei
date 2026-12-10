import { orderBy } from '../../memory/order';
import type { MemoryTables } from '../../memory/tables';
import { codeMachineCallFromRow, codeMachineFromRow } from './record';
import type { CodeMachineStore } from './types';

const MACHINES = 'code_machines';
const CALLS = 'code_machine_calls';

export function memoryCodeMachines(tables: MemoryTables): CodeMachineStore {
  return {
    async connect(input) {
      const held = {
        label: input.label,
        root: input.root,
        connection: input.connection,
        sends_queue: input.sendsQueue,
        connected_at: input.now,
        seen_at: input.now,
        disconnected_at: null,
      };
      const row = tables.upsert(
        MACHINES,
        {
          id: globalThis.crypto.randomUUID(),
          project_id: input.projectId,
          subject: input.subject,
          files_changed_at: null,
          ...held,
        },
        ['project_id', 'subject'],
        held
      );
      if (!row) throw new Error('the machine was not stored');
      tables.update(CALLS, (r) => r.machine_id === row.id && r.answered_at === null, {
        delivered_at: null,
      });
      return codeMachineFromRow(row);
    },
    async touch(id, connection, now) {
      return (
        tables.update(
          MACHINES,
          (r) => r.id === id && r.connection === connection && r.disconnected_at === null,
          { seen_at: now }
        ).length > 0
      );
    },
    async disconnect(id, connection, now) {
      const gone = tables.update(
        MACHINES,
        (r) => r.id === id && r.connection === connection && r.disconnected_at === null,
        { disconnected_at: now }
      );
      if (gone.length > 0) tables.delete(CALLS, (r) => r.machine_id === id);
    },
    async getForProject(projectId, subject, since) {
      const row = tables.first(
        MACHINES,
        (r) =>
          r.project_id === projectId &&
          r.subject === subject &&
          r.seen_at.getTime() >= since.getTime() &&
          r.disconnected_at === null
      );
      return row ? codeMachineFromRow(row) : null;
    },
    async getLastForProject(projectId, subject) {
      const row = tables.first(
        MACHINES,
        (r) => r.project_id === projectId && r.subject === subject
      );
      return row ? codeMachineFromRow(row) : null;
    },
    async markFilesChanged(id, now) {
      return (
        tables.update(MACHINES, (r) => r.id === id && r.disconnected_at === null, {
          files_changed_at: now,
        }).length > 0
      );
    },
    async get(id) {
      const row = tables.first(MACHINES, (r) => r.id === id);
      return row ? codeMachineFromRow(row) : null;
    },
    async createCall(input) {
      return codeMachineCallFromRow(
        tables.insert(CALLS, {
          id: globalThis.crypto.randomUUID(),
          machine_id: input.machineId,
          chat_id: input.chatId,
          tool: input.tool,
          input: input.input,
          result: null,
          is_error: false,
          created_at: new Date(),
          delivered_at: null,
          answered_at: null,
          canceled_at: null,
        })
      );
    },
    async getCall(id) {
      const row = tables.first(CALLS, (r) => r.id === id);
      return row ? codeMachineCallFromRow(row) : null;
    },
    async claimCalls(machineId, now) {
      const rows = tables.update(
        CALLS,
        (r) =>
          r.machine_id === machineId &&
          r.delivered_at === null &&
          r.answered_at === null &&
          r.canceled_at === null,
        { delivered_at: now }
      );
      return orderBy(rows, [(r) => r.created_at], [(r) => r.id]).map(codeMachineCallFromRow);
    },
    async answerCall(input) {
      return tables.update(
        CALLS,
        (r) =>
          r.id === input.id &&
          r.machine_id === input.machineId &&
          r.answered_at === null &&
          r.canceled_at === null,
        { result: input.result, is_error: input.isError, answered_at: input.now }
      ).length;
    },
    async cancelCall(id, now) {
      return tables.update(
        CALLS,
        (r) => r.id === id && r.answered_at === null && r.canceled_at === null,
        { canceled_at: now }
      ).length;
    },
    async takeCanceled(machineId) {
      return tables
        .delete(CALLS, (r) => r.machine_id === machineId && r.canceled_at !== null)
        .filter((r) => r.delivered_at !== null)
        .map((r) => r.id)
        .sort();
    },
    async deleteCall(id) {
      tables.delete(CALLS, (r) => r.id === id);
    },
  };
}
