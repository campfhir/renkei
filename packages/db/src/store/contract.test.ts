/**
 * The data-store contract (contract.ts) against a database of this file's
 * own, copied from the migrated template.
 */

import { createTestDatabase, type TestDatabase } from '../testing';
import { describeDataStoreContract } from './contract';

let database: TestDatabase | null = null;

describeDataStoreContract(
  'postgres',
  async () => {
    database = await createTestDatabase({ register: false });
    // The database is dropped afterwards, so nothing need be removed first.
    return { store: database.store, cleanup: async () => {} };
  },
  async () => {
    await database?.dispose();
    database = null;
  }
);
