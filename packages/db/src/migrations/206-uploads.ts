import { Kysely, sql } from 'kysely';

/**
 * A file on its way in, in parts (docs/streaming-uploads-design.md).
 *
 * `uploads`: one row from the moment a person starts an upload to the
 * moment it is completed or given up. It says where the file is going
 * (the artifact it will be, and the chat or project that will hold it),
 * how it is cut into parts, and how it is sealed: `header` is the sealed
 * file's header (base64), fixed at the start so every part seals under
 * the same one, and `key_kind` is whose key that is — the chat's, or the
 * artifact's own. `open` until completed or abandoned; an upload still
 * open past `expires_at` is abandoned by the sweep.
 *
 * `upload_parts`: which parts are stored. A row per part, so parts sent
 * side by side never write the same row; a part sent again is the same
 * row. They go when the upload is completed or abandoned.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE uploads (
      id uuid PRIMARY KEY,
      owner_subject varchar(255) NOT NULL,
      artifact_id uuid NOT NULL,
      chat_id uuid,
      project_id uuid,
      mode varchar(16),
      key_kind varchar(16) NOT NULL,
      blob_key varchar(255) NOT NULL,
      filename varchar(255) NOT NULL,
      content_type varchar(127) NOT NULL,
      size_bytes bigint NOT NULL,
      part_bytes integer NOT NULL,
      part_count integer NOT NULL,
      header text NOT NULL,
      status varchar(16) NOT NULL DEFAULT 'open',
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      completed_at timestamptz
    )
  `.execute(db);
  await sql`
    CREATE INDEX uploads_open_expires_idx ON uploads (expires_at, id) WHERE status = 'open'
  `.execute(db);
  await sql`
    CREATE TABLE upload_parts (
      upload_id uuid NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
      part_index integer NOT NULL,
      PRIMARY KEY (upload_id, part_index)
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS upload_parts`.execute(db);
  await sql`DROP TABLE IF EXISTS uploads`.execute(db);
}
