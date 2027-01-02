import { Kysely, sql } from 'kysely';

/**
 * An invite says which roles its person will hold, and someone who runs
 * a project or a space can ask an administrator for more for a person.
 *
 * `project_invites.role_ids` is the organization's roles the person who
 * takes the invite up is given: an administrator makes the invite and
 * says so then. Empty gives none, and the person starts with whatever
 * the organization gives a first sign-in the way they came in. The
 * invites open now keep what they would have given: the role migration
 * 279 seeded for invited people, where it still exists.
 *
 * `access_requests` is one ask: inside this project or space, this
 * person should be able to do these things, which the roles they hold do
 * not allow. Whoever runs the project or space makes it; whoever looks
 * after people and roles answers it, by giving a role or the permissions
 * themselves, or by declining. An ask is open until `decided_at`.
 */
const GUEST = '00000000-0000-4000-8000-0000000000a3';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE project_invites ADD COLUMN role_ids uuid[] NOT NULL DEFAULT '{}'
  `.execute(db);
  await sql`
    UPDATE project_invites SET role_ids = ARRAY[${GUEST}]::uuid[]
    WHERE accepted_at IS NULL AND revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM roles WHERE id = ${GUEST})
  `.execute(db);

  await sql`
    CREATE TABLE access_requests (
      id uuid PRIMARY KEY,
      subject text NOT NULL,
      requested_by text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('project', 'space')),
      resource_id uuid NOT NULL,
      resource_name text NOT NULL,
      permissions text[] NOT NULL,
      note text,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      decided_by text,
      decided_at timestamptz,
      decision text CHECK (decision IN ('granted', 'declined'))
    )
  `.execute(db);
  await sql`
    CREATE INDEX access_requests_open_idx ON access_requests (created_at) WHERE decided_at IS NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE access_requests`.execute(db);
  await sql`ALTER TABLE project_invites DROP COLUMN role_ids`.execute(db);
}
