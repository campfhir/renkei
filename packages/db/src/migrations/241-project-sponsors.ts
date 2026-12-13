import { type Kysely, sql } from 'kysely';

/**
 * A project can have several sponsors, and says how many of them a
 * charter needs.
 *
 * Being a sponsor becomes a mark on the person's membership
 * (`project_members.sponsor`) in place of the one `projects.
 * sponsor_subject`; whoever was the sponsor keeps the mark.
 *
 * `projects.charter_approval` is the project's rule: `any` (one sponsor
 * saying yes is enough, the default), `majority` (more than half of
 * them) or `all`. `project_charter_approvals` records each sponsor's yes
 * to a version while it waits. A version sent back loses them.
 *
 * `project_charters.override` marks a version the project manager
 * approved on the sponsors' behalf, for sponsors who do not use the app.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('project_members')
    .addColumn('sponsor', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
  await sql`
    UPDATE project_members m SET sponsor = true
      FROM projects p
     WHERE p.id = m.project_id AND p.sponsor_subject = m.subject
  `.execute(db);
  await db.schema
    .alterTable('projects')
    .dropColumn('sponsor_subject')
    .addColumn('charter_approval', 'text', (col) =>
      col
        .notNull()
        .defaultTo('any')
        .check(sql`charter_approval IN ('any', 'majority', 'all')`)
    )
    .execute();

  await db.schema
    .alterTable('project_charters')
    .addColumn('override', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
  await db.schema
    .createTable('project_charter_approvals')
    .addColumn('charter_id', 'uuid', (col) =>
      col.notNull().references('project_charters.id').onDelete('cascade')
    )
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('project_charter_approvals_pkey', ['charter_id', 'subject'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_charter_approvals').execute();
  await db.schema.alterTable('project_charters').dropColumn('override').execute();
  await db.schema
    .alterTable('projects')
    .dropColumn('charter_approval')
    .addColumn('sponsor_subject', 'text')
    .execute();
  // One sponsor fits the old column: the one who joined first.
  await sql`
    UPDATE projects p SET sponsor_subject = (
      SELECT m.subject FROM project_members m
       WHERE m.project_id = p.id AND m.sponsor
       ORDER BY m.created_at, m.subject LIMIT 1
    )
  `.execute(db);
  await db.schema.alterTable('project_members').dropColumn('sponsor').execute();
}
