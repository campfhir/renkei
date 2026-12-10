import type { Selectable } from 'kysely';
import type { CodeMachineCalls, CodeMachines } from '../../../db.types';
import type { CodeMachineCallRecord, CodeMachineRecord } from './types';

const date = (value: Date | string | null) => (value ? new Date(value) : null);

export function codeMachineFromRow(row: Selectable<CodeMachines>): CodeMachineRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    subject: row.subject,
    label: row.label,
    root: row.root,
    connection: row.connection,
    connectedAt: new Date(row.connected_at),
    seenAt: new Date(row.seen_at),
    sendsQueue: row.sends_queue,
    disconnectedAt: date(row.disconnected_at),
    filesChangedAt: date(row.files_changed_at),
  };
}

export function codeMachineCallFromRow(row: Selectable<CodeMachineCalls>): CodeMachineCallRecord {
  return {
    id: row.id,
    machineId: row.machine_id,
    chatId: row.chat_id,
    tool: row.tool,
    input: row.input,
    result: row.result,
    isError: row.is_error,
    createdAt: new Date(row.created_at),
    deliveredAt: date(row.delivered_at),
    answeredAt: date(row.answered_at),
    canceledAt: date(row.canceled_at),
  };
}
