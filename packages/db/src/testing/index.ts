/** invariant: imported by tests only; nothing in an app's runtime reaches it. */

export {
  createTestDatabase,
  useTestDataStore,
  type SeedOptions,
  type SeedRows,
  type TestDatabase,
} from './database';
export { fakeDataStore, type FakeRepositories } from './fake';
