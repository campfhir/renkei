/**
 * The browser suite's own database. The test-only sign-in route
 * (apps/web/app/api/test/session) and the fake OAuth grants
 * (@renkei/provider-grants' fake-oauth.ts) answer only here: with
 * RENKEI_E2E=1 AND a DATABASE_URL naming a database whose name starts
 * `renkei_e2e_`, which the suite makes from the migrated template for each
 * of its servers (packages/db/scripts/e2e-database.ts) and nothing else is called. A
 * deployment that set the flag by mistake still names its own database
 * and gets neither.
 */

export const E2E_DATABASE_PREFIX = 'renkei_e2e_';

/** The database name a Postgres URL names, or null. */
function databaseName(url: string | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  return name || null;
}

export function e2eDatabaseActive(): boolean {
  if (process.env.RENKEI_E2E !== '1') return false;
  return databaseName(process.env.DATABASE_URL)?.startsWith(E2E_DATABASE_PREFIX) ?? false;
}
