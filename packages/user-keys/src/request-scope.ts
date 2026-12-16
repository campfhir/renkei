/**
 * security: the bearer key alone used to be the whole trust boundary; now
 * a ring is opened under these rules (docs/delegate-key-design.md,
 * "Callers"):
 *
 *   - a caller that is not the web app never opens a SESSION ring. The
 *     queue and agents workers act unattended, so the automation key is
 *     all they may hold; a compromised worker key cannot reach a person's
 *     conversation history, memory or private key.
 *   - a request that names a session uses that session's delegation and no
 *     other, after the delegate has checked the session belongs to the
 *     tenant and subject the body names and has not expired.
 *
 * why: carried on AsyncLocalStorage so the store functions keep their
 * shape; outside a scope (tests, in-process use) everything is allowed,
 * as before.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { getDataStore } from '@renkei/db';

export interface KeyRequestScope {
  /** invariant: the caller the bearer key named. */
  caller: string;
  allowSession: boolean;
  /** invariant: verified by `verifySession`; null when the request is bound to no browser session. */
  sessionId: string | null;
}

const storage = new AsyncLocalStorage<KeyRequestScope>();

export function withKeyRequestScope<T>(scope: KeyRequestScope, work: () => Promise<T>): Promise<T> {
  return storage.run(scope, work);
}

/** invariant: null outside a scope, where everything is allowed. */
export function keyRequestScope(): KeyRequestScope | null {
  return storage.getStore() ?? null;
}

export interface SessionCheck {
  expiresAt: Date;
}

/**
 * security: a session id a caller made up, another person's session, or
 * an expired one all read as null, and the op that named it is refused
 * (`SESSION_MISMATCH`).
 */
export async function verifySession(
  subject: string,
  sessionId: string
): Promise<SessionCheck | null> {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return null;
  const row = await getDataStore().sessions.find(sessionId);
  if (!row || row.subject !== subject || row.expiresAt.getTime() <= Date.now()) return null;
  return { expiresAt: row.expiresAt };
}
