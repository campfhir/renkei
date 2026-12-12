import { getDatabase } from '../client';
import { createPostgresDataStore } from './postgres';
import type { DataStore } from './types';

/**
 * Which data store this process uses. Postgres on DATABASE_URL unless
 * something registered another — a sandbox registers the remote store
 * (remote.ts), and tests register a database of their own
 * (@renkei/db/testing).
 *
 * Anchored on globalThis for the same reason client.ts's pool is: Next
 * evaluates this module once per compilation graph (instrumentation, the
 * routes, the pages), and the store instrumentation registered has to be
 * the one every page reads.
 */
interface StoreState {
  store: DataStore | null;
}

// eslint-disable-next-line @typescript-eslint/consistent-type-assertions
const globalForStore = globalThis as unknown as { __renkeiDataStoreState?: StoreState };
const state: StoreState = (globalForStore.__renkeiDataStoreState ??= { store: null });

export function registerDataStore(store: DataStore): void {
  state.store = store;
}

/** Which kind of store something registered, when something has; null before any is in use. */
export function registeredDataStoreKind(): DataStore['kind'] | null {
  return state.store?.kind ?? null;
}

export function getDataStore(): DataStore {
  if (state.store) return state.store;
  state.store = createPostgresDataStore(() => {
    const db = getDatabase();
    // Rejects the call that needed it, as a failed query would.
    if (!db.ok) throw new Error(db.err.message ? `${db.err.type}: ${db.err.message}` : db.err.type);
    return db.val;
  });
  return state.store;
}

/** Test hook: forget the registered store, so the next read builds the default again. */
export function resetDataStore(): void {
  state.store = null;
}
