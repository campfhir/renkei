/**
 * A test's own Postgres database: a copy of the migrated template (about
 * 20 ms on the RAM-disk server), with the data store on it, dropped when
 * the test is done. A test therefore starts from the schema and the rows
 * the migrations seed, and nothing another test wrote, in this file or in
 * any other running beside it.
 */

import { randomBytes } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { DB } from '../db.types';
import { createPostgresDataStore } from '../store/postgres';
import { registerDataStore, resetDataStore } from '../store/registry';
import type { DataStore } from '../store/types';
import { connectAdmin, databaseUrl, ensureTemplate } from './template';

/** Rows by table, as a seed inserts them: column names as the database has them. */
export type SeedRows = Partial<Record<keyof DB & string, Record<string, unknown>[]>>;

export interface TestDatabase {
  /** The data store on this database (also the registered one, unless `register: false`). */
  readonly store: DataStore;
  /** The database's name, for a message. */
  readonly name: string;
  /**
   * Inserts rows as given, for state the application cannot write any
   * more (a legacy row from before a migration). Everything else is
   * created with the store's own methods. Objects and arrays bound for a
   * json or jsonb column are written as JSON.
   */
  seed(rows: SeedRows): Promise<void>;
  /** Closes the connections and drops the database. */
  dispose(): Promise<void>;
}

// One process's databases get distinct names without asking the server.
const RUN = `${process.pid.toString(36)}${randomBytes(3).toString('hex')}`;
let counter = 0;

export async function createTestDatabase(
  options: { register?: boolean } = {}
): Promise<TestDatabase> {
  const template = await ensureTemplate();
  const name = `renkei_t_${RUN}_${(counter++).toString(36)}`;
  const admin = await connectAdmin();
  try {
    await admin.query(`CREATE DATABASE ${name} TEMPLATE ${template} STRATEGY FILE_COPY`);
  } finally {
    await admin.end();
  }

  const pool = new Pool({ connectionString: databaseUrl(name), max: 4 });
  // An idle client the drop below disconnects must not crash the run.
  pool.on('error', () => undefined);
  const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
  const store = createPostgresDataStore(() => db);
  const register = options.register ?? true;
  if (register) registerDataStore(store);

  let jsonColumns: Promise<Map<string, Set<string>>> | null = null;
  const columnsOfJson = () =>
    (jsonColumns ??= pool
      .query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND data_type IN ('json', 'jsonb')`
      )
      .then(({ rows }) => {
        const byTable = new Map<string, Set<string>>();
        for (const { table_name, column_name } of rows) {
          const set = byTable.get(table_name) ?? new Set<string>();
          set.add(column_name);
          byTable.set(table_name, set);
        }
        return byTable;
      }));

  return {
    store,
    name,
    async seed(rows) {
      const json = await columnsOfJson();
      for (const [table, list] of Object.entries(rows)) {
        if (!list?.length) continue;
        const jsonHere = json.get(table) ?? new Set<string>();
        for (const row of list) {
          const columns = Object.keys(row);
          const values = columns.map((column) => {
            const value = row[column];
            return jsonHere.has(column) && value !== null && typeof value === 'object'
              ? JSON.stringify(value)
              : value;
          });
          const names = columns.map((column) => `"${column}"`).join(', ');
          const params = columns.map((_, i) => `$${i + 1}`).join(', ');
          await pool.query(`INSERT INTO "${table}" (${names}) VALUES (${params})`, values);
        }
      }
    },
    async dispose() {
      if (register) resetDataStore();
      await db.destroy();
      const admin = await connectAdmin();
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      } finally {
        await admin.end();
      }
    },
  };
}

/**
 * A fresh database for each test in the file (`per: 'test'`, the default)
 * or one for the whole file (`per: 'file'`, for a file whose tests use
 * their own ids and never read a whole table), registered as the data
 * store. Call it at the top of a describe block or the file.
 *
 *   const db = useTestDataStore();
 *   it('…', async () => { await db.store.agents.create(…) });
 */
export function useTestDataStore(options: { per?: 'test' | 'file' } = {}): {
  readonly store: DataStore;
  seed(rows: SeedRows): Promise<void>;
} {
  let current: TestDatabase | null = null;
  const per = options.per ?? 'test';
  const before = per === 'test' ? beforeEach : beforeAll;
  const after = per === 'test' ? afterEach : afterAll;

  before(async () => {
    current = await createTestDatabase();
  }, 30_000);
  after(async () => {
    const done = current;
    current = null;
    await done?.dispose();
  });

  const live = (): TestDatabase => {
    if (!current) throw new Error('useTestDataStore: the database exists only inside a test');
    return current;
  };
  return {
    get store() {
      return live().store;
    },
    seed: (rows) => live().seed(rows),
  };
}
