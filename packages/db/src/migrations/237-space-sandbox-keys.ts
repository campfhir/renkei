import { type Kysely, sql } from 'kysely';

/**
 * The sandbox's names for a space follow migration 236: the kind
 * `project` becomes `space`, the route keys `code-project:<id>` and
 * `chat-project:<id>` become `code-space:<id>` and `chat-space:<id>`, and
 * the scratch scope `project:<id>` becomes `space:<id>`.
 *
 * A clean break, by decision. The sandbox worker files a checkout under
 * the hash of its key and seals a space's environment under a key made
 * from it, so nothing a worker holds under an old name is found under the
 * new one:
 *
 *   - Renamed in place, because they describe the machine and not what is
 *     on its disk: the orchestrator's sandboxes and their archives, which
 *     instance serves a space, and a space's size requests.
 *   - Forgotten: which checkout a code space and its chats work in, so the
 *     next chat clones again, and a space's environment variables, which
 *     no key opens any more and people enter again.
 *   - Left under their old names: the rows of the checkouts, services and
 *     staged files themselves. Nothing reads them by those names again;
 *     the worker's own sweeps remove each with its bytes when it expires.
 *
 * `down` puts the names back. What `up` forgot stays forgotten.
 */

const PREFIXES: readonly (readonly [string, string])[] = [
  ['code-project:', 'code-space:'],
  ['chat-project:', 'chat-space:'],
];

/** The columns that hold a route key, and are renamed in place. */
const ROUTE_KEYS: readonly (readonly [string, string])[] = [
  ['sandboxes', 'route_key'],
  ['sandbox_archives', 'route_key'],
  ['sandbox_assignments', 'subject'],
  ['sandbox_size_requests', 'subject'],
];

async function renamePrefix(
  db: Kysely<unknown>,
  table: string,
  column: string,
  from: string,
  to: string
): Promise<void> {
  await sql`
    UPDATE ${sql.table(table)}
    SET ${sql.ref(column)} = ${to} || substr(${sql.ref(column)}, ${from.length + 1})
    WHERE left(${sql.ref(column)}, ${from.length}) = ${from}
  `.execute(db);
}

async function renameKeys(
  db: Kysely<unknown>,
  prefixes: readonly (readonly [string, string])[]
): Promise<void> {
  for (const [from, to] of prefixes) {
    for (const [table, column] of ROUTE_KEYS) {
      await renamePrefix(db, table, column, from, to);
    }
    // A sandbox also lists who it serves, its own key first.
    await sql`
      UPDATE sandboxes
      SET subjects = ARRAY(
        SELECT CASE
          WHEN left(served, ${from.length}) = ${from}
            THEN ${to} || substr(served, ${from.length + 1})
          ELSE served
        END
        FROM unnest(subjects) WITH ORDINALITY AS each(served, position)
        ORDER BY position
      )
      WHERE EXISTS (
        SELECT 1 FROM unnest(subjects) AS served WHERE left(served, ${from.length}) = ${from}
      )
    `.execute(db);
  }
}

async function renameKind(db: Kysely<unknown>, from: string, to: string): Promise<void> {
  await sql`ALTER TABLE sandboxes DROP CONSTRAINT sandboxes_kind_check`.execute(db);
  await sql`UPDATE sandboxes SET kind = ${to} WHERE kind = ${from}`.execute(db);
  await sql`
    ALTER TABLE sandboxes ADD CONSTRAINT sandboxes_kind_check
    CHECK (kind IN ('user', 'agent', ${sql.lit(to)}, 'system'))
  `.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await renameKind(db, 'project', 'space');
  await renameKeys(db, PREFIXES);
  await renamePrefix(db, 'oauth_access_tokens', 'sandbox_scope', 'project:', 'space:');

  await sql`UPDATE chats SET workspace_id = NULL WHERE workspace_id IS NOT NULL`.execute(db);
  await sql`UPDATE spaces SET workspace_id = NULL WHERE workspace_id IS NOT NULL`.execute(db);
  await sql`DELETE FROM sandbox_env_secrets WHERE subject LIKE 'code-project:%'`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await renamePrefix(db, 'oauth_access_tokens', 'sandbox_scope', 'space:', 'project:');
  await renameKeys(
    db,
    PREFIXES.map(([from, to]) => [to, from] as const)
  );
  await renameKind(db, 'space', 'project');
}
