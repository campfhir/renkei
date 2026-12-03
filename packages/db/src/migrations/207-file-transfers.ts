import { Kysely, sql } from 'kysely';

/**
 * A stored file on its way somewhere else, in the background
 * (docs/streaming-uploads-design.md, "Transfers").
 *
 * `file_transfers`: one row per move of an artifact out of the store —
 * into a code workspace's checkout first; shares and the rest later.
 * `destination` says where (its shape belongs to `destination_kind`),
 * `offset_bytes` is the worker's last note of how far it got (the
 * destination's own count is the truth it resumes from), and `status`
 * is `queued`, `running`, `paused`, `done`, `failed` or `cancelled`,
 * with `reason` saying why it paused or failed, in words for the person.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE file_transfers (
      id uuid PRIMARY KEY,
      owner_subject varchar(255) NOT NULL,
      artifact_id uuid NOT NULL,
      destination_kind varchar(32) NOT NULL,
      destination jsonb NOT NULL,
      filename varchar(255) NOT NULL,
      size_bytes bigint NOT NULL,
      offset_bytes bigint NOT NULL DEFAULT 0,
      status varchar(16) NOT NULL DEFAULT 'queued',
      reason text,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW(),
      finished_at timestamptz
    )
  `.execute(db);
  await sql`
    CREATE INDEX file_transfers_owner_idx ON file_transfers (owner_subject, created_at DESC, id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS file_transfers`.execute(db);
}
