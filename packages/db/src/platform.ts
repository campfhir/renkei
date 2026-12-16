/**
 * why: every caller used to hold the Kysely handle for three things alone: the
 * log table's adapter, a boot-time "is there a data store to reach", and the
 * close at shutdown. They live here so no caller ever does.
 */

import type { PostgresAdapter, PostgresAdapterOptions } from '@campfhir/bored-logs/adapters/psql';
import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { closeDatabase, getDatabase } from './client';
import { registeredDataStoreKind } from './store/registry';

/** why: this package supplies the connection. */
export type LogAdapterOptions = Omit<PostgresAdapterOptions, 'db'>;

/**
 * invariant: DB_INIT_ERROR when there is no database to write to (no
 * DATABASE_URL).
 *
 * why: the adapter module is loaded on demand so this barrel stays free of it
 * for edge bundles.
 */
export async function createLogAdapter(
  options: LogAdapterOptions
): Promise<Result<PostgresAdapter, 'DB_INIT_ERROR'>> {
  const db = getDatabase();
  if (!db.ok) return db;
  const { PostgresAdapter: Adapter } = await import('@campfhir/bored-logs/adapters/psql');
  return ok(new Adapter({ ...options, db: db.val }));
}

/** why: the two calls of the log adapter that bringing its tables current needs. */
export type LogTableMigrator = Pick<PostgresAdapter, 'migrate' | 'migrationStatus'>;

/**
 * vendor: `adapter.migrate()` is "idempotent" (CREATE ... IF NOT EXISTS), but
 * Postgres takes a SHARE lock on the table before it learns an index already
 * exists, and SHARE waits for every open INSERT into `logs` and `log_attr`
 * (every other process's log flush, a purge's long DELETE) and then holds up
 * the inserts queued behind it.
 *
 * why: with a whole stack restarting at once that took minutes, and the web
 * server serves nothing until its boot finishes. So the catalogs are read first
 * (no table locks) and the DDL runs only when something is actually missing,
 * which after the first boot of a bored-logs upgrade is never. The tables
 * themselves are created by the schema migrations (006-bored-logs-schema).
 *
 * invariant: answers whether it ran the DDL.
 */
export async function migrateLogTables(adapter: LogTableMigrator): Promise<boolean> {
  const status = await adapter.migrationStatus();
  if (status.every((migration) => migration.applied)) return false;
  await adapter.migrate();
  return true;
}

/**
 * invariant: answers without touching the store: Postgres when a connection is
 * configured, a remote store always. A configured database that is down still
 * passes: the first query reports it, and the loops back off and retry.
 */
export function checkDataStore(): Result<void, 'DB_INIT_ERROR'> {
  // why: a process whose store is elsewhere (a sandbox: store/remote.ts) has no
  // database to open, and must not be asked for a DATABASE_URL.
  if (registeredDataStoreKind() === 'remote') return ok();
  const db = getDatabase();
  return db.ok ? ok() : db;
}

export async function closeDataStore(): Promise<void> {
  await closeDatabase();
}
