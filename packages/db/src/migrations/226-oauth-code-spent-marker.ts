import { Kysely } from 'kysely';

/**
 * A redeemed authorization code stays, marked, instead of being deleted.
 *
 * `used_at` is when a token request spent it; `replayed_at` is when it was
 * presented again afterwards. A code used more than once means more than
 * one party holds it, and the tokens issued from it are revoked (RFC 6749
 * §4.1.2). With the row deleted, a second presentation that arrived after
 * the first had finished read as "not found" and revoked nothing; and when
 * the two raced, the loser could revoke before the winner had written its
 * tokens. The marker answers both: a late replay finds the code spent, and
 * the winner looks for `replayed_at` once its tokens are written.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('oauth_authorization_codes')
    .addColumn('used_at', 'timestamptz')
    .addColumn('replayed_at', 'timestamptz')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('oauth_authorization_codes')
    .dropColumn('replayed_at')
    .dropColumn('used_at')
    .execute();
}
