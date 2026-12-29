import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { reportFromRow } from './record';
import type { ReportStore } from './types';

export function postgresReports(db: () => Kysely<DB>): ReportStore {
  return {
    async fileIssue(input) {
      const row = await db()
        .insertInto('reports')
        .values({
          subject: input.subject,
          kind: 'issue',
          comment: input.comment,
          page: input.page,
          chat_id: input.chatId,
          details: JSON.stringify(input.details ?? {}),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return reportFromRow(row);
    },
    async rate(input) {
      const details = JSON.stringify(input.details ?? {});
      const row = await db()
        .insertInto('reports')
        .values({
          subject: input.subject,
          kind: 'rating',
          rating: input.rating,
          comment: input.comment,
          chat_id: input.chatId,
          turn_key: input.turnKey,
          model: input.model,
          details,
          created_at: input.now,
          updated_at: input.now,
        })
        .onConflict((conflict) =>
          conflict
            .columns(['subject', 'chat_id', 'turn_key'])
            .where('kind', '=', 'rating')
            .doUpdateSet({
              rating: input.rating,
              comment: input.comment,
              model: input.model,
              details,
              updated_at: input.now,
            })
        )
        .returningAll()
        .executeTakeFirstOrThrow();
      return reportFromRow(row);
    },
    async unrate(subject, chatId, turnKey) {
      const result = await db()
        .deleteFrom('reports')
        .where('kind', '=', 'rating')
        .where('subject', '=', subject)
        .where('chat_id', '=', chatId)
        .where('turn_key', '=', turnKey)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0) > 0;
    },
    async ratingsOf(subject, chatId) {
      const rows = await db()
        .selectFrom('reports')
        .select(['turn_key', 'rating'])
        .where('kind', '=', 'rating')
        .where('subject', '=', subject)
        .where('chat_id', '=', chatId)
        .orderBy('turn_key')
        .execute();
      return rows.flatMap((row) =>
        row.turn_key !== null && (row.rating === 'up' || row.rating === 'down')
          ? [{ turnKey: row.turn_key, rating: row.rating }]
          : []
      );
    },
    async get(id) {
      const row = await db()
        .selectFrom('reports')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? reportFromRow(row) : null;
    },
    async list(options) {
      let query = db().selectFrom('reports').selectAll();
      if (options.kind) query = query.where('kind', '=', options.kind);
      const rows = await query
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(options.limit)
        .execute();
      return rows.map(reportFromRow);
    },
    async delete(ids) {
      if (ids.length === 0) return 0;
      const result = await db().deleteFrom('reports').where('id', 'in', ids).executeTakeFirst();
      return Number(result.numDeletedRows ?? 0);
    },
    async claimRatingsDigest(now, quietSince) {
      const rows = await db()
        .updateTable('reports')
        .set({ announced_at: now })
        .where('kind', '=', 'rating')
        .where('announced_at', 'is', null)
        .where(({ not, exists, selectFrom }) =>
          not(
            exists(
              selectFrom('reports as told')
                .select(sql<number>`1`.as('one'))
                .where('told.announced_at', '>', quietSince)
            )
          )
        )
        .returning('rating')
        .execute();
      return {
        up: rows.filter((row) => row.rating === 'up').length,
        down: rows.filter((row) => row.rating === 'down').length,
      };
    },
  };
}
