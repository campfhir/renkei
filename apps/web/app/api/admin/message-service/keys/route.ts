/**
 * The keys the app signs with as a client of the message service.
 * Operator-only.
 *
 *   POST          → makes a key; from now on it signs, and the ones before stay published
 *   DELETE ?kid=  → takes an older key out of the key set; the key that signs stays (409)
 *
 * Both answer with the mail setup as it now is (../route.ts's GET).
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { addSigningKey, removeSigningKey } from '@/lib/message-service/keys';
import { mailSetup } from '@/lib/message-service/setup';

const component = 'api/admin/message-service/keys';
const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

async function setup(request: NextRequest): Promise<NextResponse> {
  const origin = await getOrigin(request);
  return NextResponse.json(await mailSetup(origin.ok ? origin.val : ''));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  try {
    const key = await addSigningKey(session.subject, new Date());
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'settings.updated',
      targetKind: 'message-service',
      targetLabel: 'Mail',
      details: { keyMade: key.kid },
    });
    logger.info('{actor} made a new signing key for mail ({kid})', {
      component,
      ...who(session),
      kid: key.kid,
    });
  } catch (error) {
    logger.error('{actor} asked for a new signing key for mail, but none could be made or kept', {
      component,
      ...who(session),
      error,
    });
    return NextResponse.json({ error: 'Could not make a key' }, { status: 500 });
  }
  return setup(request);
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  const kid = new URL(request.url).searchParams.get('kid') ?? '';
  const removed = await removeSigningKey(kid);
  if (removed === 'signs') {
    return NextResponse.json(
      { error: 'This key signs. Make a new key before removing it.' },
      { status: 409 }
    );
  }
  if (removed === 'removed') {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'settings.updated',
      targetKind: 'message-service',
      targetLabel: 'Mail',
      details: { keyRemoved: kid },
    });
    logger.info('{actor} removed an older signing key for mail ({kid})', {
      component,
      ...who(session),
      kid,
    });
  }
  return setup(request);
}
