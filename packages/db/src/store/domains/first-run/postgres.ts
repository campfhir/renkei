import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { FirstRunStore } from './types';

export function postgresFirstRun(db: () => Kysely<DB>): FirstRunStore {
  return {
    async identityProviderConfigured() {
      const row = await db()
        .selectFrom('sign_in_providers')
        .select('client_id')
        .where('provider', '=', 'organization')
        .executeTakeFirst();
      return Boolean(row);
    },
  };
}
