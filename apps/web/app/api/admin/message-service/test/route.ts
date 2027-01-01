/**
 * One message through the organization's message service, to show an
 * administrator that mail gets through. Operator-only.
 *
 *   POST { to } → { sent: true } | { sent: false, reason }
 *
 * The reason is the service's own answer: it is what the administrator
 * needs to put the setup right.
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordOrNull } from '@renkei/guards';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { looksLikeEmail } from '@/lib/email-verification';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { configuredMessageService } from '@/lib/message-service/client';
import { sendTestEmail } from '@/lib/message-service/mail';

const component = 'api/admin/message-service/test';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = recordOrNull(await request.json().catch(() => null));
  const to = typeof body?.to === 'string' ? body.to.trim() : '';
  if (!looksLikeEmail(to)) {
    return NextResponse.json({ error: 'Enter an email address.' }, { status: 400 });
  }
  const service = await configuredMessageService();
  if (!service) {
    return NextResponse.json({ sent: false, reason: 'No message service is set up.' });
  }
  const actor = who(session);
  const sent = await sendTestEmail(service, to, actor.actor);
  if (!sent.ok) {
    logger.warn(
      '{actor} sent a test message to {address}, and the message service did not accept it: {reason}; nothing was sent',
      { component, ...actor, address: to, reason: sent.reason }
    );
    return NextResponse.json({ sent: false, reason: sent.reason });
  }
  logger.info('{actor} sent a test message to {address} through the message service', {
    component,
    ...actor,
    address: to,
  });
  return NextResponse.json({ sent: true });
}
