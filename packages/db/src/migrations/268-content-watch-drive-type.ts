import { type Kysely, sql } from 'kysely';

/**
 * `content_watches.drive_type`: what kind of drive a watched drive is, in
 * Microsoft Graph's own words (`personal` and `business` for a OneDrive,
 * `documentLibrary` for a SharePoint library).
 *
 * A person's OneDrive is watched as a drive, the same row a SharePoint
 * library gets, and to Graph the two are the same thing; only this says
 * which one a row is, so the list can call it OneDrive. Null on a row from
 * before, and on a Jira project or a Confluence space: a drive with none
 * reads as a library, which every drive watched so far is.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE content_watches ADD COLUMN drive_type text`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE content_watches DROP COLUMN drive_type`.execute(db);
}
