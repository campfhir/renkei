import type { Selectable } from 'kysely';
import type { CliSignIns } from '../../../db.types';
import type { CliSignInRecord } from './types';

const date = (value: Date | string | null) => (value ? new Date(value) : null);

export function cliSignInFromRow(row: Selectable<CliSignIns>): CliSignInRecord {
  return {
    id: row.id,
    machineTokenHash: row.machine_token_hash,
    publicKey: row.public_key,
    label: row.label,
    callbackPort: row.callback_port,
    subject: row.subject,
    sessionId: row.session_id,
    sealedKey: row.sealed_key,
    grantHash: row.grant_hash,
    claimAttempts: row.claim_attempts,
    deniedAt: date(row.denied_at),
    consumedAt: date(row.consumed_at),
    createdAt: new Date(row.created_at),
    expiresAt: new Date(row.expires_at),
  };
}
