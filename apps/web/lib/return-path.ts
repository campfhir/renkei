/**
 * why: the tenant layout is the one place that sees every `/*` request and
 * can turn a signed-out one into a redirect before any HTML streams, but a
 * layout is never told which page it is wrapping. The proxy copies the
 * request's path and query into this header, and the layout reads it back
 * to build the sign-in return URL.
 *
 * security: anything that becomes a redirect target has to be a same-origin
 * path. The proxy overwrites the header on every request it sees, so a
 * client cannot plant one, but the sign-in route also takes the target from
 * a query string anyone can author. Both run it through safeReturnPath
 * rather than trusting where it came from.
 */

export const PATHNAME_HEADER = 'x-renkei-pathname';

/**
 * security: `//host/…` and `/\host/…` are scheme-relative to a browser:
 * `new URL('//evil', origin)` resolves to `https://evil/`, which is the
 * open redirect this exists to close. An absolute URL, an empty string and
 * a bare word all fail too, and the callers fall back to the tenant's
 * home page.
 */
export function safeReturnPath(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  if (!candidate.startsWith('/')) return null;
  // vendor: the URL parser strips tab, CR and LF before it parses, so
  // `/\t/evil.com` would resolve to `//evil.com`; a backslash reads as a slash.
  // The encoded forms go too: something later in the chain may decode them.
  if (/[\t\r\n\\]|%0[9ad]|%5c/i.test(candidate)) return null;
  if (candidate.startsWith('//')) return null;
  // security: whatever the parser makes of it must still be this origin.
  let parsed: URL;
  try {
    parsed = new URL(candidate, 'http://x');
  } catch {
    return null;
  }
  if (parsed.origin !== 'http://x') return null;
  return parsed.pathname + parsed.search + parsed.hash;
}
