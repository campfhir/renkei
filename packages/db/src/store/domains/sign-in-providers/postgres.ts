import type { Kysely, Selectable } from 'kysely';
import type { DB, SignInProviders } from '../../../db.types';
import { ORGANIZATION } from '../oidc-config/record';
import type { SignInProviderRecord, SignInProviderStore } from './types';

function providerOf(row: Selectable<SignInProviders>): SignInProviderRecord {
  return {
    provider: row.provider,
    clientId: row.client_id,
    clientSecret: row.client_secret,
    enabled: row.enabled,
    issuer: row.issuer,
    updatedAt: row.updated_at,
  };
}

export function postgresSignInProviders(db: () => Kysely<DB>): SignInProviderStore {
  return {
    async list() {
      const rows = await db()
        .selectFrom('sign_in_providers')
        .selectAll()
        .orderBy((eb) => eb('provider', '<>', ORGANIZATION))
        .orderBy('provider')
        .execute();
      return rows.map(providerOf);
    },
    async get(provider) {
      const row = await db()
        .selectFrom('sign_in_providers')
        .selectAll()
        .where('provider', '=', provider)
        .executeTakeFirst();
      return row ? providerOf(row) : null;
    },
    async save({ provider, clientId, clientSecret, enabled, at }) {
      if (provider === ORGANIZATION) return false;
      if (clientSecret === undefined) {
        const result = await db()
          .updateTable('sign_in_providers')
          .set({ client_id: clientId, enabled, updated_at: at })
          .where('provider', '=', provider)
          .executeTakeFirst();
        return Number(result.numUpdatedRows) > 0;
      }
      await db()
        .insertInto('sign_in_providers')
        .values({
          provider,
          client_id: clientId,
          client_secret: clientSecret,
          enabled,
          created_at: at,
          updated_at: at,
        })
        .onConflict((oc) =>
          oc.column('provider').doUpdateSet({
            client_id: clientId,
            client_secret: clientSecret,
            enabled,
            updated_at: at,
          })
        )
        .execute();
      return true;
    },
    async remove(provider) {
      if (provider === ORGANIZATION) return false;
      const result = await db()
        .deleteFrom('sign_in_providers')
        .where('provider', '=', provider)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0) > 0;
    },
  };
}
