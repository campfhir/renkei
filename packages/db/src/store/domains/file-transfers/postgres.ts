import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { fileTransferFromRow, FINISHED } from './record';
import type { FileTransferStore } from './types';

export function postgresFileTransfers(db: () => Kysely<DB>): FileTransferStore {
  return {
    async create(input) {
      await db()
        .insertInto('file_transfers')
        .values({
          id: input.id,
          owner_subject: input.ownerSubject,
          artifact_id: input.artifactId,
          destination_kind: input.destinationKind,
          destination: JSON.stringify(input.destination),
          filename: input.filename,
          size_bytes: input.sizeBytes,
        })
        .execute();
    },
    async get(transferId) {
      const row = await db()
        .selectFrom('file_transfers')
        .selectAll()
        .where('id', '=', transferId)
        .executeTakeFirst();
      return row ? fileTransferFromRow(row) : null;
    },
    async listByOwner(ownerSubject, limit) {
      const rows = await db()
        .selectFrom('file_transfers')
        .selectAll()
        .where('owner_subject', '=', ownerSubject)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(fileTransferFromRow);
    },
    async listIdle(before, limit) {
      const rows = await db()
        .selectFrom('file_transfers')
        .selectAll()
        .where('status', 'in', ['queued', 'running', 'paused'])
        .where('updated_at', '<', before)
        .orderBy('updated_at')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(fileTransferFromRow);
    },
    async progress(transferId, offsetBytes) {
      const row = await db()
        .updateTable('file_transfers')
        .set({ offset_bytes: offsetBytes, status: 'running', updated_at: sql<Date>`NOW()` })
        .where('id', '=', transferId)
        .where('status', 'in', ['queued', 'running'])
        .returning('id')
        .executeTakeFirst();
      return row !== undefined;
    },
    async setDestination(transferId, destination) {
      const row = await db()
        .updateTable('file_transfers')
        .set({ destination: JSON.stringify(destination), updated_at: sql<Date>`NOW()` })
        .where('id', '=', transferId)
        .returning('id')
        .executeTakeFirst();
      return row !== undefined;
    },
    async transition(transferId, from, status, reason) {
      if (from.length === 0) return null;
      const row = await db()
        .updateTable('file_transfers')
        .set({
          status,
          reason,
          updated_at: sql<Date>`NOW()`,
          ...(FINISHED.includes(status) ? { finished_at: sql<Date>`NOW()` } : {}),
        })
        .where('id', '=', transferId)
        .where('status', 'in', [...from])
        .returningAll()
        .executeTakeFirst();
      return row ? fileTransferFromRow(row) : null;
    },
  };
}
