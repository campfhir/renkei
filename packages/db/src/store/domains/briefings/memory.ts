import { orderBy } from '../../memory/order';
import type { MemoryTables } from '../../memory/tables';
import { briefingDigestFromRow, briefingFromRow } from './record';
import type { BriefingStore } from './types';

export function memoryBriefings(tables: MemoryTables): BriefingStore {
  const blank = (subject: string, nextRunAt: Date | null) => ({
    subject,
    content: null,
    generated_at: null,
    next_run_at: nextRunAt,
    running_since: null,
    last_error: null,
    created_at: new Date(),
  });

  return {
    async get(subject) {
      const row = tables.first('briefings', (r) => r.subject === subject);
      return row ? briefingFromRow(row) : null;
    },
    async listUnenrolled(limit) {
      const enrolled = new Set(tables.select('briefings').map((r) => r.subject));
      const waiting = tables.select('identities', (r) => !enrolled.has(r.subject));
      return orderBy(waiting, [(r) => r.subject])
        .slice(0, limit)
        .map((r) => r.subject);
    },
    async enroll(subject, nextRunAt) {
      return tables.upsert('briefings', blank(subject, nextRunAt), ['subject']) !== undefined;
    },
    async listDue(now, limit) {
      const due = tables.select(
        'briefings',
        (r) => r.next_run_at !== null && r.next_run_at.getTime() <= now.getTime()
      );
      return orderBy(due, [(r) => r.next_run_at], [(r) => r.subject])
        .slice(0, limit)
        .flatMap((r) => (r.next_run_at ? [{ subject: r.subject, nextRunAt: r.next_run_at }] : []));
    },
    async advance(subject, observed, next) {
      return (
        tables.update(
          'briefings',
          (r) => r.subject === subject && r.next_run_at?.getTime() === observed.getTime(),
          { next_run_at: next }
        ).length > 0
      );
    },
    async schedule(subject, nextRunAt) {
      tables.upsert('briefings', blank(subject, nextRunAt), ['subject'], {
        next_run_at: nextRunAt,
      });
    },
    async start(subject, at) {
      tables.update('briefings', (r) => r.subject === subject, { running_since: at });
    },
    async save(subject, briefing) {
      tables.update('briefings', (r) => r.subject === subject, {
        content: briefing.content,
        generated_at: briefing.generatedAt,
        running_since: null,
        last_error: null,
      });
    },
    async fail(subject, error) {
      tables.update('briefings', (r) => r.subject === subject, {
        running_since: null,
        last_error: error,
      });
    },
    async listDigests(subject) {
      const rows = tables.select('briefing_digests', (r) => r.subject === subject);
      return orderBy(rows, [(r) => r.connector]).map(briefingDigestFromRow);
    },
    async saveDigest(digest) {
      const values = { content: digest.content, generated_at: digest.generatedAt };
      tables.upsert(
        'briefing_digests',
        { subject: digest.subject, connector: digest.connector, ...values },
        ['subject', 'connector'],
        values
      );
    },
    async deleteDigestsExcept(subject, connectors) {
      return tables.delete(
        'briefing_digests',
        (r) => r.subject === subject && !connectors.includes(r.connector)
      ).length;
    },
  };
}
