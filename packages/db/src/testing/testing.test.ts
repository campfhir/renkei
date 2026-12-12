/**
 * The tests' own databases: each test starts from the migrated schema and
 * sees nothing another test wrote; a seed writes rows as given; a fake
 * answers only what it was given and names the method it was not.
 */

import { getDataStore } from '../store/registry';
import { createTestDatabase, fakeDataStore, useTestDataStore } from '.';

const SUBJECT = 'testing-helpers@example.com';

describe('a database for each test', () => {
  const db = useTestDataStore();

  it('is the registered data store, on Postgres', () => {
    expect(getDataStore()).toBe(db.store);
    expect(db.store.kind).toBe('postgres');
  });

  it('keeps what a test writes', async () => {
    await db.store.userPreferences.set(SUBJECT, 'theme', 'dark');
    expect(await db.store.userPreferences.get(SUBJECT, 'theme')).toBe('dark');
  });

  it('starts the next test without it', async () => {
    expect(await db.store.userPreferences.listBySubject(SUBJECT)).toEqual([]);
  });
});

describe('a seed', () => {
  const db = useTestDataStore();

  it('writes rows as given, objects in a json column as JSON', async () => {
    await db.seed({
      user_preferences: [
        { subject: SUBJECT, key: 'layout', value: { theme: 'dark' } },
        { subject: SUBJECT, key: 'pins', value: ['a', 'b'] },
      ],
    });
    expect(await db.store.userPreferences.get(SUBJECT, 'layout')).toEqual({ theme: 'dark' });
    expect(await db.store.userPreferences.get(SUBJECT, 'pins')).toEqual(['a', 'b']);
  });
});

describe('two databases at once', () => {
  it('see nothing of each other', async () => {
    const one = await createTestDatabase({ register: false });
    const two = await createTestDatabase({ register: false });
    try {
      await one.store.userPreferences.set(SUBJECT, 'theme', 'light');
      expect(await two.store.userPreferences.get(SUBJECT, 'theme')).toBeUndefined();
    } finally {
      await Promise.all([one.dispose(), two.dispose()]);
    }
  });
});

describe('a fake data store', () => {
  it('answers what it was given', async () => {
    const store = fakeDataStore({ userPreferences: { get: async () => 'dark' } });
    expect(await store.userPreferences.get(SUBJECT, 'theme')).toBe('dark');
  });

  it('refuses a method it was not given, by name', () => {
    const store = fakeDataStore();
    expect(() => store.agents.find('x')).toThrow(
      'fakeDataStore: agents.find() was called, but this test gave it no answer'
    );
  });
});
