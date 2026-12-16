import { createTestDatabase, type TestDatabase } from '../testing';
import { describeDataStoreContract } from './contract';

let database: TestDatabase | null = null;

describeDataStoreContract(
  'postgres',
  async () => {
    database = await createTestDatabase({ register: false });
    // why: the database is dropped afterwards, so nothing need be removed
    // first.
    return { store: database.store, cleanup: async () => {} };
  },
  async () => {
    await database?.dispose();
    database = null;
  }
);
