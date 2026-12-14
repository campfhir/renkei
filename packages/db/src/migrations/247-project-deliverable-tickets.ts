import { type Kysely, sql } from 'kysely';

/**
 * The Jira and Service Management tickets a project's deliverable is
 * tied to. Only the ticket's key is kept (`ENG-789`): its title and
 * where it stands are Jira's, read when the deliverable is shown.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('project_deliverable_tickets')
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('deliverable_id', 'uuid', (col) =>
      col.notNull().references('project_deliverables.id').onDelete('cascade')
    )
    .addColumn('ticket_key', 'text', (col) =>
      col.notNull().check(sql`ticket_key ~ '^[A-Z][A-Z0-9_]*-[0-9]+$'`)
    )
    .addColumn('added_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('project_deliverable_tickets_pkey', ['deliverable_id', 'ticket_key'])
    .execute();
  await db.schema
    .createIndex('project_deliverable_tickets_project_idx')
    .on('project_deliverable_tickets')
    .column('project_id')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_deliverable_tickets').execute();
}
