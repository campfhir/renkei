import { Kysely, sql } from 'kysely';

/**
 * A local code project's machine: the person's own computer, connected
 * through the Renkei CLI, and the calls a chat turn hands it.
 *
 * A local code project's turn runs on the server like any other (the
 * same runner, tools and permissions). What it cannot do from here is
 * touch the files: those are on the machine. So its file and command
 * tools put a row in `code_machine_calls` and wait; the CLI, holding an
 * event stream open to the web app, is sent the call, runs it there and
 * posts the answer back onto the row.
 *
 * `code_machines` — one row per person and project while their CLI is
 * connected: what it calls the machine, the directory it was started in,
 * and `connection`, which names the stream that holds it. Connecting
 * again replaces the stream; the row goes when its stream closes, and
 * one not seen for a while reads as gone. Nothing of the machine's files
 * is kept: they are read from it while it is there.
 *
 * `code_machine_calls` — one tool call in flight: its input and its
 * answer as ciphertext under the chat's key, when it was handed to the
 * stream, and whether the turn gave up on it (Stop). The transcript
 * keeps the call and its result as it does any tool's; the row is
 * dropped once the turn has read the answer.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('code_machines')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('chat_projects.id').onDelete('cascade')
    )
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('label', 'text', (col) => col.notNull())
    .addColumn('root', 'text', (col) => col.notNull())
    .addColumn('connection', 'uuid', (col) => col.notNull())
    .addColumn('connected_at', 'timestamptz', (col) => col.notNull())
    .addColumn('seen_at', 'timestamptz', (col) => col.notNull())
    .addUniqueConstraint('code_machines_project_subject_key', ['project_id', 'subject'])
    .execute();

  await db.schema
    .createTable('code_machine_calls')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('machine_id', 'uuid', (col) =>
      col.notNull().references('code_machines.id').onDelete('cascade')
    )
    .addColumn('chat_id', 'uuid', (col) => col.notNull().references('chats.id').onDelete('cascade'))
    .addColumn('tool', 'text', (col) => col.notNull())
    .addColumn('input', 'text', (col) => col.notNull())
    .addColumn('result', 'text')
    .addColumn('is_error', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('delivered_at', 'timestamptz')
    .addColumn('answered_at', 'timestamptz')
    .addColumn('canceled_at', 'timestamptz')
    .execute();

  await db.schema
    .createIndex('code_machine_calls_machine_idx')
    .on('code_machine_calls')
    .columns(['machine_id', 'created_at'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('code_machine_calls').execute();
  await db.schema.dropTable('code_machines').execute();
}
