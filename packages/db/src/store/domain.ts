import type { Kysely } from 'kysely';
import type { DB } from '../db.types';
import type { TableRows } from './rows';

/**
 * One area of the data store: its repository over Postgres (Kysely,
 * resolved per call). Each lives in domains/<name>/ with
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
 * One case of a repository method: rows to start from and a call to make.
 * The runner (scenarios/run.ts) seeds the rows into a database of the
 * scenario's own, runs `run` against the store on it, and holds the
 * normalized answer to a Jest snapshot written from Postgres. Whatever
 * `run` returns is compared — return the method's result, plus any reads
 * that show what a write did. A refusal the scenario wants is caught
 * inside `run`; one that escapes it fails the scenario.
 *
 * Determinism is the scenario's job: name ids and timestamps in the
 * fixture rather than leaving them to defaults, and leave out of the
 * answer anything a default generated (a fresh uuid, now()).
 */
export interface Scenario<S = unknown> {
  /** `<domain key>.<method>`, e.g. `notifications.list`: what the coverage test counts. */
  method: string;
  name: string;
  /** Rows by table, inserted parents first (the testing package's `SeedRows`). */
  fixture?: TableRows;
  /**
   * The fixture sits relative to the moment the scenario runs and the
   * method reads the clock (NOW(), CURRENT_DATE: today's buckets, a window
   * in a zone), so the answer changes with the day and hour and no
   * snapshot can hold it. Such a scenario must still answer without
   * throwing, and alike on two databases.
   */
  relativeToNow?: true;
  run(store: S): Promise<unknown>;
}
