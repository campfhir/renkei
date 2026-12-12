/**
 * Test support for the data store (`@renkei/db/testing`): a Postgres
 * database of the test's own, or a fake answering only what the test
 * gives it. Imported by tests only; nothing in an app's runtime reaches it.
 */

export {
  createTestDatabase,
  useTestDataStore,
  type SeedOptions,
  type SeedRows,
  type TestDatabase,
} from './database';
export { fakeDataStore, type FakeRepositories } from './fake';
