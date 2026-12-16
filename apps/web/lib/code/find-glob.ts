/**
 * why: glob syntax is stripped from the composer's `@` query, because a
 * bracket or a star in what somebody typed is a character they want, not a
 * pattern.
 *
 * vendor: the sandbox worker's `find` takes an rg --glob and refuses a
 * leading slash or backslash (validateGlob).
 */

const QUERY_MAX_CHARS = 200;

export function findGlob(query: string): string {
  const literal = query
    .replace(/[*?[\]{}!\\]/g, '')
    .replace(/^\/+/, '')
    .slice(0, QUERY_MAX_CHARS);
  return literal ? `**/*${literal}*` : '**/*';
}
