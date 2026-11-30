/**
 * DAX queries against a semantic model, as the person.
 *
 * Power BI has two calls for this and they differ in what they accept:
 *
 * - `executeDaxQueries` answers in Apache Arrow (one stream per EVALUATE,
 *   LZ4-compressed batches). It takes the INFO functions — the only way to
 *   list a model's measures over REST — and a row limit, but not every
 *   model supports it. A query error is a 200 whose stream's schema says
 *   `IsError`.
 * - `executeQueries` answers JSON: one table per query, no INFO functions,
 *   100,000 rows at most.
 *
 * `runDax` asks the first and, when Power BI will not run it that way,
 * the second. Both come back as the same tables.
 */

import {
  CompressionType,
  DataType,
  RecordBatchReader,
  compressionRegistry,
  type Field,
} from 'apache-arrow';
import { lz4 } from './lz4';
import { asRecord, isRecord } from '@renkei/guards';
import {
  LONG_REQUEST_TIMEOUT_MS,
  powerbiBytes,
  powerbiReason,
  powerbiRequest,
  type PowerBiFailure,
  type PowerBiFetch,
} from './api';

export type DaxValue = string | number | boolean | null;

export interface DaxTable {
  columns: string[];
  rows: DaxValue[][];
}

export type DaxOutcome =
  { ok: true; tables: DaxTable[]; truncated: boolean; via: 'arrow' | 'json' } | PowerBiFailure;

/** The most an Arrow answer may weigh before it is refused. */
const MAX_ARROW_BYTES = 32 * 1024 * 1024;

let lz4Registered = false;
function registerLz4(): void {
  if (lz4Registered) return;
  compressionRegistry.set(CompressionType.LZ4_FRAME, {
    encode: (data: Uint8Array) => lz4.compress(data),
    decode: (data: Uint8Array) => lz4.decompress(data),
  });
  lz4Registered = true;
}

