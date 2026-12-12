import { Kysely, sql } from 'kysely';

/**
 * A photo for a bot, and one for a person.
 *
 * A bot's face was its initials on a colour worked out from its id, and a
 * person's was their initials on blue: nothing stored for either. Both
 * can now carry a picture someone chose. It is small (the browser crops
 * it square and shrinks it before it is sent) and is kept here beside the
 * row it belongs to, as base64, the way a connector's uploaded icon is
 * (205): a page of faces is a handful of small reads, and nothing that
 * needs the blob store's sealing.
 *
 *   - `agent_photos`: one per bot, gone with the bot.
 *   - `person_photos`: one per person, by subject. No foreign key: a
 *     person can choose a photo whether or not sign-in has written their
 *     identity row yet.
 *
 * `updated_at` is what a page puts in the picture's address, so a new
 * photo is fetched and an unchanged one is not.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE agent_photos (
      agent_id uuid PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,
      content_type varchar(32) NOT NULL,
      data text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);
  await sql`
    CREATE TABLE person_photos (
      subject text PRIMARY KEY,
      content_type varchar(32) NOT NULL,
      data text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE person_photos`.execute(db);
  await sql`DROP TABLE agent_photos`.execute(db);
}
