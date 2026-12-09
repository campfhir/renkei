import type { Selectable } from 'kysely';
import type { BriefingDigests, Briefings } from '../../../db.types';
import type { BriefingDigestRecord, BriefingRecord } from './types';

const date = (value: Date | string | null) => (value ? new Date(value) : null);

export function briefingFromRow(row: Selectable<Briefings>): BriefingRecord {
  return {
    subject: row.subject,
    content: row.content,
    generatedAt: date(row.generated_at),
    nextRunAt: date(row.next_run_at),
    runningSince: date(row.running_since),
    lastError: row.last_error,
    createdAt: new Date(row.created_at),
  };
}

export function briefingDigestFromRow(row: Selectable<BriefingDigests>): BriefingDigestRecord {
  return {
    subject: row.subject,
    connector: row.connector,
    content: row.content,
    generatedAt: new Date(row.generated_at),
  };
}
