/**
 * The migrated template every test database is copied from.
 *
 * Its name carries a hash of the migration files, so a run builds it once
 * and every later run on the same server reuses it until a migration is
 * added or changed. Building is guarded by an advisory lock, because pnpm
 * runs the packages' Jest suites side by side and each one's workers ask
 * at once: the first builds, the rest wait and find it there.
 *
 * The migrations run in a child process (packages/db/scripts/migrate.ts
 * under tsx), as `pnpm migrate` runs them: they are ES modules loaded by
 * file URL, which Jest's CommonJS transform cannot import.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Client } from 'pg';
import { isMigrationFile } from '../migrations/migration-files';

/**
 * packages/db, found from the working directory up: Jest runs from a
 * package of the workspace and the browser suite from apps/web, under
 * CommonJS and ES modules alike, where neither __dirname nor
 * import.meta is there for both.
 */
function packageDir(): string {
  for (let dir = resolve(process.cwd()); ; dir = dirname(dir)) {
    const candidate = join(dir, 'packages', 'db');
    if (existsSync(join(candidate, 'src', 'migrations'))) return candidate;
    if (existsSync(join(dir, 'src', 'migrations', 'runner.ts'))) return dir;
    if (dirname(dir) === dir) throw new Error('packages/db was not found above ' + process.cwd());
  }
}

const PACKAGE_DIR = packageDir();
const MIGRATIONS_DIR = join(PACKAGE_DIR, 'src', 'migrations');
const LOCK_KEY = 0x72656e6b; // "renk": one template build at a time on the server

/** The server the tests use; `node scripts/test-db.mjs up` starts it. */
export function testServerUrl(): string {
  return (
    process.env.TEST_DATABASE_URL ??
    `postgres://renkei:renkei@127.0.0.1:${process.env.TEST_DATABASE_PORT ?? 54329}/postgres`
  );
}

/** The URL of one database on the test server. */
export function databaseUrl(name: string): string {
  const url = new URL(testServerUrl());
  url.pathname = `/${name}`;
  return url.toString();
}

/** The template's name for the migrations on disk now. */
export function templateName(): string {
  const hash = createHash('sha256');
  for (const file of readdirSync(MIGRATIONS_DIR).filter(isMigrationFile).sort()) {
    hash
      .update(file)
      .update('\0')
      .update(readFileSync(join(MIGRATIONS_DIR, file)))
      .update('\0');
  }
  return `renkei_tpl_${hash.digest('hex').slice(0, 12)}`;
}

export async function connectAdmin(): Promise<Client> {
  const client = new Client({ connectionString: testServerUrl() });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `The test database is not running at ${testServerUrl()}: start it with ` +
        '`node scripts/test-db.mjs up` (root `pnpm test` does this). ' +
        `(${error instanceof Error ? error.message : String(error)})`,
      { cause: error }
    );
  }
  return client;
}

async function exists(admin: Client, name: string): Promise<boolean> {
  const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  return (found.rowCount ?? 0) > 0;
}

let ensured: Promise<string> | null = null;

/** The template's name, built first if this server has none for these migrations. */
export function ensureTemplate(): Promise<string> {
  ensured ??= build().catch((error: unknown) => {
    ensured = null;
    throw error;
  });
  return ensured;
}

async function build(): Promise<string> {
  const name = templateName();
  const admin = await connectAdmin();
  try {
    if (await exists(admin, name)) return name;
    await admin.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    try {
      if (await exists(admin, name)) return name;
      const building = `${name}_build`;
      await admin.query(`DROP DATABASE IF EXISTS ${building} WITH (FORCE)`);
      // The collation the deployment's database uses.
      await admin.query(
        `CREATE DATABASE ${building} TEMPLATE template0 ` +
          `LOCALE_PROVIDER icu ICU_LOCALE 'en-US' LOCALE 'C.UTF-8'`
      );
      migrate(databaseUrl(building));
      await admin.query(`ALTER DATABASE ${building} RENAME TO ${name}`);
      await admin.query(`ALTER DATABASE ${name} IS_TEMPLATE true`);
      await dropOldTemplates(admin, name);
      return name;
    } finally {
      await admin.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
    }
  } finally {
    await admin.end();
  }
}

function migrate(url: string): void {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url };
  // The deployment's roles are not the tests' business.
  delete env.RENKEI_RUNTIME_DB_USER;
  delete env.RENKEI_SANDBOX_DB_USER;
  try {
    execFileSync(join(PACKAGE_DIR, 'node_modules', '.bin', 'tsx'), ['scripts/migrate.ts'], {
      cwd: PACKAGE_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const output =
      error && typeof error === 'object' && 'stderr' in error ? String(error.stderr) : '';
    const stdout =
      error && typeof error === 'object' && 'stdout' in error ? String(error.stdout) : '';
    throw new Error(`Migrating the test template failed:\n${stdout}\n${output}`, {
      cause: error,
    });
  }
}

/** Templates for older migrations, which nothing will copy again. */
async function dropOldTemplates(admin: Client, keep: string): Promise<void> {
  const old = await admin.query<{ datname: string }>(
    "SELECT datname FROM pg_database WHERE datname LIKE 'renkei\\_tpl\\_%' AND datname <> $1",
    [keep]
  );
  for (const { datname } of old.rows) {
    await admin.query(`ALTER DATABASE ${datname} IS_TEMPLATE false`).catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS ${datname}`).catch(() => undefined);
  }
}

/**
 * A database named `name`, made afresh from the template: dropped first if
 * it exists, connections and all. For a long-lived server's database (the
 * browser suite's, one per server: scripts/e2e-database.ts) rather than a
 * test's own, which createTestDatabase makes and drops.
 */
export async function recreateFromTemplate(name: string): Promise<string> {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`not a database name for a test: ${name}`);
  const template = await ensureTemplate();
  const admin = await connectAdmin();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name} TEMPLATE ${template} STRATEGY FILE_COPY`);
  } finally {
    await admin.end();
  }
  return databaseUrl(name);
}
