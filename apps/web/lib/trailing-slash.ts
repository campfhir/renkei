/**
 * The trailing slash on a path, which Next would otherwise redirect away
 * everywhere (`skipTrailingSlashRedirect` in next.config.ts hands that to
 * the request proxy, proxy.ts).
 *
 * A code-space preview's address is the root of somebody else's site:
 * `/t/<token>/` is where its pages' relative links start from, and a
 * framework served under a base path tells `/docs/` from `/docs`. A
 * redirect to the slashless path breaks the first and loops the second —
 * and on the preview host it names a path the operator's proxy has already
 * rewritten, which is no address there at all. So the relays keep the
 * path as the browser sent it; every other path loses its slash as before.
 */

/** The relays' own prefixes: the path below each is the preview's, not the app's. */
const PREVIEW_RELAYS: readonly RegExp[] = [
  // The preview host, as the operator's proxy forwards it (lib/code/preview-host.ts).
  /^\/api\/code\/preview-host(\/|$)/,
  // A share link on the app's own address.
  /^\/api\/code\/preview\/[^/]+(\/|$)/,
  // A member's preview on the app's own address: the first port, or a named one.
  /^\/api\/code\/spaces\/[^/]+(\/chats\/[^/]+)?\/previews\/[^/]+\/(app|ports\/[^/]+)(\/|$)/,
];

/** Whether the path below is a preview's own, relayed as the browser sent it. */
export function isPreviewRelayPath(pathname: string): boolean {
  return PREVIEW_RELAYS.some((pattern) => pattern.test(pathname));
}

/**
 * Where a path with a trailing slash is redirected: the same path without
 * it. Null when it has none, is the root, or is a preview's own.
 */
export function withoutTrailingSlash(pathname: string): string | null {
  if (pathname.length < 2 || !pathname.endsWith('/')) return null;
  if (isPreviewRelayPath(pathname)) return null;
  const trimmed = pathname.replace(/\/+$/, '');
  // Never a redirect off this host (`//elsewhere`), and never to nothing.
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed;
}
