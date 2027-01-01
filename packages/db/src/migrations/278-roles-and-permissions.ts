import { Kysely, sql } from 'kysely';

/**
 * What a person may do becomes the person's own, whichever way they sign
 * in, and is said in roles that hold permissions.
 *
 * Until now the two role names were read off the organization's identity
 * provider at each sign-in and lived only on the session. A `roles` row
 * is a name and the permissions it carries (the catalogue is the web
 * app's, lib/permissions.ts); `person_roles` gives a person any number of
 * them. A row with `from_idp` is one the identity provider's claim gave
 * at the person's last sign-in through it: the old mapping, kept while
 * roles are given in Renkei, and removed with it. A session carries the
 * permissions its person's roles add up to (`sessions.permissions`).
 *
 * Two roles are built in. Administrator holds `*`, every permission there
 * is or will be, and cannot be changed. User starts with the use of every
 * part of the app, which is what everyone had. Sessions open now keep
 * what they could do: an operator's gets `*`, anyone else's what User has.
 *
 * `identities.external` marks a person from outside the organization. It
 * is a fact about them and grants or refuses nothing.
 */
const ADMINISTRATOR = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000a2';
const USE = [
  'chat.use',
  'bots.use',
  'library.use',
  'projects.use',
  'spaces.use',
  'code.use',
  'connectors.use',
  'directory.use',
  'activity.use',
];

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('roles')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('name', 'text', (col) => col.notNull().unique())
    .addColumn('permissions', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .addColumn('builtin', 'text', (col) => col.unique())
    .addColumn('updated_by', 'text')
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
  await sql`
    INSERT INTO roles (id, name, permissions, builtin) VALUES
      (${ADMINISTRATOR}, 'Administrator', '{*}', 'administrator'),
      (${USER}, 'User', ${sql.val(USE)}::text[], 'user')
  `.execute(db);

  await db.schema
    .createTable('person_roles')
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('role_id', 'uuid', (col) => col.notNull().references('roles.id').onDelete('cascade'))
    .addColumn('from_idp', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('given_by', 'text')
    .addColumn('given_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addPrimaryKeyConstraint('person_roles_pkey', ['subject', 'role_id', 'from_idp'])
    .execute();
  await db.schema
    .createIndex('person_roles_role_idx')
    .on('person_roles')
    .column('role_id')
    .execute();

  await db.schema
    .alterTable('sessions')
    .addColumn('permissions', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .execute();
  await sql`
    UPDATE sessions SET permissions = CASE
      WHEN 'renkei-operator' = ANY(roles) THEN '{*}'::text[]
      WHEN 'renkei-user' = ANY(roles) THEN ${sql.val(USE)}::text[]
      ELSE '{}'::text[]
    END
  `.execute(db);

  await db.schema
    .alterTable('identities')
    .addColumn('external', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('identities').dropColumn('external').execute();
  await db.schema.alterTable('sessions').dropColumn('permissions').execute();
  await db.schema.dropTable('person_roles').execute();
  await db.schema.dropTable('roles').execute();
}
