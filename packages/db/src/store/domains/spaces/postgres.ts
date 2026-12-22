import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { newSpaceValues, spaceFromRow, spaceMemoryFromRow, spacePatchValues } from './record';
import type { SpaceStore } from './types';

export function postgresSpaces(db: () => Kysely<DB>): SpaceStore {
  return {
    async get(spaceId) {
      const row = await db()
        .selectFrom('spaces')
        .selectAll()
        .where('id', '=', spaceId)
        .executeTakeFirst();
      return row ? spaceFromRow(row) : null;
    },
    async listOwned(ownerSubject) {
      const rows = await db()
        .selectFrom('spaces')
        .selectAll()
        .where('owner_subject', '=', ownerSubject)
        .orderBy('updated_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map(spaceFromRow);
    },
    async listByRepository(provider, fullName) {
      const rows = await db()
        .selectFrom('spaces')
        .selectAll()
        .where('repo_provider', '=', provider)
        .where(sql<string>`LOWER(repo_full_name)`, '=', fullName.toLowerCase())
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(spaceFromRow);
    },
    async listByIds(spaceIds, options = {}) {
      if (spaceIds.length === 0) return [];
      let query = db().selectFrom('spaces').selectAll().where('id', 'in', spaceIds);
      query =
        options.orderBy === 'name'
          ? query.orderBy('name', 'asc')
          : query.orderBy('updated_at', 'desc');
      const rows = await query.orderBy('id').execute();
      return rows.map(spaceFromRow);
    },
    async withGrantCounts(spaceIds) {
      if (spaceIds.length === 0) return [];
      const rows = await db()
        .selectFrom('spaces as p')
        .leftJoin('resource_access_grants as g', (join) =>
          join
            .onRef('g.resource_id', '=', 'p.id')
            .on('g.resource_kind', '=', 'space')
            .on((eb) =>
              eb.or([eb('g.expires_at', 'is', null), eb('g.expires_at', '>', new Date())])
            )
        )
        .select((eb) => ['p.id', 'p.name', 'p.kind', eb.fn.count<string>('g.id').as('grants')])
        .where('p.id', 'in', spaceIds)
        .groupBy(['p.id', 'p.name', 'p.kind'])
        .orderBy('p.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        grants: Number(row.grants),
      }));
    },
    async create(space) {
      const inserted = await db()
        .insertInto('spaces')
        .values(newSpaceValues(space))
        .returning('id')
        .executeTakeFirstOrThrow();
      return inserted.id;
    },
    async update(spaceId, patch) {
      const result = await db()
        .updateTable('spaces')
        .set({
          ...spacePatchValues(patch),
          ...(patch.keepUpdatedAt ? {} : { updated_at: sql<Date>`NOW()` }),
        })
        .where('id', '=', spaceId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async delete(ownerSubject, spaceId) {
      const result = await db()
        .deleteFrom('spaces')
        .where('owner_subject', '=', ownerSubject)
        .where('id', '=', spaceId)
        .executeTakeFirst();
      return Number(result.numDeletedRows) > 0;
    },
    async listMemory(spaceId, limit) {
      const rows = await db()
        .selectFrom('space_memories')
        .selectAll()
        .where('space_id', '=', spaceId)
        .orderBy('created_at', 'desc')
        .orderBy('id')
        .limit(limit)
        .execute();
      return rows.map(spaceMemoryFromRow);
    },
    async appendMemory(entry) {
      return db()
        .transaction()
        .execute(async (trx) => {
          const inserted = await trx
            .insertInto('space_memories')
            .values({
              space_id: entry.spaceId,
              kind: 'entry',
              content: entry.content,
              author_subject: entry.authorSubject,
              chat_id: entry.chatId,
            })
            .returning('id')
            .executeTakeFirstOrThrow();
          await sql`
            DELETE FROM space_memories
             WHERE space_id = ${entry.spaceId} AND kind = 'entry'
               AND id IN (
                 SELECT id FROM space_memories
                  WHERE space_id = ${entry.spaceId} AND kind = 'entry'
                  ORDER BY created_at DESC, id OFFSET ${entry.keep}
               )
          `.execute(trx);
          return inserted.id;
        });
    },
    async forgetMemory(spaceId, target) {
      if (target.kind === 'entries' && target.ids.length === 0) return 0;
      let query = db().deleteFrom('space_memories').where('space_id', '=', spaceId);
      if (target.kind === 'entries') query = query.where('id', 'in', target.ids);
      const result = await query.executeTakeFirst();
      return Number(result.numDeletedRows);
    },
  };
}
