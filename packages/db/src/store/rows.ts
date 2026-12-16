import type { Selectable } from 'kysely';
import type { DB, JsonValue } from '../db.types';

/**
 * invariant: table rows are as the store's Postgres side reads them back:
 * snake_case columns, Dates for timestamps, strings for int8 and numeric,
 * parsed JSON.
 */

export type TableName = keyof DB & string;
export type Row<T extends TableName> = Selectable<DB[T]>;

export type NewRow<T extends TableName> = Partial<Row<T>>;

export type TableRows = { [T in TableName]?: NewRow<T>[] };

/** vendor: Postgres hands a JSON column back as the value's JSON round trip. */
export function toJson(value: unknown): JsonValue {
  const parsed: JsonValue = JSON.parse(JSON.stringify(value ?? null));
  return parsed;
}
