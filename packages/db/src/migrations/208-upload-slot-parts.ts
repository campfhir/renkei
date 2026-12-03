import { Kysely, sql } from 'kysely';

/**
 * An upload slot for a file of any size
 * (docs/streaming-uploads-design.md, "Upload slots").
 *
 * `upload_slots.max_bytes` was an `integer`, which holds nothing over
 * 2 GiB: it becomes a `bigint`. A slot whose file arrives in parts is
 * `receiving` between its first part and its last — a status beside
 * `pending`, `completed`, `failed` and `expired`, in the same column.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE upload_slots ALTER COLUMN max_bytes TYPE bigint`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`UPDATE upload_slots SET max_bytes = 2147483647 WHERE max_bytes > 2147483647`.execute(
    db
  );
  await sql`ALTER TABLE upload_slots ALTER COLUMN max_bytes TYPE integer`.execute(db);
}
