/**
 * vendor: an access token alone creates nothing. The Document Management API
 * builds an OnBase session the first time it authenticates a request,
 * consumes a license, and hands back `Cookie.Session.OnBase.Hyland`. Send
 * that cookie on the next request and it reuses the session; omit it and
 * the API builds another one and takes another license.
 *
 * why: the worker used to send a Bearer header and nothing else, so every
 * tool call was a fresh session and a fresh license. An agent reading ten
 * documents took ten, each held until it idled out.
 *
 * vendor: behind a load balancer there are two cookies and they behave
 * differently. The OnBase session cookie holds one value for the life of
 * the session. The balancer's (`FB_LB` and relatives) is reissued on every
 * response and must be sent back updated each time; it pins a request to
 * the node holding the session, because each node keeps its own in-memory
 * state. Send only the session cookie and requests scatter across nodes:
 * the node that receives one has no such session, opens its own and takes
 * its own licence, and a multi-step operation (an upload's byte phase)
 * 404s against a node that never saw the upload id. So everything the API
 * server sets is kept and sent back, in one jar per person.
 *
 * security: keyed on the subject, not the token. The session belongs to the
 * person the API authenticated, so the cookie must never cross between
 * them: one caller's session serving another's request would act in OnBase
 * as the wrong user. The access token rotates on refresh, and keying on it
 * would orphan a live session (and its license) at every refresh.
 *
 * why: no heartbeat. Hyland's guide suggests POSTing `/session/heartbeat`
 * every five minutes to keep a session alive. That is right for an
 * application someone is sitting in front of, and wrong here: Renkei's
 * OnBase traffic is bursty (an agent runs, makes a handful of calls, then
 * nothing for an hour), and heartbeating would hold a license through all
 * of that. Letting an idle session lapse is the release mechanism, and it
 * costs nothing: the next call simply builds a new session.
 *
 * why: entries expire slightly before the server's five-minute idle window.
 * Past that the cookie is probably dead anyway, and sending a dead one
 * costs an extra round trip to discover a new session was made regardless.
 */

/**
 * why: Hyland's session cookie is named because it is the one that says "we
 * hold a session", which is what `disconnect` needs to know. It is not the
 * only cookie kept: see the jar below.
 */
export const ONBASE_SESSION_COOKIE = 'Cookie.Session.OnBase.Hyland';

/**
 * why: just under the server's five-minute idle timeout. Erring short means
 * an occasional needless new session; erring long means sending cookies
 * the server has already dropped, which silently makes one anyway.
 */
const SESSION_TTL_MS = 4 * 60_000;

/** why: a bound, so a tenant churning through subjects cannot grow this forever. */
const MAX_SESSIONS = 1_000;

interface Session {
  /** invariant: cookie name to value. Every cookie the API server set, not a chosen one. */
  jar: Map<string, string>;
  expiresAt: number;
}

const sessions = new Map<string, Session>();

function keyOf(subject: string): string {
  return subject;
}

export function sessionCookie(subject: string): string | undefined {
  const jar = liveJar(subject);
  if (!jar || jar.size === 0) return undefined;
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
}

export function hasOnBaseSession(subject: string): boolean {
  return liveJar(subject)?.has(ONBASE_SESSION_COOKIE) === true;
}

function liveJar(subject: string): Map<string, string> | undefined {
  const key = keyOf(subject);
  const found = sessions.get(key);
  if (!found) return undefined;
  if (found.expiresAt <= Date.now()) {
    sessions.delete(key);
    return undefined;
  }
  return found.jar;
}

/**
 * vendor: every request refreshes the server's idle window, so a response
 * that repeats the cookie we sent still extends our copy. That is why this
 * runs on every response rather than only on the first.
 */
export function rememberSession(subject: string, setCookieHeaders: string[]): void {
  const set = parseSetCookies(setCookieHeaders);
  if (set.size === 0) return;
  const key = keyOf(subject);
  const existing = sessions.get(key);
  // invariant: merge, never replace. The two cookies have opposite lifecycles: the
  // OnBase session cookie holds one value for the life of the session and is
  // usually re-sent only once, while the load balancer's (FB_LB and
  // relatives) is reissued on every response and must be replaced each time.
  // A response carrying only the balancer cookie must not drop the session.
  const jar =
    existing && existing.expiresAt > Date.now() ? existing.jar : new Map<string, string>();
  for (const [name, value] of set) jar.set(name, value);
  sessions.delete(key);
  sessions.set(key, { jar, expiresAt: Date.now() + SESSION_TTL_MS });
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next();
    if (oldest.done) break;
    sessions.delete(oldest.value);
  }
}

/**
 * vendor: a 401 is ambiguous between "token expired" and "session gone", and
 * the cheap move is to drop the cookie and let the retry build a new
 * session.
 */
export function forgetSession(subject: string): void {
  sessions.delete(keyOf(subject));
}

/**
 * why: keeps every cookie on purpose. An earlier version forwarded only
 * Hyland's session cookie, on the reasoning that echoing back everything
 * was a wider trust than needed, which was wrong: in a load-balanced
 * deployment the balancer's own cookie is what pins requests to the node
 * holding the session. Drop it and requests scatter, each node opens its
 * own session and takes its own licence, and multi-step work (an upload's
 * byte phase) 404s against a node that never saw the upload id.
 *
 * invariant: only the name=value pair is kept. `Path`, `Secure`, `HttpOnly`
 * and `Expires` tell a browser how to store a cookie and are not part of
 * what goes back up in a `Cookie` header.
 */
export function parseSetCookies(setCookieHeaders: string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const header of setCookieHeaders) {
    // vendor: split only where a comma starts a new `name=`: cookie attributes carry
    // commas of their own (`Expires=Wed, 21 Oct 2026 …`).
    for (const part of header.split(/,(?=\s*[^;=\s]+=)/)) {
      const pair = part.split(';', 1)[0]?.trim();
      if (!pair) continue;
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (name && value) found.set(name, value);
    }
  }
  return found;
}

/** why: test seam. */
export function sessionCount(): number {
  return sessions.size;
}

/** why: test seam. */
export function clearSessions(): void {
  sessions.clear();
}