/** A decimal's unscaled digits with its point put back. */
function scaled(digits: string, scale: number): string {
  if (scale <= 0) return digits;
  const negative = digits.startsWith('-');
  const body = (negative ? digits.slice(1) : digits).padStart(scale + 1, '0');
  const whole = body.slice(0, body.length - scale);
  const fraction = body.slice(body.length - scale).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** One Arrow cell as a value a reader (and JSON) can hold. */
function cellOf(value: unknown, field: Field): DaxValue {
  if (value === null || value === undefined) return null;
  const type = field.type;
  if (DataType.isDecimal(type)) {
    const text = scaled(String(value), type.scale);
    const number = Number(text);
    return Number.isSafeInteger(number) || text.length <= 15 ? number : text;
  }
  if (DataType.isTimestamp(type) || DataType.isDate(type)) {
    const date = value instanceof Date ? value : new Date(Number(value));
    if (Number.isNaN(date.getTime())) return String(value);
    const iso = date.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.replace('.000Z', 'Z');
  }
  if (typeof value === 'bigint') {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : value.toString();
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return String(value);
}

/**
 * An `executeDaxQueries` body: its tables, or the query's error. Rows
 * past `maxRows` in a table are dropped and reported as `truncated`.
 */
export function readArrowAnswer(
  bytes: Uint8Array,
  maxRows: number
): { ok: true; tables: DaxTable[]; truncated: boolean } | { ok: false; error: string } {
  registerLz4();
  const tables: DaxTable[] = [];
  let truncated = false;
  try {
    for (const reader of RecordBatchReader.readAll(bytes)) {
      const batches = [...reader];
      const schema = reader.schema;
      if (schema.metadata.get('IsError') === 'true') {
        const first = batches[0]?.get(0)?.toJSON() ?? {};
        const said =
          schema.metadata.get('FaultString') ||
          String(first.ErrorDescription ?? first.ErrorMessage ?? '');
        return { ok: false, error: said.trim() || 'Power BI reported a query error.' };
      }
      const fields = schema.fields;
      const rows: DaxValue[][] = [];
      for (const batch of batches) {
        for (let index = 0; index < batch.numRows; index += 1) {
          if (rows.length >= maxRows) {
            truncated = true;
            break;
          }
          const row = batch.get(index);
          rows.push(fields.map((field) => cellOf(row?.[field.name], field)));
        }
      }
      tables.push({ columns: fields.map((field) => field.name), rows });
    }
  } catch (error) {
    return {
      ok: false,
      error: `Power BI's answer could not be read as Arrow: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return { ok: true, tables, truncated };
}

function jsonCell(value: unknown): DaxValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return JSON.stringify(value);
}

/** An `executeQueries` body: its one table, or the query's error. */
export function readJsonAnswer(
  body: Record<string, unknown>,
  maxRows: number
): { ok: true; tables: DaxTable[]; truncated: boolean } | { ok: false; error: string } {
  const result = Array.isArray(body.results) ? asRecord(body.results[0]) : {};
  const table = Array.isArray(result.tables) ? asRecord(result.tables[0]) : {};
  // More rows than allowed is a 200 with an error beside the rows it kept.
  const failure = [body.error, result.error, table.error].find(isRecord);
  const records = Array.isArray(table.rows) ? table.rows.filter(isRecord) : [];
  if (failure && records.length === 0) {
    const reason = powerbiReason({ error: failure });
    return {
      ok: false,
      error: reason.message || reason.code || 'Power BI reported a query error.',
    };
  }
  const columns: string[] = [];
  for (const record of records) {
    for (const name of Object.keys(record)) if (!columns.includes(name)) columns.push(name);
  }
  const kept = records.slice(0, maxRows);
  return {
    ok: true,
    tables: [
      { columns, rows: kept.map((record) => columns.map((name) => jsonCell(record[name]))) },
    ],
    truncated: records.length > maxRows || Boolean(failure),
  };
}

/** Whether another way of asking could still pass after this refusal. */
function worthTheOtherCall(failure: PowerBiFailure): boolean {
  if (failure.code === 'Refused' || failure.code === 'Timeout' || failure.code === 'Unreachable') {
    return false;
  }
  return failure.status !== 401 && failure.status !== 429;
}

/**
 * One DAX query against a semantic model, at most `maxRows` rows per table.
 * `datasetPath` is the model's own path: `/groups/{workspace}/datasets/{id}`,
 * or `/datasets/{id}` for one in My workspace.
 */
export async function runDax(
  fetcher: PowerBiFetch,
  base: string,
  datasetPath: string,
  query: string,
  maxRows: number
): Promise<DaxOutcome> {
  const dataset = datasetPath;
  const arrow = await powerbiBytes(fetcher, base, 'POST', `${dataset}/executeDaxQueries`, {
    // One more than wanted, so a cut-off answer is known to be one.
    body: { query, resultSetRowCountLimit: maxRows + 1 },
    accept: 'application/vnd.apache.arrow.stream',
    maxBytes: MAX_ARROW_BYTES,
  });
  if (arrow.ok) {
    const read = readArrowAnswer(arrow.bytes, maxRows);
    return read.ok
      ? { ...read, via: 'arrow' }
      : { ok: false, status: 400, code: 'QueryError', error: read.error };
  }
  if (!worthTheOtherCall(arrow)) return arrow;

  const json = await powerbiRequest(
    fetcher,
    base,
    'POST',
    `${dataset}/executeQueries`,
    { queries: [{ query }], serializerSettings: { includeNulls: true } },
    LONG_REQUEST_TIMEOUT_MS
  );
  if (!json.ok) return json;
  const read = readJsonAnswer(json.body, maxRows);
  return read.ok
    ? { ...read, via: 'json' }
    : { ok: false, status: 400, code: 'QueryError', error: read.error };
}

/**
 * A query's column names as a person reads them: `Sales[Region]` is
 * "Region" and `[Total]` is "Total". Where two columns would then share a
 * name (a Region in each of two tables), both keep the name Power BI gave.
 */
export function daxColumnLabels(columns: readonly string[]): string[] {
  // Read by position, not by pattern: a name is whatever a query calls it.
  const short = columns.map((name) => {
    const trimmed = name.trim();
    const open = trimmed.lastIndexOf('[');
    if (open === -1 || !trimmed.endsWith(']')) return trimmed;
    return trimmed.slice(open + 1, -1).trim();
  });
  return short.map((label, index) => {
    const shared = short.some((other, at) => at !== index && other === label);
    return label === '' || shared ? columns[index] : label;
  });
}

/** A table as text a model reads: a header row, then a row per line. */
export function daxTableText(table: DaxTable): string {
  if (table.columns.length === 0) return '(no columns)';
  const cell = (value: DaxValue) =>
    value === null
      ? ''
      : String(value)
          // The backslash first, so one already in the value is not read as an escape.
          .replace(/\\/g, '\\\\')
          .replace(/\|/g, '\\|')
          .replace(/\r?\n/g, ' ');
  return [
    `| ${table.columns.map(cell).join(' | ')} |`,
    `| ${table.columns.map(() => '---').join(' | ')} |`,
    ...table.rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');
}
