/**
 * why: the previous cache was a bare `Map` with no eviction and no TTL.
 * Every distinct combination of scopes, settings and email minted an entry
 * that was never freed, so the map grew for the life of the process and a
 * handler built from a key that had drifted out of date was served
 * indefinitely. Both are fixed here rather than in the route, because how
 * long a handler may live is a decision about this cache, not about MCP.
 *
 * why: the TTL is a backstop. Correctness comes from the key (see
 * surface-version.ts); the TTL only bounds how long a handler can outlive a
 * change the version missed. It is generous because rebuilding registers
 * ~270 tools, and doing that on a timer rather than on a real change would
 * be waste.
 *
 * vendor: a JavaScript `Map` iterates in insertion order, so the oldest
 * entry is `keys().next()`, and refreshing an entry on read (delete + set)
 * turns insertion order into LRU.
 */

export type CachedHandler = (request: Request) => Promise<Response>;

/** why: long enough that a rebuild is rare; short enough to bound a missed change. */
const TTL_MS = 30 * 60_000;

/**
 * why: enough for a busy tenant's active clients, small enough that a leak is a
 * bounded one. Each entry holds ~270 registered tools and their closures.
 */
const MAX_ENTRIES = 500;

interface Entry {
  handler: CachedHandler;
  expiresAt: number;
}

const entries = new Map<string, Entry>();

/**
 * why: a hit is re-inserted so it becomes the newest entry. A handler in
 * constant use should not be evicted ahead of one built minutes ago and
 * never touched again.
 */
export function getHandler(key: string): CachedHandler | undefined {
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    entries.delete(key);
    return undefined;
  }
  entries.delete(key);
  entries.set(key, entry);
  return entry.handler;
}

export function setHandler(key: string, handler: CachedHandler): void {
  entries.delete(key);
  entries.set(key, { handler, expiresAt: Date.now() + TTL_MS });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next();
    if (oldest.done) break;
    entries.delete(oldest.value);
  }
}

export function handlerCacheSize(): number {
  return entries.size;
}

export function clearHandlerCache(): void {
  entries.clear();
}
