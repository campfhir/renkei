import { Kysely, sql } from 'kysely';

/**
 * Permissions get finer, and a person can hold some of their own.
 *
 * Each part of the app was one permission (`projects.use`). It is now a
 * group of them: taking part stays under the old name, and what more
 * someone may do there (start a project, make one public) is a
 * permission of its own. Managing the organization splits into its
 * parts. Two new groups say the most a person may be given inside a
 * project or a space: whoever runs one grants within that, never past it.
 *
 * Nobody loses anything here: a role that held a part holds the whole of
 * its group, and a session open now is brought along the same way.
 * Administrator's `*` already means every permission there is.
 *
 * `person_permissions` is a permission given to one person, beside the
 * roles they hold: what they may do is the two added together.
 */
const GROUPS: Record<string, string[]> = {
  'chat.use': ['chat.share', 'chat.voice', 'chat.briefing'],
  'bots.use': ['bots.make', 'bots.batch', 'bots.share'],
  'library.use': ['library.upload', 'library.watches', 'library.fileshares'],
  'projects.use': [
    'projects.start',
    'projects.public',
    'project.read',
    'project.ask',
    'project.vote',
    'project.deliverables',
    'project.risks',
    'project.files',
    'project.plan',
    'project.updates',
    'project.decide',
    'project.sign_off',
    'project.bots',
    'project.people',
  ],
  'spaces.use': [
    'spaces.start',
    'space.read',
    'space.chat',
    'space.files',
    'space.instructions',
    'space.bots',
    'space.people',
  ],
  'code.use': ['code.start', 'code.deployments', 'code.sandbox'],
  'directory.use': ['directory.teams'],
  'organization.manage': [
    'organization.people',
    'organization.invite',
    'organization.sign_in',
    'organization.connectors',
    'organization.settings',
    'organization.audit',
    'organization.usage',
  ],
};
/** Replaced by its parts, where the others are kept beside theirs. */
const REPLACED = ['organization.manage'];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of ['roles', 'sessions'] as const) {
    for (const [held, more] of Object.entries(GROUPS)) {
      await sql`
        UPDATE ${sql.table(table)}
        SET permissions = ARRAY(
          SELECT DISTINCT unnest(permissions || ${sql.val(more)}::text[]) ORDER BY 1
        )
        WHERE ${held} = ANY(permissions)
      `.execute(db);
    }
    for (const gone of REPLACED) {
      await sql`
        UPDATE ${sql.table(table)} SET permissions = array_remove(permissions, ${gone})
        WHERE ${gone} = ANY(permissions)
      `.execute(db);
    }
  }

  await sql`
    CREATE TABLE person_permissions (
      subject text NOT NULL,
      permission text NOT NULL,
      given_by text,
      given_at timestamptz NOT NULL DEFAULT NOW(),
      PRIMARY KEY (subject, permission)
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE person_permissions`.execute(db);
  const fine = Object.values(GROUPS).flat();
  for (const table of ['roles', 'sessions'] as const) {
    await sql`
      UPDATE ${sql.table(table)}
      SET permissions = array_append(permissions, 'organization.manage')
      WHERE 'organization.people' = ANY(permissions) AND NOT ('*' = ANY(permissions))
    `.execute(db);
    await sql`
      UPDATE ${sql.table(table)}
      SET permissions = ARRAY(
        SELECT held FROM unnest(permissions) AS held
        WHERE NOT (held = ANY(${sql.val(fine)}::text[])) ORDER BY 1
      )
    `.execute(db);
  }
}
