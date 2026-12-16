/**
 * why: everything here is pure and dependency-free so it can run in the
 * worker (which forwards the requests), the web app's tools (which phrase
 * them), and client components alike, and be tested without a server.
 */

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export function isHttpMethod(value: unknown): value is HttpMethod {
  return value === 'GET' || value === 'POST' || value === 'PATCH' || value === 'DELETE';
}

/**
 * security: HTTPS is required unless the operator has explicitly recorded
 * `allowInsecureHttp`. ADManager Plus's own docs default to plain
 * `http://<host>:8080`, but an authtoken is as sensitive as a Mirth
 * password, so sending one over plaintext must be a decision, not a
 * default. Credentials, query strings and fragments in the URL are refused.
 *
 * invariant: the result is origin + path with no trailing slash.
 */
export function parseBaseUrl(value: unknown, allowInsecureHttp: boolean): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && !(allowInsecureHttp && url.protocol === 'http:')) return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  // why: operators often paste the API root itself. The version segment is
  // added per request, so a trailing /api is stripped here rather than
  // ending up at /api/api/v2/...
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api$/, '');
  return url.origin + path;
}

/**
 * security: the one path filter between a caller and the ADManager Plus
 * server. A path never climbs, never holds a second URL and never a query
 * string: query parameters travel separately so they are encoded exactly
 * once.
 *
 * vendor: several of ADManager Plus's write operations live on the legacy
 * query-param-driven API (`/RestAPI/UnlockUser`, `/RestAPI/ResetPwd`,
 * `/RestAPI/CreateUser`, `/RestAPI/ModifyUser`), beside the newer JSON API
 * (`/api/v2/users`).
 */
export function validApiPath(path: string): boolean {
  if (typeof path !== 'string' || (!path.startsWith('/api/') && !path.startsWith('/RestAPI/'))) {
    return false;
  }
  if (path.length > 2048) return false;
  if (path.includes('..') || path.includes('://') || path.startsWith('//')) return false;
  if (path.includes('?') || path.includes('#')) return false;
  for (const char of path) {
    const code = char.charCodeAt(0);
    if (code < 0x21 || code === 0x7f) return false;
  }
  return true;
}

/**
 * vendor: a clause is `(COLUMN op (value))`. Every confirmed-working call
 * against a real server wraps the whole clause in parentheses, single or
 * not, and the value in its own, unquoted. Renkei's original quoted form
 * (`(COLUMN op "value")`, modeled on the vendor's general REST API doc
 * rather than a confirmed caller) is accepted syntactically but evaluated
 * literally, so a filter for `"jdoe"`, quotes included, never matches a
 * real `jdoe` and silently returns zero rows instead of erroring. That was
 * why every filtered lookup and search against a real server came back
 * empty.
 *
 * why: a value's own `(` or `)` would close or reopen the value's parens.
 * There is no confirmed escape for a literal paren in this dialect, so
 * they are stripped rather than guessed at: none of the identifiers this
 * is used for (logon names, emails, group names, search text) legitimately
 * need one.
 */
export function filterClause(
  column: string,
  op: 'eq' | 'ne' | 'co' | 'sw' | 'ew',
  value: string
): string {
  const safe = value.replace(/[()]/g, '');
  return `(${column} ${op} (${safe}))`;
}

/**
 * why: callers pass clauses already wrapped by `filterClause`. Wrapping
 * again here would double-wrap every clause for no benefit.
 */
export function combineFilters(clauses: readonly string[], join: 'and' | 'or' = 'and'): string {
  const nonEmpty = clauses.filter((clause) => clause.trim().length > 0);
  if (nonEmpty.length === 0) return '';
  return nonEmpty.join(` ${join} `);
}
