import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { uploadFromRow } from './record';
import type { UploadRecord, UploadStore } from './types';

export function postgresUploads(db: () => Kysely<DB>): UploadStore {
  /** Flips an open upload to `status` and drops its parts, in one transaction. */
  const settle = (
    uploadId: string,
    status: 'completed' | 'abandoned'
  ): Promise<UploadRecord | null> =>
    db()
      .transaction()
      .execute(async (trx) => {
        const row = await trx
          .updateTable('uploads')
          .set({
            status,
            ...(status === 'completed' ? { completed_at: sql<Date>`NOW()` } : {}),
          })
          .where('id', '=', uploadId)
          .where('status', '=', 'open')
          .returningAll()
          .executeTakeFirst();
        if (!row) return null;
        await trx.deleteFrom('upload_parts').where('upload_id', '=', uploadId).execute();
        return uploadFromRow(row);
      });

  return {
    async start(input) {
      await db()
        .insertInto('uploads')
        .values({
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
          size_bytes: input.sizeBytes,
          part_bytes: input.partBytes,
          part_count: input.partCount,
          header: input.header,
          expires_at: input.expiresAt,
        })
        .execute();
    },
    async get(uploadId) {
      const row = await db()
        .selectFrom('uploads')
        .selectAll()
        .where('id', '=', uploadId)
        .executeTakeFirst();
      return row ? uploadFromRow(row) : null;
    },
    async recordPart(uploadId, index) {
      // The insert reads the upload in the same statement, so a part is
      // never noted on an upload that was settled a moment before.
      const noted = await sql<{ id: string }>`
        WITH open AS (SELECT id FROM uploads WHERE id = ${uploadId} AND status = 'open'),
        noted AS (
          INSERT INTO upload_parts (upload_id, part_index)
          SELECT id, ${index} FROM open
          ON CONFLICT DO NOTHING
        )
        SELECT id FROM open
      `.execute(db());
      return noted.rows.length > 0;
    },
    async parts(uploadId) {
      const rows = await db()
        .selectFrom('upload_parts')
        .select('part_index')
        .where('upload_id', '=', uploadId)
        .orderBy('part_index')
        .execute();
      return rows.map((row) => row.part_index);
    },
    complete: (uploadId) => settle(uploadId, 'completed'),
    abandon: (uploadId) => settle(uploadId, 'abandoned'),
    async listExpired(limit) {
      const rows = await db()
        .selectFrom('uploads')
        .selectAll()
        .where('status', '=', 'open')
        .where('expires_at', '<', sql<Date>`NOW()`)
        .orderBy('expires_at')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(uploadFromRow);
    },
    async reservedBytes(ownerSubject) {
      const row = await db()
        .selectFrom('uploads')
        .select((eb) => eb.fn.coalesce(eb.fn.sum<string>('size_bytes'), sql<string>`0`).as('bytes'))
        .where('owner_subject', '=', ownerSubject)
        .where('status', '=', 'open')
        .executeTakeFirstOrThrow();
      return Number(row.bytes);
    },
  };
}
