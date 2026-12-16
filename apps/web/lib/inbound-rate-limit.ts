/**
 * why: deliberately not @renkei/rate-limit. That one is a token bucket for
 * outbound connector calls, and a caller who finds it empty queues until a
 * token exists. Queueing is right when being polite to someone else's API and
 * wrong when being abused: a loop would wait its turn, hold a request open, and
 * still succeed every time. Here the answer to "too many" is 429, immediately.
 *
 * security: two limits on purpose. The per-client limit is keyed on a forwarded
 * IP header, and anyone can put whatever they like in X-Forwarded-For. So it is
 * backed by a global limit for the same endpoint, which no amount of header
 * spoofing can widen. The per-client one keeps one noisy client from consuming
 * the global budget; the global one is the actual ceiling.
 *
 * invariant: process-scoped, in memory. With N replicas the effective ceiling
 * is N times, and a restart forgives everything: fine for slowing abuse of a
 * low-volume endpoint, not a substitute for a real quota. Anything needing
 * exactness across replicas belongs in the database.
 */

interface Window {
  count: number;
  /** invariant: epoch ms when this window expires and the count resets. */
  resetAt: number;
}

export interface RateLimitRule {
  limit: number;
  windowMs: number;
}

export interface RateLimitVerdict {
  allowed: boolean;
  /** invariant: seconds until the caller may retry, for the Retry-After header. */
  retryAfterSeconds: number;
}

/**
 * security: one window per endpoint, a handful of keys, never evicted: the
 * ceiling must not be clearable.
 */
const globalWindows = new Map<string, Window>();
/** invariant: bounded; the oldest are evicted first. */
const clientWindows = new Map<string, Window>();

/**
 * security: bounded so a spoofed-header flood cannot grow the map without
 * limit: past this many live keys the oldest client windows are evicted one at
 * a time. Only per-client windows live here. The global ceiling is in its own
 * map, so no flood of unique addresses can clear it.
 */
const MAX_TRACKED_KEYS = 10_000;

function hit(
  windows: Map<string, Window>,
  key: string,
  rule: RateLimitRule,
  now: number
): RateLimitVerdict {
  const existing = windows.get(key);
  if (!existing || existing.resetAt <= now) {
    windows.delete(key); // why: re-insert at the young end of the eviction order
    windows.set(key, { count: 1, resetAt: now + rule.windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  existing.count += 1;
  if (existing.count > rule.limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

function prune(now: number): void {
  if (clientWindows.size < MAX_TRACKED_KEYS) return;
  for (const [key, window] of clientWindows) {
    if (window.resetAt <= now) clientWindows.delete(key);
  }
  for (const key of clientWindows.keys()) {
    if (clientWindows.size < MAX_TRACKED_KEYS) break;
    clientWindows.delete(key);
  }
}

/** invariant: a constant when nothing is forwarded. */
export function clientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  // vendor: the left-most entry is the original client as claimed by the chain.
  const first = forwarded?.split(',')[0]?.trim();
  return first || request.headers.get('x-real-ip') || 'unknown';
}

/**
 * security: denied when either the endpoint's global budget or the caller's own
 * is exhausted; the caller is not told which, on purpose.
 *
 * invariant: a string names the caller outright (a signed-in subject) instead
 * of reading the forwarded address off a request.
 */
export function checkInboundLimit(
  endpoint: string,
  request: Request | string,
  rules: { perClient: RateLimitRule; global: RateLimitRule },
  now: number = Date.now()
): RateLimitVerdict {
  prune(now);
  const globalVerdict = hit(globalWindows, endpoint, rules.global, now);
  // why: a request the global ceiling already refused is not charged to
  // anyone's own window: a flood past the ceiling must not also churn the
  // client table.
  if (!globalVerdict.allowed) return globalVerdict;
  const clientKeyed = `${endpoint}:${typeof request === 'string' ? request : clientKey(request)}`;
  return hit(clientWindows, clientKeyed, rules.perClient, now);
}

/** why: a test seam. */
export function resetInboundLimits(): void {
  globalWindows.clear();
  clientWindows.clear();
}
