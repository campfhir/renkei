/**
 * @renkei/db — the single Postgres instance, shared by every process.
 *
 * Exposes the data store (getDataStore), the generated schema types and
 * the migration status. The connection itself never leaves this package:
 * the web app, the workers, their scripts and their tests read and write
 * through the store, so connection handling, SQL and schema knowledge live
 * in exactly one place.
 */

export {
  describeActor,
  describeAccountActor,
  describeAgent,
  actorFrom,
  actorFields,
  agentFields,
  actorAttrs,
  agentAttrs,
  agentAttrsFor,
  forgetActor,
  forgetAgent,
  resetActorCache,
  type Actor,
  type ActorFields,
  type AgentActor,
  type AgentFields,
} from './actors';
export type * from './db.types';
// The data store: the seam pages and routes read through instead of
// querying directly, with a Postgres and an in-memory implementation held
// to one contract (store/types.ts says which areas are behind it).
export {
  getDataStore,
  getMemoryDataStore,
  registerDataStore,
  resetDataStore,
} from './store/registry';
export { MEMORY_DATA_STORE, memoryDataStoreRequested } from './store/selection';
// A store with no database behind it, for a sandbox: its calls go to the
// orchestrator, which runs the ones a sandbox may make (store/remote.ts).
export {
  createHttpStoreTransport,
  createRemoteDataStore,
  decodeWire,
  dispatchStoreCall,
  encodeWire,
  RemoteStoreError,
  SANDBOX_STORE_POLICY,
  StoreCallRefused,
  type StoreCaller,
  type StorePolicy,
  type StoreCall,
  type StoreTransport,
} from './store/remote';
export { createMemoryDataStore, type MemoryDataStore, type MemorySeed } from './store/memory';
export type { QueueSignal } from './store/memory/signals';
export {
  MemoryTables,
  MemoryStoreError,
  toJson,
  type Row,
  type NewRow,
  type TableName,
  type TableRows,
} from './store/memory/tables';
export { compareAsc, orderBy, like, page } from './store/memory/order';
// The knowledge search's metadata filter, compiled by the store's Postgres
// side and re-exported by @renkei/knowledge beside its query splitter.
export {
  compileMetadataFilter,
  metadataMatches,
  FREE_TEXT_KEY,
} from './store/domains/knowledge-chunks/metadata-filter';
export type * from './store/types';
// What a message dead-lettered by a claim (its final lease expired) says
// as its last error; the in-memory queue adapter writes the same words.
export { LEASE_EXPIRED_ERROR } from './store/domains/queues/types';
export { PR_MAX_FAILURE_WAKES, PR_WATCH_WINDOW_MS } from './store/domains/code-projects/types';
// The migration runner is deliberately NOT re-exported here: it touches fs,
// path and process.cwd, which poisons this barrel for Next's edge-runtime
// analysis. The migrate CLI imports ./migrations/runner directly.
export { getMigrationStatus, EXPECTED_MIGRATIONS, MIGRATION_COMMAND } from './migrations/status';
// How long the configuration caches above the store hold a read.
export { configCacheTtlMs } from './config-cache';
// Boot and shutdown without the handle: the log table's adapter over this
// package's own connection, the boot-time reachability check, the close.
export {
  createLogAdapter,
  checkDataStore,
  closeDataStore,
  migrateLogTables,
  type LogAdapterOptions,
  type LogTableMigrator,
} from './platform';
