/**
 * invariant: this is the one place a request to Microsoft Graph leaves this
 * codebase. It owns only what has to be true of every call: the lane
 * limiter, the per-mailbox gate and the throttle retry. Parsing, logging
 * and error wording stay with the callers.
 *
 * vendor: Exchange Online lets one app run about four operations against
 * one mailbox at a time and answers the fifth with 503
 * CommandConcurrencyLimitReached. That is a ceiling on in-flight requests,
 * not on rate, so a token bucket does not see it coming. Graph fans a
 * $batch out four-wide by itself.
 *
 * why: the gate is keyed by the grant (the fetcher's `grantKey`), which
 * names the mailbox as well as anything a chat turn, a bulk job and the
 * worker's delta rounds have in common. Drive, site and directory URLs are
 * not gated, since they are not Exchange's limit. The web app and the
 * worker are separate processes with a gate each, so MAILBOX_CONCURRENCY
 * is sized for the two together to stay at four, a chained $batch
 * (mail-batch.ts) counting as one.
 *
 * why: only idempotent methods retry a throttled answer by default.
 * Microsoft has been known to send the mail and still answer sendMail with
 * this 503, so a blind POST retry can double-send.
 *
 * invariant: no Authorization is set here. The delegate worker behind the
 * caller's `AuthedFetch` attaches it, refreshes the token and retries a
 * 401, and drops anything a caller puts in that header.
 */

import type { AuthedFetch } from '@renkei/delegate-client';
import { GateTimeoutError, KeyedGate, LaneLimiter, type RequestLane } from '@renkei/rate-limit';

/**
 * why: `MICROSOFT_GRAPH_BASE_URL` points this at a stand-in (the browser
 * suite's sandbox stub, apps/web/e2e/server-env.ts) so a test server never
 * reaches Microsoft. Read once here, so every Graph request in the app and
 * the worker follows it.
 */
export const GRAPH_BASE_URL =
  process.env.MICROSOFT_GRAPH_BASE_URL?.replace(/\/+$/, '') || 'https://graph.microsoft.com/v1.0';

/**
 * why: an absolute URL is used as it is. It is a paging or delta link Graph
 * handed back, or one a caller already built on the base, which a stand-in
 * may serve over plain http.
 */
export function graphUrl(pathOrUrl: string): string {
  return pathOrUrl.startsWith('https://') || pathOrUrl.startsWith(GRAPH_BASE_URL)
    ? pathOrUrl
    : `${GRAPH_BASE_URL}${pathOrUrl}`;
}

/**
 * why: bounds every call out to Graph, for the reason given at the same
 * constant in connector-webex's client.ts.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

/**
 * invariant: in-flight requests per mailbox per process.
 *
 * why: two here plus two in the other process is Exchange's four.
 * Interactive callers beyond that queue for a moment instead of being
 * refused.
 */
export const MAILBOX_CONCURRENCY = 2;

const GATE_WAIT_MS: Record<RequestLane, number> = { interactive: 20_000, background: 60_000 };

/** invariant: counts the first attempt as well as the retries. */
const ATTEMPTS: Record<RequestLane, number> = { interactive: 3, background: 4 };

/** security: caps a single Retry-After, so a hostile value cannot hang a caller. */
const MAX_RETRY_WAIT_MS: Record<RequestLane, number> = { interactive: 10_000, background: 30_000 };

const DEFAULT_RETRY_WAIT_MS = 1_000;

const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']);

/**
 * why: background bounds bursts from the subscription health sweep (many
 * tenants and grants) and from delta-sync paging. Interactive keeps a
 * reserve for work a person is waiting on, above all the SharePoint ACL
 * check. That check runs inside the retrieval gate's 3s budget and its
 * $batch call must not queue behind a sweep, since anything unverified by
 * the deadline is withheld and reads as a denial.
 */
const limiter = new LaneLimiter(
  {
    interactive: { capacity: 20, refillPerSecond: 10 },
    background: { capacity: 5, refillPerSecond: 5 },
  },
  // why: per grant, in front of the interactive lane, so one person's (or
  // one looping agent's) calls cannot drain the reserve everyone else's ACL
  // checks need.
  { capacity: 10, refillPerSecond: 5 }
);

const mailboxGate = new KeyedGate({ limit: MAILBOX_CONCURRENCY });

export interface GraphFetchOptions {
  /** invariant: unset means 'background'. Verifiers and MCP tools pass 'interactive'. */
  lane?: RequestLane;
  /**
   * why: a per-attempt ceiling, for requests Graph is legitimately slow to
   * answer (delta pages of full mail bodies). The 15s default fits
   * interactive calls. A background sync page is worth waiting longer for
   * than it is worth failing, because a retry re-pays the same latency.
   */
  timeoutMs?: number;
  /**
   * invariant: unset means a throttled answer (429/503) is re-sent for
   * idempotent methods and not for POST. A caller that knows its POST is
   * safe passes true.
   */
  retry?: boolean;
  /** invariant: unset means the fetcher's `grantKey`, one per mailbox. */
  mailboxKey?: string;
}

export function isMailboxUrl(url: string): boolean {
  let path: string;
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return false;
  }
  // example: "/v1.0/me/messages", "/v1.0/users/{id}/events", "/v1.0/$batch"
  const segments = path.split('/').filter(Boolean);
  const [, scope, subject, resource] = segments;
  if (scope === '$batch') return true;
  const first = scope === 'me' ? subject : scope === 'users' ? resource : undefined;
  if (!first) return false;
  // vendor: Graph's Outlook family is mail, calendar, contacts and To Do.
  // Everything else under /me (drive, photo, memberOf, ...) is another
  // service.
  return (
    first.startsWith('mailfolders') ||
    first.startsWith('messages') ||
    first.startsWith('events') ||
    first.startsWith('calendar') ||
    first.startsWith('contact') ||
    first === 'todo' ||
    first === 'sendmail' ||
    first === 'findmeetingtimes' ||
    first === 'inferenceclassification' ||
    first === 'mailboxsettings' ||
    first === 'outlook'
  );
}

