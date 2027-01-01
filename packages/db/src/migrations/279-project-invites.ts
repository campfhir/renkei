import { Kysely, sql } from 'kysely';

/**
 * A person from outside the organization is asked onto a project by a
 * link (`project_invites`). Whoever opens the link and signs in joins
 * the project in the role the invite names, once: accepting, revoking
 * and the passing of `expires_at` each end it.
 *
 * Only a hash of the link's token is kept, so reading this table opens no
 * invite. `email` is who the invite was meant for, to show the people
 * managing it and to hand to whatever delivers it; it is never compared
 * with the account that accepts.
 *
 * Someone who first arrives through an invite holds the built-in Guest
 * role, which starts with the use of Projects alone and is edited on
 * Organization › Roles like User.
 */
const GUEST = '00000000-0000-4000-8000-0000000000a3';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('project_invites')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('email', 'text', (col) => col.notNull())
    .addColumn('role', 'text', (col) =>
      col.notNull().check(sql`role IN ('contributor', 'stakeholder', 'follower')`)
    )
    .addColumn('token_hash', 'text', (col) => col.notNull().unique())
    .addColumn('invited_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
    .addColumn('accepted_by', 'text')
    .addColumn('accepted_at', 'timestamptz')
    .addColumn('revoked_by', 'text')
    .addColumn('revoked_at', 'timestamptz')
    .execute();
  await db.schema
    .createIndex('project_invites_project_idx')
    .on('project_invites')
    .column('project_id')
    .execute();

  // A deployment may already have a role of this name: its own stays, and the built-in one takes another.
  await sql`
    INSERT INTO roles (id, name, permissions, builtin)
    SELECT ${GUEST},
           CASE WHEN EXISTS (SELECT 1 FROM roles WHERE name = 'Guest') THEN 'Guest (invited)' ELSE 'Guest' END,
           '{projects.use}', 'guest'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM roles WHERE builtin = 'guest'`.execute(db);
  await db.schema.dropTable('project_invites').execute();
}
