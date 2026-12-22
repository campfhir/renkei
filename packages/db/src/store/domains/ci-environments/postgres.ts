import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { ciEnvironmentFromRow } from './record';
import type { CiEnvironmentStore } from './types';

export function postgresCiEnvironments(db: () => Kysely<DB>): CiEnvironmentStore {
  return {
    async list(repositoryId) {
      const rows = await db()
        .selectFrom('ci_environments')
        .selectAll()
        .where('repository_id', '=', repositoryId)
        .orderBy('position')
        .execute();
      return rows.map(ciEnvironmentFromRow);
    },
    async replace(repositoryId, environments, updatedBy) {
      await db()
        .transaction()
        .execute(async (trx) => {
          await trx
            .deleteFrom('ci_environments')
            .where('repository_id', '=', repositoryId)
            .execute();
          if (environments.length === 0) return;
          await trx
            .insertInto('ci_environments')
            .values(
              environments.map((environment, position) => ({
                repository_id: repositoryId,
                position,
                name: environment.name,
                production: environment.production,
                branches: JSON.stringify(environment.branches),
                updated_by: updatedBy,
              }))
            )
            .execute();
        });
    },
  };
}
