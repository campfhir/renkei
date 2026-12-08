import type { Kysely } from 'kysely';
import type { DB } from '../../../db.types';
import { cliSignInFromRow } from './record';
import type { CliSignInStore } from './types';

export function postgresCliSignIns(db: () => Kysely<DB>): CliSignInStore {
  return {
    async create(input) {
      const row = await db()
        .insertInto('cli_sign_ins')
        .values({
          machine_token_hash: input.machineTokenHash,
          public_key: input.publicKey,
          label: input.label,
          callback_port: input.callbackPort,
          expires_at: input.expiresAt,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return cliSignInFromRow(row);
    },
    async get(id) {
      const row = await db()
        .selectFrom('cli_sign_ins')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? cliSignInFromRow(row) : null;
    },
    async countOpen(now) {
      const row = await db()
        .selectFrom('cli_sign_ins')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('subject', 'is', null)
        .where('denied_at', 'is', null)
        .where('expires_at', '>', now)
        .executeTakeFirst();
      return Number(row?.count ?? 0);
    },
    async purgeBefore(before) {
      const result = await db()
        .deleteFrom('cli_sign_ins')
        .where('expires_at', '<', before)
        .executeTakeFirst();
      return Number(result.numDeletedRows ?? 0);
    },
    async accept(id, input, now) {
      const result = await db()
        .updateTable('cli_sign_ins')
        .set({
          subject: input.subject,
          session_id: input.sessionId,
          sealed_key: input.sealedKey,
          grant_hash: input.grantHash,
        })
        .where('id', '=', id)
        .where('subject', 'is', null)
        .where('denied_at', 'is', null)
        .where('expires_at', '>', now)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0);
    },
    async deny(id, at) {
      const result = await db()
        .updateTable('cli_sign_ins')
        .set({ denied_at: at })
        .where('id', '=', id)
        .where('subject', 'is', null)
        .where('denied_at', 'is', null)
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0);
    },
    async recordMiss(id, attempts, deniedAt) {
      await db()
        .updateTable('cli_sign_ins')
        .set(
          deniedAt
            ? {
                claim_attempts: attempts,
                denied_at: deniedAt,
                session_id: null,
                sealed_key: null,
                grant_hash: null,
              }
            : { claim_attempts: attempts }
        )
        .where('id', '=', id)
        .execute();
    },
    async consume(id, at) {
      await db()
        .updateTable('cli_sign_ins')
        .set({ session_id: null, sealed_key: null, grant_hash: null, consumed_at: at })
        .where('id', '=', id)
        .execute();
    },
  };
}
