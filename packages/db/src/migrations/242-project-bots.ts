import { type Kysely, sql } from 'kysely';

/**
 * Bots on a project. A person on a project brings in a bot of their
 * own (`project_bots`); it has no role, and it leaves when they do.
 *
 * A bot can be put on a deliverable to help with it
 * (`project_deliverables.helper_agent_id`). The deliverable stays its
 * owner's: a person is answerable for it and a person signs it off.
 *
 * `project_bot_asks` keeps what a bot was asked for on a deliverable:
 * one agent run each, started the way a chat hands a bot a task. `task`
 * is what was asked, sealed under the project's key by the application;
 * the answer is the run's own.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('project_bots')
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('agent_id', 'uuid', (col) =>
      col.notNull().references('agents.id').onDelete('cascade')
    )
    .addColumn('brought_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('project_bots_pkey', ['project_id', 'agent_id'])
    .execute();

  await db.schema
    .alterTable('project_deliverables')
    .addColumn('helper_agent_id', 'uuid', (col) => col.references('agents.id').onDelete('set null'))
    .execute();

  await db.schema
    .createTable('project_bot_asks')
    .addColumn('run_id', 'uuid', (col) => col.primaryKey())
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('deliverable_id', 'uuid', (col) =>
      col.notNull().references('project_deliverables.id').onDelete('cascade')
    )
    .addColumn('agent_id', 'uuid', (col) => col.notNull())
    .addColumn('asked_by', 'text', (col) => col.notNull())
    .addColumn('task', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_bot_asks_deliverable_idx')
    .on('project_bot_asks')
    .columns(['deliverable_id', 'created_at'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_bot_asks').execute();
  await db.schema.alterTable('project_deliverables').dropColumn('helper_agent_id').execute();
  await db.schema.dropTable('project_bots').execute();
}
