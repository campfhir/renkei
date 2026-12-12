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

export interface SeedOptions {
  /** `objects` (the default): only objects and arrays are JSON values; `values`: every non-null one is. */
  json?: 'objects' | 'values';
}

export interface TestDatabase {
  /** The data store on this database (also the registered one, unless `register: false`). */
  readonly store: DataStore;
  /** The database's name, for a message. */
  readonly name: string;
  /**
   * Inserts rows as given, for state the application cannot write any
   * more (a legacy row from before a migration) and for a scenario's
   * fixture. Everything else is created with the store's own methods.
   * Tables go in parents first (whatever order `rows` names them in), a
   * column left undefined takes its default, and objects and arrays bound
   * for a json or jsonb column are written as JSON (a string there is
   * taken as JSON text). With `json: 'values'` every non-null value bound
   * for a JSON column is a JSON value, a string included, as the store
   * reads it back: how a scenario's fixture is written.
   */
  seed(rows: SeedRows, options?: SeedOptions): Promise<void>;
  /**
   * Removes the rows the migrations seeded (the organization's default
   * settings, the built-in CI blocks), so the test starts from empty tables.
   */
  empty(): Promise<void>;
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

  return {
    store,
    name,
    async seed(rows, options = {}) {
      const everyValue = options.json === 'values';
      const { parents, jsonColumns } = await catalogOf(template, pool);
      for (const table of insertionOrder(Object.keys(rows), parents)) {
        const list: Record<string, unknown>[] | undefined = Reflect.get(rows, table);
        if (!list?.length) continue;
        const jsonHere = jsonColumns.get(table) ?? new Set<string>();
        for (const row of list) {
          // A column left undefined takes its default, as if it were not named.
          const columns = Object.keys(row).filter((column) => row[column] !== undefined);
          const values = columns.map((column) => {
            const value = row[column];
            return jsonHere.has(column) &&
              value !== null &&
              (everyValue || typeof value === 'object')
              ? JSON.stringify(value)
              : value;
          });
          const names = columns.map((column) => `"${column}"`).join(', ');
          const params = columns.map((_, i) => `$${i + 1}`).join(', ');
          await pool.query(`INSERT INTO "${table}" (${names}) VALUES (${params})`, values);
        }
      }
    },
    async empty() {
      const { seeded } = await catalogOf(template, pool);
      if (seeded.length === 0) return;
      await pool.query(`TRUNCATE ${seeded.map((table) => `"${table}"`).join(', ')} CASCADE`);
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
  seed(rows: SeedRows, options?: SeedOptions): Promise<void>;
  empty(): Promise<void>;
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
    seed: (rows, seedOptions) => live().seed(rows, seedOptions),
    empty: () => live().empty(),
  };
}

/** What a seed needs to know of the schema: the same for every copy of one template. */
interface Catalog {
  /** For each table, the tables its foreign keys point at. */
  parents: Map<string, string[]>;
  /** For each table, its json and jsonb columns. */
  jsonColumns: Map<string, Set<string>>;
  /** The tables the migrations left rows in (their own bookkeeping aside). */
  seeded: string[];
}

const catalogs = new Map<string, Promise<Catalog>>();

/** The template's references and JSON columns, read once per process from a copy of it. */
function catalogOf(template: string, pool: Pool): Promise<Catalog> {
  let catalog = catalogs.get(template);
  if (!catalog) {
    catalog = readCatalog(pool);
    catalogs.set(template, catalog);
    // A failed read is not kept: the next seed asks again.
    catalog.catch(() => catalogs.delete(template));
  }
  return catalog;
}

async function readCatalog(pool: Pool): Promise<Catalog> {
  const references = await pool.query<{ child: string; parent: string }>(
    `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent
       FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE c.contype = 'f' AND n.nspname = 'public'`
  );
  const json = await pool.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type IN ('json', 'jsonb')`
  );
  const tables = await pool.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT IN ('kysely_migration', 'kysely_migration_lock')
      ORDER BY tablename`
  );
  const seeded = await pool.query<{ name: string }>(
    tables.rows
      .map(({ name }) => `SELECT '${name}' AS name WHERE EXISTS (SELECT 1 FROM "${name}")`)
      .join(' UNION ALL ')
  );
  const parents = new Map<string, string[]>();
  for (const { child, parent } of references.rows) {
    parents.set(child, [...(parents.get(child) ?? []), parent]);
  }
  const jsonColumns = new Map<string, Set<string>>();
  for (const { table_name, column_name } of json.rows) {
    const columns = jsonColumns.get(table_name) ?? new Set<string>();
    columns.add(column_name);
    jsonColumns.set(table_name, columns);
  }
  return { parents, jsonColumns, seeded: seeded.rows.map(({ name }) => name) };
}

/** Tables ordered so every parent comes before the tables that reference it. */
function insertionOrder(tables: string[], parents: Map<string, string[]>): string[] {
  const wanted = new Set(tables);
  const ordered: string[] = [];
  const placed = new Set<string>();
  const visiting = new Set<string>();
  const visit = (table: string) => {
    if (placed.has(table) || visiting.has(table)) return;
    visiting.add(table);
    for (const parent of parents.get(table) ?? []) {
      if (wanted.has(parent) && parent !== table) visit(parent);
    }
    visiting.delete(table);
    placed.add(table);
    ordered.push(table);
  };
  for (const table of tables) visit(table);
  return ordered;
}
