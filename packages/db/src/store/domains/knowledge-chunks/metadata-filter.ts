/**
 * why: the `key:value` syntax and its parser are bored-logs', the same thing
 * the activity log search speaks, so anyone who has filtered logs here already
 * knows how to filter knowledge. Only the compilation is ours: logs match
 * against their attributes table, these against `knowledge_chunks.metadata`. It
 * lives here because the store's Postgres side is what runs it;
 * @renkei/knowledge re-exports it alongside `splitQuery`.
 *
 * why: the tree type is declared structurally rather than imported, so the
 * knowledge layer takes no dependency on a logging library for a three-member
 * union. The web app parses; this compiles.
 *
 * invariant: a bare word is not handled here. The parser turns bare words into
 * `$message` leaves and the caller lifts those out as the semantic query:
 * searching the vector is what a bare word means, and no SQL over metadata
 * would do that job.
 */

import { sql, type RawBuilder } from 'kysely';

export type MetadataFilterOperator = 'contains' | '=' | '>' | '>=' | '<' | '<=';

export interface MetadataFilterToken {
  key: string;
  operator: MetadataFilterOperator;
  value: string;
  negated?: boolean;
}

export type MetadataFilterExpr =
  | { type: 'and'; nodes: MetadataFilterExpr[] }
  | { type: 'or'; nodes: MetadataFilterExpr[] }
  | { type: 'filter'; filter: MetadataFilterToken };

/** vendor: the key bored-logs gives a bare, un-keyed word. */
export const FREE_TEXT_KEY = '$message';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * why: values are compared as text via `->>`, which works across the shapes
 * connectors write: a string compares directly, and an array (mail's `to`, its
 * `cc`) renders as its JSON text, so `to:evan` matches a recipient list without
 * a separate array path. When both sides look numeric the comparison is numeric
 * as well, so `version:>3` orders as a person expects rather than as strings
 * do.
 */
function leaf(token: MetadataFilterToken): RawBuilder<boolean> {
  // security: keys come from user input and cannot be parameterised as
  // identifiers, but they are not identifiers here: `->>` takes the key as a
  // value, so it parameterises like any other. No injection surface, no
  // escaping.
  const key = token.key;
  const value = token.value;

  let comparison: RawBuilder<boolean>;
  if (token.operator === 'contains') {
    comparison = sql<boolean>`metadata ->> ${key} ILIKE ${`%${escapeLike(value)}%`} ESCAPE '\\'`;
  } else if (token.operator === '=') {
    // why: case-insensitive on purpose. Nobody types "ENG-787" and means to
    // miss "eng-787", and every value here is a name or an id, not a password.
    comparison = sql<boolean>`lower(metadata ->> ${key}) = lower(${value})`;
  } else {
    const numeric = Number(value);
    const operator = sql.raw(token.operator);
    comparison = Number.isFinite(numeric)
      ? sql<boolean>`(
          CASE WHEN metadata ->> ${key} ~ '^-?[0-9]+(\\.[0-9]+)?$'
            THEN (metadata ->> ${key})::numeric ${operator} ${numeric}
            ELSE metadata ->> ${key} ${operator} ${value}
          END
        )`
      : sql<boolean>`metadata ->> ${key} ${operator} ${value}`;
  }

  // why: a negated filter must also match rows that lack the key entirely. "not
  // from Evan" is true of a document with no `from` at all, and the SQL NULL
  // from a missing key would otherwise silently exclude it.
  return token.negated
    ? sql<boolean>`(metadata ->> ${key} IS NULL OR NOT (${comparison}))`
    : comparison;
}

/**
 * invariant: null when the tree says nothing. A caller takes null as "no
 * metadata narrowing", which keeps the unfiltered query plan byte-identical to
 * what it was before this existed.
 */
export function compileMetadataFilter(
  expr: MetadataFilterExpr | null | undefined
): RawBuilder<boolean> | null {
  if (!expr) return null;

  if (expr.type === 'filter') {
    if (!expr.filter.key || expr.filter.key === FREE_TEXT_KEY) return null;
    return leaf(expr.filter);
  }

  const compiled = expr.nodes
    .map(compileMetadataFilter)
    .filter((node): node is RawBuilder<boolean> => node !== null);
  if (compiled.length === 0) return null;
  if (compiled.length === 1) return compiled[0];

  const joiner = expr.type === 'and' ? sql` AND ` : sql` OR `;
  return sql<boolean>`(${sql.join(compiled, joiner)})`;
}
