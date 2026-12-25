import { type Kysely, sql } from 'kysely';

/**
 * `tool_script_runs` — a tool script (`execute_tools`) as it can be picked
 * up again. A script is a program a model wrote that calls a chat's or a
 * bot's tools; it may run for hours, in a process that can go away. What
 * is kept here is what starting it again needs: the program and what it
 * was asked (`spec`, sealed by the application as the chat's messages or
 * the run's turns are), when its time is up whoever runs it
 * (`deadline_at`), the steps it has named and how each stands, for whoever
 * is watching (`progress`, sealed too), how often it was picked up (`resumes`), and whether it
 * has changed something since its last checkpoint (`unsafe`), in which
 * case it is not started again unasked. One row per call, of a chat or of
 * a bot's run, and gone with it.
 *
 * `tool_script_checkpoints` — what the program's own steps handed back
 * (`run.step(name, fn)`), by step, sealed the same way: the steps a later
 * start of the same program does not run again.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('tool_script_runs')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('chat_id', 'uuid', (col) => col.references('chats.id').onDelete('cascade'))
    .addColumn('agent_run_id', 'uuid', (col) => col.references('agent_runs.id').onDelete('cascade'))
    .addColumn('call_id', 'varchar(128)', (col) => col.notNull())
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('running')
        .check(sql`status IN ('running', 'completed', 'failed', 'interrupted')`)
    )
    .addColumn('spec', 'text', (col) => col.notNull())
    .addColumn('progress', 'text')
    .addColumn('unsafe', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('resumes', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('deadline_at', 'timestamptz', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addCheckConstraint(
      'tool_script_runs_one_owner',
      sql`(chat_id IS NULL) <> (agent_run_id IS NULL)`
    )
    .execute();
  await sql`
    CREATE UNIQUE INDEX tool_script_runs_chat_call
      ON tool_script_runs (chat_id, call_id) WHERE chat_id IS NOT NULL
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX tool_script_runs_agent_run_call
      ON tool_script_runs (agent_run_id, call_id) WHERE agent_run_id IS NOT NULL
  `.execute(db);

  await db.schema
    .createTable('tool_script_checkpoints')
    .addColumn('run_id', 'uuid', (col) =>
      col.notNull().references('tool_script_runs.id').onDelete('cascade')
    )
    .addColumn('key', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('value', 'text', (col) => col.notNull())
    .addColumn('bytes', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addPrimaryKeyConstraint('tool_script_checkpoints_pkey', ['run_id', 'key'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('tool_script_checkpoints').execute();
  await db.schema.dropTable('tool_script_runs').execute();
}
