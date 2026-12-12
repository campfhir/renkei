import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { ciHealthFromRow } from './record';
import type { CiHealthStore } from './types';

export function postgresCiHealth(db: () => Kysely<DB>): CiHealthStore {
  return {
    async listForSpace(spaceId) {
      const rows = await db()
        .selectFrom('ci_health_checkins')
        .selectAll()
        .where('space_id', '=', spaceId)
        .orderBy('environment')
        .execute();
      return rows.map(ciHealthFromRow);
    },
    async issueToken(spaceId, environment, token) {
      await db()
        .insertInto('ci_health_checkins')
        .values({
          space_id: spaceId,
          environment,
          token_hash: token.hash,
          token_hint: token.hint,
          issued_by: token.issuedBy,
          issued_at: token.at,
        })
        .onConflict((oc) =>
          oc.columns(['space_id', 'environment']).doUpdateSet({
            token_hash: token.hash,
            token_hint: token.hint,
            issued_by: token.issuedBy,
            issued_at: token.at,
          })
        )
        .execute();
    },
    async revoke(spaceId, environment) {
      const result = await db()
        .deleteFrom('ci_health_checkins')
        .where('space_id', '=', spaceId)
        .where('environment', '=', environment)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0) > 0;
    },
    async checkIn(tokenHash, checkin) {
      const row = await db()
        .updateTable('ci_health_checkins')
        .set({
          status: checkin.status,
          message: checkin.message,
          version: checkin.version,
          sent_at: checkin.sentAt,
          received_at: checkin.receivedAt,
          interval_seconds: checkin.intervalSeconds,
          checkins: sql`checkins + 1`,
        })
        .where('token_hash', '=', tokenHash)
        .returningAll()
        .executeTakeFirst();
      return row ? ciHealthFromRow(row) : null;
    },
    async listCheckedIn() {
      const rows = await db()
        .selectFrom('ci_health_checkins')
        .selectAll()
        .where('status', 'is not', null)
        .orderBy('space_id')
        .orderBy('environment')
        .execute();
      return rows.map(ciHealthFromRow);
    },
    async announce(spaceId, environment, from, to) {
      const result = await db()
        .updateTable('ci_health_checkins')
        .set({ announced_state: to })
        .where('space_id', '=', spaceId)
        .where('environment', '=', environment)
        .where((eb) =>
          from === null ? eb('announced_state', 'is', null) : eb('announced_state', '=', from)
        )
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
  };
}
