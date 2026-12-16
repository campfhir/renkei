/**
 * why: a webhook flood, or a sweep over many tenants, would otherwise send
 * a vendor its requests in one burst. One bucket per connector module,
 * shared by every caller in the process, spreads them out however many
 * callers arrive at once.
 *
 * invariant: a caller that finds the bucket empty waits in line, first
 * come first served, and goes the moment a token exists, not on a tick.
 */

export interface RateLimiterOptions {
  capacity: number;
  refillPerSecond: number;
}

/**
 * why: its own class, so a queue that is only slow (raise the capacity, or
 * wait) is not taken for one that is broken.
 */
export class RateLimitTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`rate limit queue timed out after ${timeoutMs}ms`);
    this.name = 'RateLimitTimeoutError';
  }
}

export class TokenBucket {
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private tokens: number;
  private lastRefillAt: number;
  private readonly queue: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: RateLimiterOptions) {
    this.capacity = options.capacity;
    this.refillPerMs = options.refillPerSecond / 1000;
    this.tokens = options.capacity;
    this.lastRefillAt = Date.now();
  }

  /**
   * why: `timeoutMs` is the ceiling on the wait. Without one, an undersized
   * bucket shows as a request that hangs for as long as the burst lasts,
   * which to a person waiting on a live call is one that never returns.
   */
  take(timeoutMs?: number): Promise<void> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const entry = (): void => {
        if (timer) clearTimeout(timer);
        resolve();
      };
      this.queue.push(entry);
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          const index = this.queue.indexOf(entry);
          // why: not found means drain() resolved it in the tick the timer
          // fired, a race decided in the caller's favor.
          if (index === -1) return;
          this.queue.splice(index, 1);
          reject(new RateLimitTimeoutError(timeoutMs));
        }, timeoutMs);
      }
      this.drain();
    });
  }

  available(): number {
    this.refill();
    return this.tokens;
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefillAt;
    if (elapsed <= 0) return;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerMs);
    this.lastRefillAt = now;
  }

  /** invariant: one timer at most, however many take() calls arrive in a burst. */
  private drain(): void {
    this.refill();
    while (this.queue.length > 0 && this.tokens >= 1) {
      this.tokens -= 1;
      this.queue.shift()!();
    }
    if (this.queue.length === 0 || this.timer) return;
    const msUntilNextToken = Math.max(1, (1 - this.tokens) / this.refillPerMs);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.drain();
    }, msUntilNextToken);
  }
}

/**
 * invariant: 'interactive' is work a person is waiting on (a tool call, the
 * access check behind a knowledge search); 'background' is what the system
 * does to itself (webhook ingestion, sweeps, reconciliation).
 */
export type RequestLane = 'interactive' | 'background';

/**
 * why: with one bucket a webhook flood drained the tokens, an access check
 * queued behind it, and the retrieval gate, which drops what is unverified
 * when its budget runs out, withheld results the person was allowed to
 * see: fewer results, which reads the same as "you do not have access".
 *
 * invariant: the lanes share no tokens. An idle interactive lane lends
 * nothing to a busy background one, because the reserve has to be there
 * when the person arrives, not on average.
 */
export class LaneLimiter {
  private readonly interactive: TokenBucket;
  private readonly background: TokenBucket;

  private readonly subjectOptions: RateLimiterOptions | null;
  private readonly subjects = new Map<string, TokenBucket>();

  constructor(config: Record<RequestLane, RateLimiterOptions>, perSubject?: RateLimiterOptions) {
    this.interactive = new TokenBucket(config.interactive);
    this.background = new TokenBucket(config.background);
    this.subjectOptions = perSubject ?? null;
  }

  /**
   * why: the default is 'background' because a caller that has not thought
   * about its lane is not the one holding a person up, and the conservative
   * lane is the safe place to be wrong.
   *
   * invariant: a subject's own bucket is waited on before the lane's, so a
   * caller queued behind its own loop holds no lane token.
   */
  take(lane: RequestLane = 'background', timeoutMs?: number, subject?: string): Promise<void> {
    if (lane !== 'interactive') return this.background.take(timeoutMs);
    if (subject === undefined || !this.subjectOptions) return this.interactive.take(timeoutMs);
    return this.subjectBucket(subject, this.subjectOptions)
      .take(timeoutMs)
      .then(() => this.interactive.take(timeoutMs));
  }

  private subjectBucket(subject: string, options: RateLimiterOptions): TokenBucket {
    let bucket = this.subjects.get(subject);
    if (bucket) {
      this.subjects.delete(subject); // invariant: Map order is least recently used first
    } else {
      bucket = new TokenBucket(options);
      // why: forgetting the least recently used subject costs only a refill of theirs.
      if (this.subjects.size >= MAX_TRACKED_SUBJECTS) {
        const oldest = this.subjects.keys().next();
        if (!oldest.done) this.subjects.delete(oldest.value);
      }
    }
    this.subjects.set(subject, bucket);
    return bucket;
  }
}

const MAX_TRACKED_SUBJECTS = 5_000;

/**
 * why: the same shape as RateLimitTimeoutError, so a caller that already
 * tells slow from broken needs nothing new.
 */
export class GateTimeoutError extends Error {
  constructor(key: string, timeoutMs: number) {
    super(`concurrency gate for ${key} timed out after ${timeoutMs}ms`);
    this.name = 'GateTimeoutError';
  }
}

/**
 * vendor: Exchange Online lets one app run about four operations against
 * one mailbox at once and answers the fifth with 503
 * CommandConcurrencyLimitReached. That caps requests in flight, which a
 * token bucket (a rate over time) does not: four cheap reads at once trip
 * it while the bucket still has tokens.
 *
 * invariant: a key is forgotten once nothing holds or waits on it, so the
 * map is never larger than the resources in use right now.
 */
export class KeyedGate {
  private readonly limit: number;
  private readonly entries = new Map<string, { active: number; queue: Array<() => void> }>();

  constructor(options: { limit: number }) {
    if (!(options.limit >= 1)) throw new Error('KeyedGate needs a limit of at least 1');
    this.limit = options.limit;
  }

  /** invariant: the release may be called twice (a normal exit and a finally) and frees once. */
  acquire(key: string, timeoutMs?: number): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const entry = this.entries.get(key) ?? { active: 0, queue: [] };
      this.entries.set(key, entry);

      const grant = (): void => {
        entry.active += 1;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.release(key);
        });
      };

      if (entry.active < this.limit) {
        grant();
        return;
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      const waiter = (): void => {
        if (timer) clearTimeout(timer);
        grant();
      };
      entry.queue.push(waiter);
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          const index = entry.queue.indexOf(waiter);
          if (index === -1) return;
          entry.queue.splice(index, 1);
          this.forgetIfIdle(key, entry);
          reject(new GateTimeoutError(key, timeoutMs));
        }, timeoutMs);
      }
    });
  }

  active(key: string): number {
    return this.entries.get(key)?.active ?? 0;
  }

  waiting(key: string): number {
    return this.entries.get(key)?.queue.length ?? 0;
  }

  private release(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.active = Math.max(0, entry.active - 1);
    const next = entry.queue.shift();
    if (next) {
      next();
      return;
    }
    this.forgetIfIdle(key, entry);
  }

  private forgetIfIdle(key: string, entry: { active: number; queue: Array<() => void> }): void {
    if (entry.active === 0 && entry.queue.length === 0) this.entries.delete(key);
  }
}
