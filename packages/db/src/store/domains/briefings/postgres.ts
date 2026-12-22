import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { briefingDigestFromRow, briefingDoneFromRow, briefingFromRow } from './record';
import type { BriefingStore } from './types';

export function postgresBriefings(db: () => Kysely<DB>): BriefingStore {
  return {
    async get(subject) {
      const row = await db()
        .selectFrom('briefings')
        .selectAll()
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row ? briefingFromRow(row) : null;
    },
    async listUnenrolled(limit) {
      const rows = await db()
        .selectFrom('identities')
        .select('identities.subject')
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('briefings')
                .select('briefings.subject')
                .whereRef('briefings.subject', '=', 'identities.subject')
            )
          )
        )
        .orderBy('identities.subject')
        .limit(limit)
        .execute();
      return rows.map((row) => row.subject);
    },
    async enroll(subject, nextRunAt) {
      const result = await db()
        .insertInto('briefings')
        .values({ subject, next_run_at: nextRunAt })
        .onConflict((conflict) => conflict.column('subject').doNothing())
        .executeTakeFirst();
      return Number(result.numInsertedOrUpdatedRows ?? 0) > 0;
    },
    async listDue(now, limit) {
      const rows = await db()
        .selectFrom('briefings')
        .select(['subject', 'next_run_at'])
        .where('next_run_at', '<=', now)
        .orderBy('next_run_at')
        .orderBy('subject')
        .limit(limit)
        .execute();
      return rows.flatMap((row) =>
        row.next_run_at ? [{ subject: row.subject, nextRunAt: new Date(row.next_run_at) }] : []
      );
    },
    async advance(subject, observed, next) {
      const result = await db()
        .updateTable('briefings')
        .set({ next_run_at: next })
        .where('subject', '=', subject)
        .where('next_run_at', '=', observed)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
    async schedule(subject, nextRunAt) {
      await db()
        .insertInto('briefings')
        .values({ subject, next_run_at: nextRunAt })
        .onConflict((conflict) =>
          conflict.column('subject').doUpdateSet({ next_run_at: nextRunAt })
        )
        .execute();
    },
    async start(subject, at) {
      await db()
        .updateTable('briefings')
        .set({ running_since: at })
        .where('subject', '=', subject)
        .execute();
    },
    async save(subject, briefing) {
      await db()
        .updateTable('briefings')
        .set({
          content: briefing.content,
          generated_at: briefing.generatedAt,
          running_since: null,
          last_error: null,
        })
        .where('subject', '=', subject)
        .execute();
    },
    async redraft(subject, generatedAt, content) {
      const result = await db()
        .updateTable('briefings')
        .set({ content })
        .where('subject', '=', subject)
        .where('generated_at', '=', generatedAt)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
    async fail(subject, error) {
      await db()
        .updateTable('briefings')
        .set({ running_since: null, last_error: error })
        .where('subject', '=', subject)
        .execute();
    },
    async listDigests(subject) {
      const rows = await db()
        .selectFrom('briefing_digests')
        .selectAll()
        .where('subject', '=', subject)
        .orderBy('connector')
        .execute();
      return rows.map(briefingDigestFromRow);
    },
    async saveDigest(digest) {
      const values = { content: digest.content, generated_at: digest.generatedAt };
      await db()
        .insertInto('briefing_digests')
        .values({ subject: digest.subject, connector: digest.connector, ...values })
        .onConflict((conflict) => conflict.columns(['subject', 'connector']).doUpdateSet(values))
        .execute();
    },
    async deleteDigestsExcept(subject, connectors) {
      let query = db().deleteFrom('briefing_digests').where('subject', '=', subject);
      if (connectors.length > 0) query = query.where('connector', 'not in', connectors);
      const result = await query.executeTakeFirst();
      return Number(result.numDeletedRows ?? 0);
    },
    async listDone(subject, since) {
      const rows = await db()
        .selectFrom('briefing_done')
        .selectAll()
        .where('subject', '=', subject)
        .where('done_at', '>=', since)
        .orderBy('done_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map(briefingDoneFromRow);
    },
    async addDone(done) {
      await db()
        .insertInto('briefing_done')
        .values({
          id: done.id,
          subject: done.subject,
          content: done.content,
          done_at: done.doneAt,
        })
        .execute();
    },
    async deleteDone(subject, id) {
      const result = await db()
        .deleteFrom('briefing_done')
        .where('subject', '=', subject)
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0) > 0;
    },
    async deleteDoneBefore(subject, before) {
      const result = await db()
        .deleteFrom('briefing_done')
        .where('subject', '=', subject)
        .where('done_at', '<', before)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0);
    },
  };
}
