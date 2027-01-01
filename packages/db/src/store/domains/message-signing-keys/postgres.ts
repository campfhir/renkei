import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import type { MessageSigningKeyStore } from './types';

export function postgresMessageSigningKeys(db: () => Kysely<DB>): MessageSigningKeyStore {
  return {
    async list() {
      const rows = await db()
        .selectFrom('message_signing_keys')
        .select(['kid', 'public_jwk', 'sealed_private_key', 'created_by', 'created_at'])
        .orderBy('created_at', 'desc')
        .orderBy('kid')
        .execute();
      return rows.map((row) => ({
        kid: row.kid,
        publicJwk: row.public_jwk,
        sealedPrivateKey: row.sealed_private_key,
        createdBy: row.created_by,
        createdAt: row.created_at,
      }));
    },
    async add(key) {
      await db()
        .insertInto('message_signing_keys')
        .values({
          kid: key.kid,
          public_jwk: JSON.stringify(key.publicJwk),
          sealed_private_key: key.sealedPrivateKey,
          created_by: key.createdBy,
          created_at: key.createdAt,
        })
        .execute();
    },
    async remove(kid) {
      const removed = await db()
        .deleteFrom('message_signing_keys')
        .where('kid', '=', kid)
        .returning('kid')
        .executeTakeFirst();
      return removed !== undefined;
    },
  };
}
