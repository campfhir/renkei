import type { MemoryTables } from '../../memory/tables';
import { cliSignInFromRow } from './record';
import type { CliSignInStore } from './types';

const TABLE = 'cli_sign_ins';

export function memoryCliSignIns(tables: MemoryTables): CliSignInStore {
  return {
    async create(input) {
      return cliSignInFromRow(
        tables.insert(TABLE, {
          id: globalThis.crypto.randomUUID(),
          machine_token_hash: input.machineTokenHash,
          public_key: input.publicKey,
          label: input.label,
          callback_port: input.callbackPort,
          subject: null,
          session_id: null,
          sealed_key: null,
          grant_hash: null,
          claim_attempts: 0,
          denied_at: null,
          consumed_at: null,
          created_at: new Date(),
          expires_at: input.expiresAt,
        })
      );
    },
    async get(id) {
      const row = tables.first(TABLE, (r) => r.id === id);
      return row ? cliSignInFromRow(row) : null;
    },
    async countOpen(now) {
      return tables.select(
        TABLE,
        (r) => r.subject === null && r.denied_at === null && r.expires_at.getTime() > now.getTime()
      ).length;
    },
    async purgeBefore(before) {
      return tables.delete(TABLE, (r) => r.expires_at.getTime() < before.getTime()).length;
    },
    async accept(id, input, now) {
      return tables.update(
        TABLE,
        (r) =>
          r.id === id &&
          r.subject === null &&
          r.denied_at === null &&
          r.expires_at.getTime() > now.getTime(),
        {
          subject: input.subject,
          session_id: input.sessionId,
          sealed_key: input.sealedKey,
          grant_hash: input.grantHash,
        }
      ).length;
    },
    async deny(id, at) {
      return tables.update(
        TABLE,
        (r) => r.id === id && r.subject === null && r.denied_at === null,
        { denied_at: at }
      ).length;
    },
    async recordMiss(id, attempts, deniedAt) {
      tables.update(
        TABLE,
        (r) => r.id === id,
        deniedAt
          ? {
              claim_attempts: attempts,
              denied_at: deniedAt,
              session_id: null,
              sealed_key: null,
              grant_hash: null,
            }
          : { claim_attempts: attempts }
      );
    },
    async consume(id, at) {
      tables.update(TABLE, (r) => r.id === id, {
        session_id: null,
        sealed_key: null,
        grant_hash: null,
        consumed_at: at,
      });
    },
  };
}
