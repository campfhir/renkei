/**
 * How the organization's own sign-in is shown on the sign-in page, as
 * Organization › Sign-in sets it. Operator-only.
 *
 *   GET → { buttonText, logos: { light, dark } }
 *   PUT { buttonText } → saves the button's words; empty means the app's own.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isString, recordOrNull } from '@renkei/guards';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { BUTTON_TEXT_MAX, getSignInBranding, saveButtonText } from '@/lib/sign-in/branding';

const component = 'api/admin/sign-in-branding';
const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

export async function GET(): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  return NextResponse.json(await getSignInBranding({ fresh: true }));
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();

  const body = recordOrNull(await request.json().catch(() => null));
  if (!body || !isString(body.buttonText)) {
    return NextResponse.json({ error: 'buttonText required' }, { status: 400 });
  }
  const buttonText = body.buttonText.trim();
  if (buttonText.length > BUTTON_TEXT_MAX) {
    return NextResponse.json({ error: 'That is too long.' }, { status: 400 });
  }

  try {
    await saveButtonText(buttonText);
  } catch (error) {
    logger.error(
      '{actor} changed the words on the organization’s sign-in button, but they could not be written; nothing was saved',
      { component, ...who(session), error }
    );
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'sign-in-branding',
    targetLabel: 'Sign-in',
    details: { buttonText },
  });
  logger.info('{actor} set the organization’s sign-in button to say "{buttonText}"', {
    component,
    ...who(session),
    buttonText,
  });
  return NextResponse.json(await getSignInBranding({ fresh: true }));
}
