import type { Kysely } from 'kysely';
import type { DB } from '../db.types';
import type { TableRows } from './rows';

/**
 * invariant: each area of the data store lives in domains/<name>/ with
 *
 *   types.ts      the repository interface and its record types
 *   postgres.ts   the Kysely implementation
 *   scenarios.ts  scenarios: fixture + call, answers held to a snapshot
 *   index.ts      `defineDomain({ postgres })`
 *
 * and is registered once in domains/index.ts.
 */
export interface Domain<R> {
  postgres(db: () => Kysely<DB>): R;
}

export function defineDomain<R>(domain: Domain<R>): Domain<R> {
  return domain;
}

/**
 * invariant: the runner (scenarios/run.ts) seeds the rows into a database of
 * the scenario's own, runs `run` against the store on it, and holds the
 * normalized answer to a Jest snapshot written from Postgres. Whatever `run`
 * returns is compared: return the method's result, plus any reads that show
 * what a write did. A refusal the scenario wants is caught inside `run`; one
 * that escapes it fails the scenario.
 *
 * Determinism is the scenario's job: name ids and timestamps in the fixture
 * rather than leaving them to defaults, pass a fixed `now` to a method that
 * takes one, and leave out of the answer anything a default generated (a fresh
 * uuid, now()).
 */
export interface Scenario<S = unknown> {
  /**
   * invariant: `<domain key>.<method>`, e.g. `notifications.list`: what the
   * coverage test counts.
   */
  method: string;
  name: string;
  /** invariant: rows by table, inserted parents first (the testing package's `SeedRows`). */
  fixture?: TableRows;
  run(store: S): Promise<unknown>;
}
