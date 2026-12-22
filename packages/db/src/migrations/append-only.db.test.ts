/**
 * The audit trails are append-only in the database itself: a trigger
 * refuses UPDATE and DELETE on the delegate's access log (migration 144)
 * on the PHI access trail (migration 141) and on the platform audit events
 * (migration 177), so a process that can write
 * a trail cannot rewrite it. No store method updates or deletes either, so
 * this is checked here, against Postgres, with the package's own
 * connection.
 */

import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { DB } from '../db.types';
import { getDataStore } from '../store/registry';
import { createTestDatabase, type TestDatabase } from '../testing/database';
import { databaseUrl } from '../testing/template';

describe('append-only audit trails', () => {
  let database: TestDatabase;
  let db: Kysely<DB>;

  beforeAll(async () => {
    database = await createTestDatabase();
    db = new Kysely<DB>({
      dialect: new PostgresDialect({
        pool: new Pool({ connectionString: databaseUrl(database.name), max: 1 }),
      }),
    });
  }, 30_000);
  afterAll(async () => {
    await db.destroy();
    await database.dispose();
  });

  it('refuses to update or delete a delegate access event', async () => {
    const target = `append-only-${randomUUID()}`;
    await getDataStore().delegateAccessEvents.record({
      caller: 'test',
      op: 'keys/shred',
      subjectHash: null,
      target,
      outcome: 'ok',
      status: 200,
    });
    const recorded = (await getDataStore().delegateAccessEvents.recent(50)).find(
      (event) => event.target === target
    );
    expect(recorded).toBeDefined();
    if (!recorded) return;

    await expect(
      db.deleteFrom('delegate_access_events').where('id', '=', recorded.id).execute()
    ).rejects.toThrow(/append-only/);
    await expect(
      db
        .updateTable('delegate_access_events')
        .set({ outcome: 'rewritten' })
        .where('id', '=', recorded.id)
        .execute()
    ).rejects.toThrow(/append-only/);

    const after = (await getDataStore().delegateAccessEvents.recent(50)).find(
      (event) => event.id === recorded.id
    );
    expect(after?.outcome).toBe('ok');
  });

  it('refuses to update or delete a PHI access event', async () => {
    const subject = `append-only-${randomUUID()}`;
    await getDataStore().phiAccess.record({
      subject,
      agentId: null,
      runId: null,
      connector: 'mirth',
      instanceId: null,
      action: 'read',
      toolName: 'mirth_read_message',
      channelId: null,
      messageId: null,
      documentId: null,
      pathHash: null,
    });
    const [recorded] = await getDataStore().phiAccess.list({ subject, limit: 1 });
    expect(recorded).toBeDefined();
    if (!recorded) return;

    await expect(
      db.deleteFrom('phi_access_events').where('id', '=', recorded.id).execute()
    ).rejects.toThrow(/append-only/);
    await expect(
      db
        .updateTable('phi_access_events')
        .set({ action: 'rewritten' })
        .where('id', '=', recorded.id)
        .execute()
    ).rejects.toThrow(/append-only/);

    const [after] = await getDataStore().phiAccess.list({ subject, limit: 1 });
    expect(after?.action).toBe('read');
  });

  it('refuses to update or delete a platform audit event (migration 177)', async () => {
    const id = randomUUID();
    await getDataStore().auditEvents.record({
      id,
      actorSubject: null,
      action: 'append-only.test',
      targetKind: null,
      targetLabel: null,
      details: null,
    });

    await expect(db.deleteFrom('audit_events').where('id', '=', id).execute()).rejects.toThrow(
      /append-only/
    );
    await expect(
      db.updateTable('audit_events').set({ action: 'rewritten' }).where('id', '=', id).execute()
    ).rejects.toThrow(/append-only/);

    const row = await db
      .selectFrom('audit_events')
      .select('action')
      .where('id', '=', id)
      .executeTakeFirst();
    expect(row?.action).toBe('append-only.test');
  });
});