/** vendor: with these two statuses Graph asks the caller to back off; the request is not wrong. */
export function isThrottled(status: number): boolean {
  return status === 429 || status === 503;
}

/**
 * invariant: null means the header is absent or unreadable.
 *
 * vendor: Graph sends delay-seconds. The HTTP-date form is handled for
 * completeness.
 */
export function retryAfterMs(headers: Headers | null | undefined): number | null {
  const raw = headerOf(headers, 'retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return seconds >= 0 ? Math.round(seconds * 1000) : null;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

export function retryAfterSeconds(headers: Headers | null | undefined): number | null {
  const ms = retryAfterMs(headers);
  return ms === null ? null : Math.ceil(ms / 1000);
}

/**
 * why: for a log line, so bounded, and without the fields that only repeat
 * what the line already carries. Graph's diagnostics (request-id,
 * client-request-id, x-ms-ags-diagnostic, Retry-After) are what Microsoft
 * support asks for on a 5xx.
 */
export function headersForLog(headers: Headers | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers || typeof headers.forEach !== 'function') return out;
  try {
    headers.forEach((value, name) => {
      const key = name.toLowerCase();
      if (key === 'content-length' || key === 'content-type') return;
      out[key] = value.length > 300 ? `${value.slice(0, 300)}…` : value;
    });
  } catch {
    // why: a test double that is not a real Headers has nothing to log.
  }
  return out;
}

function headerOf(headers: Headers | null | undefined, name: string): string | null {
  if (!headers || typeof headers.get !== 'function') return null;
  try {
    return headers.get(name);
  } catch {
    return null;
  }
}

/** why: replaceable so a test can collapse the retry wait and no other timer. */
export const retryClock = {
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** why: reading the body frees the connection behind an answer nobody will read. */
async function discardBody(response: Response): Promise<void> {
  try {
    if (typeof response.arrayBuffer === 'function') await response.arrayBuffer();
  } catch {
    // why: already consumed, or a double without a body; nothing to free.
  }
}

/**
 * invariant: resolves with the final Response, still a 429 or 503 when the
 * retries ran out, so callers keep their own status handling. Rejects the
 * way fetch does (a TimeoutError on the per-attempt deadline), plus
 * GateTimeoutError when no mailbox slot freed up in time.
 */
export async function graphFetch(
  auth: AuthedFetch,
  pathOrUrl: string,
  init?: RequestInit & GraphFetchOptions
): Promise<Response> {
  const url = graphUrl(pathOrUrl);
  const lane: RequestLane = init?.lane ?? 'background';
  const method = (init?.method ?? 'GET').toUpperCase();
  const retry = init?.retry ?? IDEMPOTENT_METHODS.has(method);
  const attempts = retry ? ATTEMPTS[lane] : 1;
  const timeoutMs = init?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const gated = isMailboxUrl(url);
  const gateKey = init?.mailboxKey ?? auth.grantKey;

  // why: kept as a plain object when the caller gave one, since test
  // doubles read keys back case-sensitively. No Authorization is added: the
  // delegate behind `auth` attaches it.
  const given = init?.headers;
  const headers: Record<string, string> = {};
  if (given instanceof Headers || Array.isArray(given)) {
    new Headers(given).forEach((value, name) => {
      headers[name] = value;
    });
  } else if (given) {
    for (const [name, value] of Object.entries(given)) {
      if (typeof value === 'string') headers[name] = value;
    }
  }

  // why: the options this layer consumes must not reach fetch as unknown keys.
  const { lane: _lane, timeoutMs: _timeout, retry: _retry, mailboxKey: _key, ...rest } = init ?? {};
  void _lane;
  void _timeout;
  void _retry;
  void _key;

  for (let attempt = 1; ; attempt += 1) {
    await limiter.take(lane, undefined, auth.grantKey);
    const release = gated ? await mailboxGate.acquire(gateKey, GATE_WAIT_MS[lane]) : null;
    let response: Response;
    try {
      response = await auth(url, {
        ...rest,
        headers,
        // why: a caller-supplied signal wins, since theirs may carry its
        // own cancellation semantics. Ours is per attempt, so a retry gets
        // a fresh deadline.
        signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      });
    } finally {
      if (release) release();
    }

    if (!isThrottled(response.status) || attempt >= attempts) return response;

    const asked = retryAfterMs(response.headers);
    const wait = Math.min(
      asked ?? DEFAULT_RETRY_WAIT_MS * 2 ** (attempt - 1),
      MAX_RETRY_WAIT_MS[lane]
    );
    await discardBody(response);
    await retryClock.sleep(wait);
  }
}

export { GateTimeoutError };

/** vendor: Graph refuses with `{error: {code, message}}`. */
export async function graphErrorDetail(response: Response): Promise<string> {
  if (typeof response.text !== 'function') return '';
  const text = await response.text().catch(() => '');
  try {
    const parsed: unknown = JSON.parse(text);
    const error =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed ? parsed.error : null;
    if (typeof error === 'object' && error !== null) {
      const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
      const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
      return [code, message].filter(Boolean).join(' — ').slice(0, 300);
    }
  } catch {
    // why: not JSON, so the raw excerpt below is the detail.
  }
  return text.trim().slice(0, 300);
}
