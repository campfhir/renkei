/**
 * why: apps/web/playwright.config.ts runs this before each of the suite's
 * servers starts, so every run begins from the migrations and nothing an
 * earlier run left.
 *
 * example: `tsx scripts/e2e-database.ts <name>…` makes each named database
 * afresh from the migrated template on the test server
 * (src/testing/template.ts; `node scripts/test-db.mjs up` starts the server)
 * and prints its URL, one per line.
 *
 * invariant: names must start `renkei_e2e_`: the test-only routes answer on no
 * other database (src/store/e2e.ts).
 */

import { E2E_DATABASE_PREFIX } from '../src/store/e2e';
import { recreateFromTemplate } from '../src/testing/template';

async function main() {
  const names = process.argv.slice(2);
  if (names.length === 0) throw new Error('usage: e2e-database.ts <renkei_e2e_…>…');
  for (const name of names) {
    if (!name.startsWith(E2E_DATABASE_PREFIX)) {
      throw new Error(`${name}: the suite's databases are named ${E2E_DATABASE_PREFIX}…`);
    }
    console.log(await recreateFromTemplate(name));
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
