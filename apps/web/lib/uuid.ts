/**
 * why: ids arrive in URLs that get pasted into chat and docs, where autolinkers
 * glue on trailing punctuation ("…/upload/<uuid>." at a sentence end). Postgres
 * answers a 22P02 for the malformed cast, which surfaces as a 500 on a request
 * that deserves a plain 404.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

/**
 * invariant: the segment after each prefix is a uuid the handler will bind into
 * a query.
 *
 * why: the proxy rejects malformed ones with a 404 before any handler runs, so
 * no route needs its own guard.
 */
const UUID_SEGMENT_PREFIXES = ['/api/upload/'] as const;

export function hasMalformedUuidSegment(pathname: string): boolean {
  for (const prefix of UUID_SEGMENT_PREFIXES) {
    if (pathname.startsWith(prefix)) {
      const segment = pathname.slice(prefix.length).split('/')[0] ?? '';
      return !isUuid(segment);
    }
  }
  return false;
}
