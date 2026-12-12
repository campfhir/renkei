/**
 * The audit recorder's two load-bearing properties: it writes what it was
 * told (attributed, labelled, capped), and it can never break the action it
 * describes — a down database is a logged shrug, not an error.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { registerDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { recordAuditEvent } from './audit-events';
import { logger } from '@/lib/logger';

const db = useTestDataStore();

beforeEach(() => {
  jest.clearAllMocks();
});

const pause = () => new Promise((resolve) => setTimeout(resolve, 10));

/**
 * The trail once the unawaited write has landed: the recorder does not
 * hand back its write, so this looks until a row is there (or gives up).
 */
async function written() {
  for (let attempt = 0; attempt < 100; attempt++) {
    const rows = await db.store.auditEvents.listRecent(10);
    if (rows.length > 0) return rows;
    await pause();
  }
  return [];
}

describe('recordAuditEvent', () => {
  it('writes an attributed, labelled row', async () => {
    recordAuditEvent({
      actorSubject: 'subject-1',
      action: 'connector.connected',
      targetKind: 'connector',
      targetLabel: 'microsoft',
    });

    expect((await written())[0]).toMatchObject({
      actorSubject: 'subject-1',
      action: 'connector.connected',
      targetKind: 'connector',
      targetLabel: 'microsoft',
      details: null,
    });
  });

  it('caps the target label at the schema limit', async () => {
    recordAuditEvent({
      actorSubject: 'subject-1',
      action: 'agent.created',
      targetKind: 'agent',
      targetLabel: 'x'.repeat(500),
    });
    expect(String((await written())[0]!.targetLabel)).toHaveLength(200);
  });

  it('stores details as JSON and omits them when absent', async () => {
    recordAuditEvent({
      actorSubject: 'operator-1',
      action: 'agent.disabled',
      targetKind: 'agent',
      targetLabel: 'Triage',
      details: { byAdmin: true },
    });
    expect((await written())[0]!.details).toEqual({ byAdmin: true });
  });

  it('swallows a failed write with a warning, never a throw', async () => {
    const store = db.store;
    registerDataStore({
      ...store,
      auditEvents: {
        ...store.auditEvents,
        record: async () => {
          throw new Error('db down mid-write');
        },
      },
    });
    expect(() => recordAuditEvent({ actorSubject: null, action: 'user.signed_in' })).not.toThrow();
    for (let attempt = 0; attempt < 100 && !jest.mocked(logger.warn).mock.calls.length; attempt++) {
      await pause();
    }
    expect(logger.warn).toHaveBeenCalled();
    expect(await store.auditEvents.listRecent(10)).toHaveLength(0);
  });
});
