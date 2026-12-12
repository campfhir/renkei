/**
 * The point of the version is that it is DERIVED — a new connector must move
 * it without anyone editing a list. These pin the behaviours the route
 * depends on: the newest timestamp among the rows that shape the surface,
 * a constant when there are none, and a database failure reusing the cache
 * rather than thrashing it.
 */
import { registerDataStore } from '@renkei/db';
import { fakeDataStore, useTestDataStore } from '@renkei/db/testing';
import { toolSurfaceVersion } from './surface-version';

const db = useTestDataStore();

// The migrations write settings rows (196 locks the high-risk tools) when
// the database is made, so the rows these tests write are dated after them.

describe('toolSurfaceVersion', () => {
  it('returns the newest timestamp it found', async () => {
    await db.seed({
      settings: [{ key: 'a', value: 1, updated_at: new Date('2099-08-28T23:43:06.647Z') }],
      identities: [
        { subject: 's1', email: 's1@x.test', updated_at: new Date('2099-08-01T00:00:00Z') },
      ],
    });
    await expect(toolSurfaceVersion('s1')).resolves.toBe('20990828234306.647000+0');
  });

  it('moves when one of the caller’s own rows changes, and ignores someone else’s', async () => {
    await db.seed({
      identities: [
        { subject: 's1', email: 's1@x.test', updated_at: new Date('2099-08-01T00:00:00Z') },
        { subject: 's2', email: 's2@x.test', updated_at: new Date('2099-09-01T00:00:00Z') },
      ],
    });
    await expect(toolSurfaceVersion('s1')).resolves.toBe('20990801000000.000000+0');
  });

  it('is a constant when nothing has a timestamp yet', async () => {
    // A migrated database always has the settings rows above, so the store
    // answering that it found none is given here.
    registerDataStore(fakeDataStore({ toolSurface: { version: async () => null } }));
    await expect(toolSurfaceVersion('s1')).resolves.toBe('empty');
  });

  it('returns a CONSTANT on failure, so an outage cannot thrash the cache', async () => {
    registerDataStore({
      ...db.store,
      toolSurface: {
        version: async () => {
          throw new Error('connection reset');
        },
      },
    });
    // A timestamp here would mint a new key per request and fill the cache
    // with single-use handlers; a constant means "reuse what is cached".
    await expect(toolSurfaceVersion('s1')).resolves.toBe('unknown');
    await expect(toolSurfaceVersion('s1')).resolves.toBe('unknown');
  });
});
