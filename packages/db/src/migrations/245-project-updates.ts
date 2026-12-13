import { type Kysely, sql } from 'kysely';

/**
 * A project's updates: a short note on how the project stands, drafted
 * from the plan and the week's work and posted by a person. A project
 * has one draft at a time; a posted update is not changed again. `body`
 * is sealed under the project's key by the application.
 */

const DAY = sql`'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('project_updates')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('draft')
        .check(sql`status IN ('draft', 'posted')`)
    )
    .addColumn('body', 'text', (col) => col.notNull())
    // Days, as the plan keeps them: YYYY-MM-DD.
    .addColumn('period_start', 'text', (col) => col.notNull().check(sql`period_start ~ ${DAY}`))
    .addColumn('period_end', 'text', (col) => col.notNull().check(sql`period_end ~ ${DAY}`))
    .addColumn('drafted_by', 'text', (col) => col.notNull())
    // The bot that drafted it for that person, when one did.
    .addColumn('drafted_by_agent_id', 'uuid')
    .addColumn('posted_by', 'text')
    .addColumn('posted_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_updates_project_idx')
    .on('project_updates')
    .columns(['project_id', 'created_at'])
    .execute();
  await db.schema
    .createIndex('project_updates_one_draft')
    .on('project_updates')
    .column('project_id')
    .unique()
    .where(sql.ref('status'), '=', 'draft')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_updates').execute();
}
