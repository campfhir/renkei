import { type Kysely, sql } from 'kysely';

/**
 * A project's risks: what could go wrong, how bad it would be and how
 * likely it is (1 to 3 each; the application reads low, medium or high
 * off the two), what is being done about it, who is watching it, and how
 * it ended once it is resolved. A risk touches any number of the
 * project's milestones and deliverables, or none: then it is about the
 * whole project. `title`, `plan` and `resolution` are sealed under the
 * project's key by the application.
 *
 * And a project ends: `closed_as` says it was completed or cancelled,
 * with when, by whom and a closing note (sealed too); `archived_at` puts
 * a closed project away.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('project_risks')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('title', 'text', (col) => col.notNull())
    .addColumn('severity', 'smallint', (col) => col.notNull().check(sql`severity BETWEEN 1 AND 3`))
    .addColumn('likelihood', 'smallint', (col) =>
      col.notNull().check(sql`likelihood BETWEEN 1 AND 3`)
    )
    .addColumn('plan', 'text')
    // Who is watching it; null while nobody is.
    .addColumn('owner_subject', 'text')
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('open')
        .check(sql`status IN ('open', 'resolved')`)
    )
    .addColumn('resolution', 'text')
    .addColumn('resolved_by', 'text')
    .addColumn('resolved_at', 'timestamptz')
    .addColumn('raised_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_risks_project_idx')
    .on('project_risks')
    .columns(['project_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('project_risk_milestones')
    .addColumn('risk_id', 'uuid', (col) =>
      col.notNull().references('project_risks.id').onDelete('cascade')
    )
    .addColumn('milestone_id', 'uuid', (col) =>
      col.notNull().references('project_milestones.id').onDelete('cascade')
    )
    .addPrimaryKeyConstraint('project_risk_milestones_pkey', ['risk_id', 'milestone_id'])
    .execute();
  await db.schema
    .createTable('project_risk_deliverables')
    .addColumn('risk_id', 'uuid', (col) =>
      col.notNull().references('project_risks.id').onDelete('cascade')
    )
    .addColumn('deliverable_id', 'uuid', (col) =>
      col.notNull().references('project_deliverables.id').onDelete('cascade')
    )
    .addPrimaryKeyConstraint('project_risk_deliverables_pkey', ['risk_id', 'deliverable_id'])
    .execute();

  await db.schema
    .alterTable('projects')
    .addColumn('closed_as', 'text', (col) =>
      col.check(sql`closed_as IN ('completed', 'cancelled')`)
    )
    .addColumn('closed_at', 'timestamptz')
    .addColumn('closed_by', 'text')
    .addColumn('closing_note', 'text')
    .addColumn('archived_at', 'timestamptz')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('projects')
    .dropColumn('archived_at')
    .dropColumn('closing_note')
    .dropColumn('closed_by')
    .dropColumn('closed_at')
    .dropColumn('closed_as')
    .execute();
  await db.schema.dropTable('project_risk_deliverables').execute();
  await db.schema.dropTable('project_risk_milestones').execute();
  await db.schema.dropTable('project_risks').execute();
}
