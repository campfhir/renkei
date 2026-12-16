import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { PhotoStore } from './types';

export function postgresPhotos(db: () => Kysely<DB>): PhotoStore {
  return {
    async get(owner) {
      const row =
        owner.kind === 'agent'
          ? await db()
              .selectFrom('agent_photos')
              .select(['content_type', 'data', 'updated_at'])
              .where('agent_id', '=', owner.id)
              .executeTakeFirst()
          : await db()
              .selectFrom('person_photos')
              .select(['content_type', 'data', 'updated_at'])
              .where('subject', '=', owner.id)
              .executeTakeFirst();
      return row
        ? {
            contentType: row.content_type,
            data: row.data,
            updatedAt: row.updated_at.toISOString(),
          }
        : null;
    },
    async set(owner, photo) {
      const values = { content_type: photo.contentType, data: photo.data, updated_at: new Date() };
      if (owner.kind === 'person') {
        await db()
          .insertInto('person_photos')
          .values({ subject: owner.id, ...values })
          .onConflict((oc) => oc.column('subject').doUpdateSet(values))
          .execute();
        return true;
      }
      // why: the bot is looked for in the same statement, so a photo for one
      // that is gone is a quiet "no" rather than a foreign key's error.
      const written = await db()
        .insertInto('agent_photos')
        .columns(['agent_id', 'content_type', 'data', 'updated_at'])
        .expression((eb) =>
          eb
            .selectFrom('agents')
            .select((sub) => [
              'agents.id',
              sub.val(values.content_type).as('content_type'),
              sub.val(values.data).as('data'),
              sub.val(values.updated_at).as('updated_at'),
            ])
            .where('agents.id', '=', owner.id)
        )
        .onConflict((oc) => oc.column('agent_id').doUpdateSet(values))
        .returning('agent_id')
        .executeTakeFirst();
      return written !== undefined;
    },
    async remove(owner) {
      const removed =
        owner.kind === 'agent'
          ? await db()
              .deleteFrom('agent_photos')
              .where('agent_id', '=', owner.id)
              .returning('agent_id')
              .executeTakeFirst()
          : await db()
              .deleteFrom('person_photos')
              .where('subject', '=', owner.id)
              .returning('subject')
              .executeTakeFirst();
      return removed !== undefined;
    },
    async listVersions() {
      const bots = await db()
        .selectFrom('agent_photos')
        .select(['agent_id', 'updated_at'])
        .orderBy('agent_id')
        .execute();
      const people = await db()
        .selectFrom('person_photos')
        .select(['subject', 'updated_at'])
        .orderBy('subject')
        .execute();
      return [
        ...bots.map((row) => ({
          kind: 'agent' as const,
          id: row.agent_id,
          updatedAt: row.updated_at.toISOString(),
        })),
        ...people.map((row) => ({
          kind: 'person' as const,
          id: row.subject,
          updatedAt: row.updated_at.toISOString(),
        })),
      ];
    },
  };
}
