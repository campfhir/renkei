import type { Selectable } from 'kysely';
import type { DB, JsonValue } from '../db.types';

/**
 * Table rows as the store's Postgres side reads them back (snake_case
 * columns, Dates for timestamps, strings for int8 and numeric, parsed
 * JSON): what record helpers map from and what scenario fixtures write.
 */

export type TableName = keyof DB & string;
export type Row<T extends TableName> = Selectable<DB[T]>;
/** A fixture row: whichever columns the test reads back. */
export type NewRow<T extends TableName> = Partial<Row<T>>;
/** Fixture rows by table, typed per table (a `SeedRows` the testing package inserts). */
export type TableRows = { [T in TableName]?: NewRow<T>[] };

/** A JSON column's value as Postgres hands it back: the value's JSON round trip. */
export function toJson(value: unknown): JsonValue {
  const parsed: JsonValue = JSON.parse(JSON.stringify(value ?? null));
  return parsed;
}
