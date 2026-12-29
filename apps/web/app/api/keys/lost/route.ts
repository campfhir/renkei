/**
 * "I lost my key": a person starts over with a new encryption key.
 *
 * There is no recovery for a lost key, by design, so the only way on is to
 * remove the key row — every delegation cascades and every wrapping made
 * for the person is deleted, so their chats, connections and memory can be
 * opened by nobody — and enrol afresh at the next sign-in. It is the
 * person's own act: this route removes the caller's key and nobody else's,
 * and only on a sign-in a few minutes old, so a browser left unlocked is
 * not enough to press it. Their sessions end with it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { delegateClient } from '@renkei/delegate-client';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { signedInWithin, LOST_KEY_SIGN_IN_MS } from '@/lib/keys/shared';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;

  if (!signedInWithin(session.createdAt, Date.now(), LOST_KEY_SIGN_IN_MS)) {
    logger.warn(
      '{actor} asked to start over with a new encryption key on a sign-in older than 15 minutes; refused, their key stands',
      { component: 'api/keys/lost', ...who(session) }
    );
    return jsonError(403, 'reauthentication_required', 'Sign in again to start over.');
  }

  const shredded = await delegateClient().shredUserKey(session.subject);
  if (!shredded.ok) {
    logger.error(
      '{actor} asked to start over with a new encryption key, but the key service could not be reached; their key stands and nothing was removed: {error}',
      {
        component: 'api/keys/lost',
        ...who(session),
        error: shredded.err.message ?? shredded.err.type,
      }
    );
    return jsonError(503, 'delegate', 'The key service could not be reached.');
  }
  await getDataStore().sessions.deleteForSubject(session.subject);
  recordAuditEvent({ actorSubject: session.subject, action: 'encryption-key.lost' });
  logger.info(
    '{actor} lost their encryption key and started over; what was kept under the old key can no longer be opened',
    { component: 'api/keys/lost', ...who(session) }
  );
  return NextResponse.json({ started: true });
}
