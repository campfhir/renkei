import { sql, type Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { CiRepoKeyStore } from './types';

export function postgresCiRepoKeys(db: () => Kysely<DB>): CiRepoKeyStore {
  return {
    async set(spaceId, host, repoKey) {
      await db()
        .insertInto('ci_repo_keys')
        .values({ space_id: spaceId, host, repo_key: repoKey })
        .onConflict((oc) =>
          oc.column('space_id').doUpdateSet({ host, repo_key: repoKey, updated_at: sql`NOW()` })
        )
        .execute();
    },
    async spacesFor(host, repoKey) {
      const rows = await db()
        .selectFrom('ci_repo_keys')
        .select('space_id')
        .where('host', '=', host)
        .where('repo_key', '=', repoKey)
        .orderBy('updated_at', 'desc')
        .orderBy('space_id')
        .execute();
      return rows.map((row) => row.space_id);
    },
  };
}
