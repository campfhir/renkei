import { type Kysely, sql } from 'kysely';

/**
 * Projects open up and decide in the open.
 *
 * A fifth role, `follower`: someone who reads along and may ask, with no
 * vote. `visibility` says whether anyone in the organization can find
 * the project and follow it (`public`) or only its people (`private`).
 *
 * A request becomes an ask: a `question` or a `request`, with a `title`
 * beside its body (sealed, as the body is), and it can be `withdrawn` by
 * whoever asked. An answer worth keeping is a `project_faqs` row.
 *
 * `project_decisions` is the decision log: what was put to a decision
 * (from an ask, or recorded by hand), how it was decided — accepted,
 * rejected, deferred or withdrawn — and why. The project's
 * `decision_rule` (majority, plurality or unanimous) and whether its
 * stakeholders vote are copied onto each decision as it is opened, so a
 * later change of rule leaves old decisions as they were made.
 * `project_decision_votes` holds each person's vote. `title`, `detail`,
 * `reason`, `override_note`, and a FAQ's `question` and `answer` are
 * sealed under the project's key by the application.
 *
 * And a deliverable may say when it starts, for the timeline.
 */

const RULES = sql`('majority', 'plurality', 'unanimous')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE project_members DROP CONSTRAINT project_members_role_check`.execute(db);
  await sql`
    ALTER TABLE project_members ADD CONSTRAINT project_members_role_check
      CHECK (role IN ('manager', 'product_owner', 'contributor', 'stakeholder', 'follower'))
  `.execute(db);

  await db.schema
    .alterTable('projects')
    .addColumn('visibility', 'text', (col) =>
      col
        .notNull()
        .defaultTo('private')
        .check(sql`visibility IN ('private', 'public')`)
    )
    .addColumn('decision_rule', 'text', (col) =>
      col
        .notNull()
        .defaultTo('majority')
        .check(sql`decision_rule IN ${RULES}`)
    )
    .addColumn('stakeholders_vote', 'boolean', (col) => col.notNull().defaultTo(true))
    .execute();

  await db.schema.alterTable('project_deliverables').addColumn('start_date', 'date').execute();

  await db.schema
    .alterTable('project_requests')
    .addColumn('kind', 'text', (col) =>
      col
        .notNull()
        .defaultTo('request')
        .check(sql`kind IN ('question', 'request')`)
    )
    .addColumn('title', 'text')
    .execute();
  await sql`ALTER TABLE project_requests DROP CONSTRAINT project_requests_status_check`.execute(db);
  await sql`
    ALTER TABLE project_requests ADD CONSTRAINT project_requests_status_check
      CHECK (status IN ('open', 'accepted', 'answered', 'declined', 'withdrawn'))
  `.execute(db);

  await db.schema
    .createTable('project_faqs')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('question', 'text', (col) => col.notNull())
    .addColumn('answer', 'text', (col) => col.notNull())
    .addColumn('answered_by', 'text', (col) => col.notNull())
    // The ask it answers, while that exists.
    .addColumn('request_id', 'uuid', (col) =>
      col.references('project_requests.id').onDelete('set null')
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_faqs_project_idx')
    .on('project_faqs')
    .columns(['project_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('project_decisions')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('title', 'text', (col) => col.notNull())
    .addColumn('detail', 'text')
    .addColumn('request_id', 'uuid', (col) =>
      col.references('project_requests.id').onDelete('set null')
    )
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('open')
        .check(sql`status IN ('open', 'accepted', 'rejected', 'deferred', 'withdrawn')`)
    )
    .addColumn('rule', 'text', (col) => col.notNull().check(sql`rule IN ${RULES}`))
    .addColumn('stakeholders_vote', 'boolean', (col) => col.notNull())
    .addColumn('reason', 'text')
    // Why it was accepted although its rule was not met.
    .addColumn('override_note', 'text')
    .addColumn('deferred_until', 'text')
    .addColumn('decided_by', 'text')
    .addColumn('decided_at', 'timestamptz')
    .addColumn('raised_by', 'text', (col) => col.notNull())
    .addColumn('deliverable_id', 'uuid', (col) =>
      col.references('project_deliverables.id').onDelete('set null')
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_decisions_project_idx')
    .on('project_decisions')
    .columns(['project_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('project_decision_votes')
    .addColumn('decision_id', 'uuid', (col) =>
      col.notNull().references('project_decisions.id').onDelete('cascade')
    )
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('vote', 'text', (col) =>
      col.notNull().check(sql`vote IN ('for', 'against', 'abstain')`)
    )
    .addColumn('voted_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('project_decision_votes_pkey', ['decision_id', 'subject'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_decision_votes').execute();
  await db.schema.dropTable('project_decisions').execute();
  await db.schema.dropTable('project_faqs').execute();
  await sql`UPDATE project_requests SET status = 'declined' WHERE status = 'withdrawn'`.execute(db);
  await sql`ALTER TABLE project_requests DROP CONSTRAINT project_requests_status_check`.execute(db);
  await sql`
    ALTER TABLE project_requests ADD CONSTRAINT project_requests_status_check
      CHECK (status IN ('open', 'accepted', 'answered', 'declined'))
  `.execute(db);
  await db.schema.alterTable('project_requests').dropColumn('title').dropColumn('kind').execute();
  await db.schema.alterTable('project_deliverables').dropColumn('start_date').execute();
  await db.schema
    .alterTable('projects')
    .dropColumn('stakeholders_vote')
    .dropColumn('decision_rule')
    .dropColumn('visibility')
    .execute();
  await sql`UPDATE project_members SET role = 'stakeholder' WHERE role = 'follower'`.execute(db);
  await sql`ALTER TABLE project_members DROP CONSTRAINT project_members_role_check`.execute(db);
  await sql`
    ALTER TABLE project_members ADD CONSTRAINT project_members_role_check
      CHECK (role IN ('manager', 'product_owner', 'contributor', 'stakeholder'))
  `.execute(db);
}
