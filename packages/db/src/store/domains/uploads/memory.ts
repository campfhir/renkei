import { orderBy, page } from '../../memory/order';
import { uniqueViolation, type MemoryTables } from '../../memory/tables';
import { uploadFromRow } from './record';
import type { UploadRecord, UploadStore } from './types';

export function memoryUploads(tables: MemoryTables): UploadStore {
  /** Flips an open upload to `status` and drops its parts. */
  const settle = (uploadId: string, status: 'completed' | 'abandoned'): UploadRecord | null => {
    const [row] = tables.update('uploads', (r) => r.id === uploadId && r.status === 'open', {
      status,
      ...(status === 'completed' ? { completed_at: new Date() } : {}),
    });
    if (!row) return null;
    tables.delete('upload_parts', (r) => r.upload_id === uploadId);
    return uploadFromRow(row);
  };

  return {
    async start(input) {
      // An upload is started once: its id is what every part names.
      if (tables.first('uploads', (r) => r.id === input.id)) {
        throw uniqueViolation('uploads', 'uploads_pkey');
      }
      tables.insert('uploads', {
        id: input.id,
        owner_subject: input.ownerSubject,
        artifact_id: input.artifactId,
        chat_id: input.chatId,
        project_id: input.projectId,
        mode: input.mode,
        key_kind: input.keyKind,
        blob_key: input.blobKey,
        filename: input.filename,
        content_type: input.contentType,
        size_bytes: String(input.sizeBytes),
        part_bytes: input.partBytes,
        part_count: input.partCount,
        header: input.header,
        status: 'open',
        expires_at: input.expiresAt,
        created_at: new Date(),
        completed_at: null,
      });
    },
    async get(uploadId) {
      const row = tables.first('uploads', (r) => r.id === uploadId);
      return row ? uploadFromRow(row) : null;
    },
    async recordPart(uploadId, index) {
      if (!tables.first('uploads', (r) => r.id === uploadId && r.status === 'open')) return false;
      if (
        !tables.first('upload_parts', (r) => r.upload_id === uploadId && r.part_index === index)
      ) {
        tables.insert('upload_parts', { upload_id: uploadId, part_index: index });
      }
      return true;
    },
    async parts(uploadId) {
      return tables
        .select('upload_parts', (r) => r.upload_id === uploadId)
        .map((r) => r.part_index)
        .sort((a, b) => a - b);
    },
    async complete(uploadId) {
      return settle(uploadId, 'completed');
    },
    async abandon(uploadId) {
      return settle(uploadId, 'abandoned');
    },
    async listExpired(limit) {
      const now = Date.now();
      return page(
        orderBy(
          tables.select('uploads', (r) => r.status === 'open' && r.expires_at.getTime() < now),
          [(r) => r.expires_at],
          [(r) => r.id]
        ),
        limit
      ).map(uploadFromRow);
    },
    async reservedBytes(ownerSubject) {
      return tables
        .select('uploads', (r) => r.owner_subject === ownerSubject && r.status === 'open')
        .reduce((sum, r) => sum + Number(r.size_bytes), 0);
    },
  };
}
