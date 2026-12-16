/**
 * invariant: every tool that composes a query from arguments builds it
 * here, and the one tool that takes the model's own SOQL
 * (`salesforce_query`) runs only a single SELECT bounded by a LIMIT.
 *
 * security: the REST query resource only runs SELECTs, so this is not what
 * stops a write. It keeps an argument from changing the shape of a query a
 * tool meant to run (a name containing `' OR Name != '`), and keeps an
 * unbounded query from spending the org's API budget.
 */

export function soqlString(value: string): string {
  const escaped = value.replace(/[\\'"\n\r\t\f\b]/g, (ch) => {
    switch (ch) {
      case '\n':
        return '\\n';
      case '\r':
        return '\\r';
      case '\t':
        return '\\t';
      case '\f':
        return '\\f';
      case '\b':
        return '\\b';
      default:
        return `\\${ch}`;
    }
  });
  return `'${escaped}'`;
}

/**
 * why: LIKE's own wildcards (`%`, `_`) are escaped too, so a name with an
 * underscore matches itself rather than any character.
 */
export function soqlContains(value: string): string {
  // why: the literal is escaped first, then the wildcards. The other order would
  // have the literal escaping double the wildcards' backslashes.
  const inner = soqlString(value)
    .slice(1, -1)
    .replace(/[%_]/g, (ch) => `\\${ch}`);
  return `'%${inner}%'`;
}

/** example: an API name, or a dotted relationship path (`Account.Owner.Name`). */
export function isSoqlIdentifier(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*){0,5}$/.test(value);
}

export interface CheckedQuery {
  query: string;
  /** invariant: true when `checkSelectQuery` appended the LIMIT. */
  limited: boolean;
}

/**
 * invariant: for `checkSelectQuery`, top level means outside parentheses
 * and string literals, so a LIMIT inside a subquery or a quoted 'LIMIT'
 * does not count.
 */
/** why: a loop, not /;+\s*$/, which backtracks on long runs. */
function withoutTrailingSemicolons(query: string): string {
  let end = query.length;
  while (end > 0 && (query.charAt(end - 1) === ';' || /\s/.test(query.charAt(end - 1)))) end -= 1;
  return query.slice(0, end);
}

export function checkSelectQuery(
  input: string,
  defaultLimit: number
): { ok: true; value: CheckedQuery } | { ok: false; error: string } {
  const query = withoutTrailingSemicolons(input.trim());
  if (!/^select\s/i.test(query)) {
    return { ok: false, error: 'Only a SOQL SELECT query can be run.' };
  }
  const top = topLevelText(query);
  if (top === null) {
    return { ok: false, error: 'The query has an unterminated string or unbalanced parentheses.' };
  }
  if (top.includes(';')) {
    return { ok: false, error: 'Run one query at a time (no semicolons).' };
  }
  if (/\blimit\s+\d+/i.test(top)) return { ok: true, value: { query, limited: false } };
  return { ok: true, value: { query: `${query} LIMIT ${defaultLimit}`, limited: true } };
}

/** invariant: null when a string literal or a parenthesis does not close. */
function topLevelText(query: string): string | null {
  let depth = 0;
  let inString = false;
  let out = '';
  for (let i = 0; i < query.length; i += 1) {
    const ch = query.charAt(i);
    if (inString) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === "'") {
        inString = false;
      }
      out += ' ';
      continue;
    }
    if (ch === "'") {
      inString = true;
      out += ' ';
    } else if (ch === '(') {
      depth += 1;
      out += ' ';
    } else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return null;
      out += ' ';
    } else {
      out += depth === 0 ? ch : ' ';
    }
  }
  return inString || depth !== 0 ? null : out;
}
