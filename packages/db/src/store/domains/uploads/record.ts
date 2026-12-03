import type { Selectable } from 'kysely';
import type { Uploads } from '../../../db.types';
import type { UploadRecord } from './types';

export function uploadFromRow(row: Selectable<Uploads>): UploadRecord {
  return {
    id: row.id,
    ownerSubject: row.owner_subject,
    artifactId: row.artifact_id,
    chatId: row.chat_id,
    projectId: row.project_id,
    mode: row.mode,
    keyKind: row.key_kind,
    blobKey: row.blob_key,
    filename: row.filename,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    partBytes: row.part_bytes,
    partCount: row.part_count,
    header: row.header,
    status: row.status,
    expiresAt: new Date(row.expires_at),
    createdAt: new Date(row.created_at),
    completedAt: row.completed_at ? new Date(row.completed_at) : null,
  };
}
