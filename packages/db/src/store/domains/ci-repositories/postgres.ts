import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { ciRepositoryFromRow } from './record';
import type { CiRepositoryStore } from './types';

export function postgresCiRepositories(db: () => Kysely<DB>): CiRepositoryStore {
  const find: CiRepositoryStore['find'] = async (host, fullName) => {
    const row = await db()
      .selectFrom('ci_repositories')
      .selectAll()
      .where('host', '=', host)
      .where('full_name', '=', fullName)
      .executeTakeFirst();
    return row ? ciRepositoryFromRow(row) : null;
  };
  return {
    async get(repositoryId) {
      const row = await db()
        .selectFrom('ci_repositories')
        .selectAll()
        .where('id', '=', repositoryId)
        .executeTakeFirst();
      return row ? ciRepositoryFromRow(row) : null;
    },
    find,
    async ensure(host, fullName) {
      const found = await find(host, fullName);
      if (found) return found;
      await db()
        .insertInto('ci_repositories')
        .values({ host, full_name: fullName })
        // Someone else made it between the look and now: theirs is the one.
        .onConflict((oc) => oc.columns(['host', 'full_name']).doNothing())
        .execute();
      const made = await find(host, fullName);
      if (!made) throw new Error(`repository ${host}:${fullName} could not be recorded`);
      return made;
    },
    async findByRepoKey(host, repoKey) {
      const rows = await db()
        .selectFrom('ci_repositories')
        .selectAll()
        .where('host', '=', host)
        .where('repo_key', '=', repoKey)
        .orderBy('updated_at', 'desc')
        .orderBy('id')
        .execute();
      return rows.map(ciRepositoryFromRow);
    },
    async setRepoKey(repositoryId, repoKey) {
      const result = await db()
        .updateTable('ci_repositories')
        .set({ repo_key: repoKey, updated_at: sql`NOW()` })
        .where('id', '=', repositoryId)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },
    async markReader(repositoryId, subject, at) {
      await db()
        .insertInto('ci_repository_readers')
        .values({ repository_id: repositoryId, subject, checked_at: at })
        .onConflict((oc) =>
          oc.columns(['repository_id', 'subject']).doUpdateSet({ checked_at: at })
        )
        .execute();
    },
    async dropReader(repositoryId, subject) {
      const result = await db()
        .deleteFrom('ci_repository_readers')
        .where('repository_id', '=', repositoryId)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0) > 0;
    },
    async readerCheckedAt(repositoryId, subject) {
      const row = await db()
        .selectFrom('ci_repository_readers')
        .select('checked_at')
        .where('repository_id', '=', repositoryId)
        .where('subject', '=', subject)
        .executeTakeFirst();
      return row ? new Date(row.checked_at) : null;
    },
    async readersAmong(repositoryId, subjects) {
      if (subjects.length === 0) return [];
      const rows = await db()
        .selectFrom('ci_repository_readers')
        .select('subject')
        .where('repository_id', '=', repositoryId)
        .where('subject', 'in', subjects)
        .orderBy('subject')
        .execute();
      return rows.map((row) => row.subject);
    },
  };
}
