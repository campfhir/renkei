import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { ORGANIZATION, oidcConfigFromRow, oidcConfigPatch, oidcConfigValues } from './record';
import type { OidcConfigStore } from './types';

export function postgresOidcConfig(db: () => Kysely<DB>): OidcConfigStore {
  return {
    async get() {
      const row = await db()
        .selectFrom('sign_in_providers')
        .select(['issuer', 'client_id', 'client_secret', 'groups_claim'])
        .where('provider', '=', ORGANIZATION)
        .executeTakeFirst();
      return row ? oidcConfigFromRow(row) : null;
    },
    async createIfAbsent(config) {
      const result = await db()
        .insertInto('sign_in_providers')
        .values(oidcConfigValues(config))
        .onConflict((oc) => oc.column('provider').doNothing())
        .executeTakeFirst();
      return Number(result?.numInsertedOrUpdatedRows ?? 0) > 0;
    },
    async save(config) {
      await db()
        .insertInto('sign_in_providers')
        .values(oidcConfigValues(config))
        .onConflict((oc) => oc.column('provider').doUpdateSet(oidcConfigPatch(config)))
        .execute();
    },
    async updateClaims(claims) {
      const result = await db()
        .updateTable('sign_in_providers')
        .set({ groups_claim: claims.groupsClaim })
        .where('provider', '=', ORGANIZATION)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
  };
}
