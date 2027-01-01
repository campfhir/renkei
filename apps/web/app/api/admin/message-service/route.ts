/**
 * The organization's message service, as Settings › General sets it up:
 * where it is and who the app is to it. Operator-only.
 *
 *   GET → { settings: { url, clientId, from }, keySetUrl, keys: [{ kid, createdAt, signs }] }
 *   PUT { url, clientId, from } → saves; both of the first two empty means no service.
 *       The first save makes the app's first key.
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordOrNull } from '@renkei/guards';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { addSigningKey, listSigningKeys } from '@/lib/message-service/keys';
import {
  configured,
  parseMessageServiceSettings,
  saveMessageServiceSettings,
  settingsProblem,
  tidied,
} from '@/lib/message-service/settings';
import { mailSetup } from '@/lib/message-service/setup';

const component = 'api/admin/message-service';
const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  const origin = await getOrigin(request);
  return NextResponse.json(await mailSetup(origin.ok ? origin.val : ''));
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();

  const body = recordOrNull(await request.json().catch(() => null));
  if (!body) return NextResponse.json({ error: 'JSON body required' }, { status: 400 });
  const settings = tidied(parseMessageServiceSettings(body));
  const problem = settingsProblem(settings);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

  try {
    await saveMessageServiceSettings(settings);
    if (configured(settings) && (await listSigningKeys()).length === 0) {
      await addSigningKey(session.subject, new Date());
    }
  } catch (error) {
    logger.error('{actor} saved the mail setup, but it could not be written; nothing was saved', {
      component,
      ...who(session),
      error,
    });
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'message-service',
    targetLabel: 'Mail',
    details: { url: settings.url, clientId: settings.clientId, from: settings.from },
  });
  logger.info('{actor} saved the mail setup: the message service at {service}', {
    component,
    ...who(session),
    service: settings.url || 'none',
  });
  const origin = await getOrigin(request);
  return NextResponse.json(await mailSetup(origin.ok ? origin.val : ''));
}
