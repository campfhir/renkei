/**
 * The organization's logo on the sign-in page, for a light page or a
 * dark one. Operator-only.
 *
 *   PUT (the file as the body) → keeps it; 400 says why it cannot be a logo
 *   DELETE                     → takes it away
 *
 * Both answer with the branding as it now is.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import {
  LOGO_MAX_BYTES,
  getSignInBranding,
  isLogoTheme,
  removeLogo,
  saveLogo,
} from '@/lib/sign-in/branding';

const component = 'api/admin/sign-in-branding/logo';
const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
type Context = { params: Promise<{ theme: string }> };

export async function PUT(request: NextRequest, { params }: Context): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  const { theme } = await params;
  if (!isLogoTheme(theme)) return notFound();

  if (Number(request.headers.get('content-length') ?? 0) > LOGO_MAX_BYTES) {
    return NextResponse.json({ error: 'Use a file under 200 KB.' }, { status: 400 });
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  try {
    const problem = await saveLogo(theme, bytes, new Date());
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  } catch (error) {
    logger.error(
      '{actor} uploaded a sign-in logo for {theme} pages, but it could not be written; nothing was saved',
      { component, ...who(session), theme, error }
    );
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'sign-in-branding',
    targetLabel: 'Sign-in',
    details: { logo: theme, bytes: bytes.length },
  });
  logger.info('{actor} uploaded the sign-in logo for {theme} pages', {
    component,
    ...who(session),
    theme,
  });
  return NextResponse.json(await getSignInBranding({ fresh: true }));
}

export async function DELETE(_request: NextRequest, { params }: Context): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  const { theme } = await params;
  if (!isLogoTheme(theme)) return notFound();

  try {
    const removed = await removeLogo(theme);
    if (removed) {
      recordAuditEvent({
        actorSubject: session.subject,
        action: 'settings.updated',
        targetKind: 'sign-in-branding',
        targetLabel: 'Sign-in',
        details: { logoRemoved: theme },
      });
      logger.info('{actor} removed the sign-in logo for {theme} pages', {
        component,
        ...who(session),
        theme,
      });
    }
  } catch (error) {
    logger.error(
      '{actor} removed the sign-in logo for {theme} pages, but it could not be written; nothing was removed',
      { component, ...who(session), theme, error }
    );
    return NextResponse.json({ error: 'Could not remove' }, { status: 500 });
  }
  return NextResponse.json(await getSignInBranding({ fresh: true }));
}
