/**
 * security: the proxy logs one line per request, query string included, and
 * those lines persist in the logs table and ship to the log sink. A query
 * string is where credentials end up when a protocol has nowhere better: the
 * Bitbucket webhook's shared `?secret=`, OAuth's `code` and `state` on
 * every callback, Graph's `validationToken`, an upload slot's `token`. A
 * log reader (any tenant user, for their org's rows) could lift a live
 * credential from the line about the request that presented it.
 *
 * why: webhook deliveries log no query at all, because a webhook's query is
 * either empty or a credential and nothing diagnostic lives there. Every
 * other path keeps its query with the values of credential-shaped
 * parameters replaced by a marker, so the line still says which parameters
 * arrived without saying what they held.
 */

export const REDACTED_QUERY_PARAMETERS: ReadonlySet<string> = new Set([
  'secret',
  'token',
  'code',
  'state',
  'validationtoken',
  'client_secret',
  'access_token',
  'refresh_token',
  'id_token',
  // why: the preview host's sign-in handoff (lib/code/preview-host.ts).
  'ticket',
]);

export const REDACTED_VALUE = '[redacted]';

export function loggableQuery(pathname: string, search: string): string | undefined {
  if (!search || search === '?') return undefined;
  if (pathname.startsWith('/api/webhooks/')) return undefined;
  const params = new URLSearchParams(search);
  let changed = false;
  for (const key of [...params.keys()]) {
    if (REDACTED_QUERY_PARAMETERS.has(key.toLowerCase())) {
      params.set(key, REDACTED_VALUE);
      changed = true;
    }
  }
  return changed ? `?${params.toString()}` : search;
}
