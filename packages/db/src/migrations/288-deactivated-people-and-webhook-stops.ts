import { Kysely, sql } from 'kysely';

/**
 * A person can be deactivated, and the webhooks Renkei keeps for someone
 * who has stopped coming can be stopped.
 *
 * `identities.deactivated_at` is when an administrator deactivated the
 * person, and `deactivated_by` who did: they cannot sign in, hold no
 * permissions, are offered in no list of people to share with, and
 * nothing runs for them. Nothing of theirs is removed, so reactivating
 * (both columns null again) puts them back as they were.
 *
 * `identities.last_seen_at` is when the person last signed in or used a
 * session. Until now that was read off the sessions table alone, and a
 * session row goes when it expires: someone gone for months looked like
 * someone never seen, and the upkeep sweeps kept trying their grants.
 * It starts as each person's newest session use, or the last time their
 * identity was written.
 *
 * `identities.webhooks_stopped_at` is when the person's webhooks (Graph
 * subscriptions, the WebEx all-spaces webhook) were stopped, by an
 * administrator or because they had not been seen for thirty days. The
 * sweeps leave such a person alone and their deliveries are dropped; the
 * next sign-in clears it and the sweeps pick them up again.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE identities
      ADD COLUMN deactivated_at timestamptz,
      ADD COLUMN deactivated_by text,
      ADD COLUMN last_seen_at timestamptz,
      ADD COLUMN webhooks_stopped_at timestamptz
  `.execute(db);
  await sql`
    UPDATE identities SET last_seen_at = GREATEST(
      updated_at,
      (SELECT max(last_used_at) FROM sessions WHERE sessions.subject = identities.subject)
    )
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE identities
      DROP COLUMN deactivated_at,
      DROP COLUMN deactivated_by,
      DROP COLUMN last_seen_at,
      DROP COLUMN webhooks_stopped_at
  `.execute(db);
}
