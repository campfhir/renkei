import { type Kysely, sql } from 'kysely';

/**
 * Projects: a piece of work with a plan, which people (and, later, the
 * bots they bring in) work through together. Not a space, which is
 * shared instructions, files and memory for chats: a project has
 * milestones, deliverables under them, and people in one of four roles.
 *
 * `projects` is the project itself: what it is for (`goal`, in the words
 * of whoever started it) and when it needs to be done. How it is going
 * is not stored: it is read off the plan each time it is shown.
 *
 * `project_members` says who is on it and as what: `manager` runs the
 * plan and the people, `product_owner` decides what is in and out,
 * `contributor` does the work, `stakeholder` follows along. `note` is a
 * few words on what the person is there for ("Design and content",
 * "Sponsor"). A project always has a manager; the application keeps
 * that, since a constraint cannot.
 *
 * `project_milestones` are the plan's steps in order (`position`), each
 * with a date and the moment it was marked done. `project_deliverables`
 * are the pieces of work under a milestone: whose it is (nobody's until
 * it is given to someone), when it is due and how far along it is.
 *
 * Dates are calendar days, kept as `YYYY-MM-DD` text so a day is the
 * same day whatever zone reads it. Names, goals and dates are plain, as
 * a space's name is; what a project will hold that is sealed (its
 * charter, its files and chats) comes with a key of its own later.
 */

const DAY = sql`'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('projects')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('owner_subject', 'text', (col) => col.notNull())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('goal', 'text')
    .addColumn('target_date', 'text', (col) => col.check(sql`target_date ~ ${DAY}`))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();

  await db.schema
    .createTable('project_members')
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('role', 'text', (col) =>
      col.notNull().check(sql`role IN ('manager', 'product_owner', 'contributor', 'stakeholder')`)
    )
    .addColumn('note', 'text')
    .addColumn('added_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('project_members_pkey', ['project_id', 'subject'])
    .execute();
  await db.schema
    .createIndex('project_members_subject_idx')
    .on('project_members')
    .column('subject')
    .execute();

  await db.schema
    .createTable('project_milestones')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('due_date', 'text', (col) => col.check(sql`due_date ~ ${DAY}`))
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('done_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_milestones_project_idx')
    .on('project_milestones')
    .columns(['project_id', 'position'])
    .execute();

  await db.schema
    .createTable('project_deliverables')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('milestone_id', 'uuid', (col) =>
      col.notNull().references('project_milestones.id').onDelete('cascade')
    )
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('owner_subject', 'text')
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('not_started')
        .check(sql`status IN ('not_started', 'in_progress', 'in_review', 'done')`)
    )
    .addColumn('due_date', 'text', (col) => col.check(sql`due_date ~ ${DAY}`))
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_deliverables_project_idx')
    .on('project_deliverables')
    .columns(['project_id', 'milestone_id', 'position'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_deliverables').execute();
  await db.schema.dropTable('project_milestones').execute();
  await db.schema.dropTable('project_members').execute();
  await db.schema.dropTable('projects').execute();
}
