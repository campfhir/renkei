import { orderBy, page } from '../../memory/order';
import { toJson, uniqueViolation, type MemoryTables } from '../../memory/tables';
import { fileTransferFromRow, FINISHED } from './record';
import type { FileTransferStore } from './types';

export function memoryFileTransfers(tables: MemoryTables): FileTransferStore {
  return {
    async create(input) {
      // A transfer is created once: its id is what the queued message names.
      if (tables.first('file_transfers', (r) => r.id === input.id)) {
        throw uniqueViolation('file_transfers', 'file_transfers_pkey');
      }
      const now = new Date();
      tables.insert('file_transfers', {
        id: input.id,
        owner_subject: input.ownerSubject,
        artifact_id: input.artifactId,
        destination_kind: input.destinationKind,
        destination: toJson(input.destination),
        filename: input.filename,
        size_bytes: String(input.sizeBytes),
        offset_bytes: '0',
        status: 'queued',
        reason: null,
        created_at: now,
        updated_at: now,
        finished_at: null,
      });
    },
    async get(transferId) {
      const row = tables.first('file_transfers', (r) => r.id === transferId);
      return row ? fileTransferFromRow(row) : null;
    },
    async listByOwner(ownerSubject, limit) {
      return page(
        orderBy(
          tables.select('file_transfers', (r) => r.owner_subject === ownerSubject),
          [(r) => r.created_at, 'desc'],
          [(r) => r.id]
        ),
        limit
      ).map(fileTransferFromRow);
    },
    async listIdle(before, limit) {
      return page(
        orderBy(
          tables.select(
            'file_transfers',
            (r) =>
              (r.status === 'queued' || r.status === 'running' || r.status === 'paused') &&
              new Date(r.updated_at).getTime() < before.getTime()
          ),
          [(r) => r.updated_at],
          [(r) => r.id]
        ),
        limit
      ).map(fileTransferFromRow);
    },
    async progress(transferId, offsetBytes) {
      const rows = tables.update(
        'file_transfers',
        (r) => r.id === transferId && (r.status === 'queued' || r.status === 'running'),
        { offset_bytes: String(offsetBytes), status: 'running', updated_at: new Date() }
      );
      return rows.length > 0;
    },
    async setDestination(transferId, destination) {
      const rows = tables.update('file_transfers', (r) => r.id === transferId, {
        destination: toJson(destination),
        updated_at: new Date(),
      });
      return rows.length > 0;
    },
    async transition(transferId, from, status, reason) {
      const now = new Date();
      const [row] = tables.update(
        'file_transfers',
        (r) => r.id === transferId && from.some((state) => state === r.status),
        {
          status,
          reason,
          updated_at: now,
          ...(FINISHED.includes(status) ? { finished_at: now } : {}),
        }
      );
      return row ? fileTransferFromRow(row) : null;
    },
  };
}
