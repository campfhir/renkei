import type { Selectable } from 'kysely';
import { isRecord } from '@renkei/guards';
import type { FileTransfers } from '../../../db.types';
import type { FileTransferRecord } from './types';

export function fileTransferFromRow(row: Selectable<FileTransfers>): FileTransferRecord {
  return {
    id: row.id,
    ownerSubject: row.owner_subject,
    artifactId: row.artifact_id,
    destinationKind: row.destination_kind,
    destination: isRecord(row.destination) ? row.destination : {},
    filename: row.filename,
    sizeBytes: Number(row.size_bytes),
    offsetBytes: Number(row.offset_bytes),
    status: row.status,
    reason: row.reason,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    finishedAt: row.finished_at ? new Date(row.finished_at) : null,
  };
}

/** invariant: a transfer does not leave these states. */
export const FINISHED = ['done', 'failed', 'cancelled'];
