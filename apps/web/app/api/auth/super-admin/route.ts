/**
 * The super admin's sign-in (lib/super-admin.ts): a form post carrying
 * SUPER_ADMIN_SECRET, answered with a one-hour session that administers
 * the Organization area and nothing else. 404 when the deployment sets no
 * secret. Every use, and every refusal, is logged; a use is audited.
 */

import { NextRequest, NextResponse } from 'next/server';
import { ROLE_OPERATOR, ROLE_USER } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { logger } from '@/lib/logger';
import { createSession, sessionCookieName, sessionCookieOptions } from '@/lib/session';
import {
  SUPER_ADMIN_SESSION_SECONDS,
  SUPER_ADMIN_SUBJECT,
  verifySuperAdminSecret,
} from '@/lib/super-admin';

/** A guess is one of these: few enough that the secret's length does the rest. */
const LIMITS = {
  perClient: { limit: 5, windowMs: 60_000 },
  global: { limit: 30, windowMs: 60_000 },
};

const PAGE = '/sign-in/super-admin';

/** Back to a page of this app, by path: the browser resolves it against the address it used. */
function seeOther(path: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: path } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const form = await request.formData().catch(() => null);
  const presented = form?.get('secret');
  const verdict = verifySuperAdminSecret(typeof presented === 'string' ? presented : null);
  if (verdict === 'off') return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const limit = checkInboundLimit('sign-in/super-admin', request, LIMITS);
  if (!limit.allowed) {
    logger.warn(
      'a super admin sign-in was tried past the limit on attempts; refused, nobody was signed in',
      { component: 'auth/super-admin' }
    );
    return seeOther(`${PAGE}?problem=wait`);
  }
  if (verdict !== 'ok') {
    logger.warn(
      'a super admin sign-in was tried with the wrong secret; refused, nobody was signed in',
      { component: 'auth/super-admin' }
    );
    return seeOther(`${PAGE}?problem=refused`);
  }

  const session = await createSession(
    SUPER_ADMIN_SUBJECT,
    [ROLE_OPERATOR, ROLE_USER],
    SUPER_ADMIN_SESSION_SECONDS,
    ['admin']
  );
  if (!session.ok) {
    logger.error(
      'the super admin presented the right secret, but no session could be created; nobody was signed in',
      { component: 'auth/super-admin' }
    );
    return seeOther(`${PAGE}?problem=failed`);
  }
  recordAuditEvent({
    actorSubject: SUPER_ADMIN_SUBJECT,
    action: 'super_admin.signed_in',
    targetKind: 'session',
    targetLabel: 'Super admin',
    details: { expiresAt: session.val.expiresAt.toISOString() },
  });
  logger.warn('the super admin signed in with the deployment’s secret, for one hour', {
    component: 'auth/super-admin',
    sessionId: session.val.id,
  });

  const response = seeOther('/admin/access');
  response.cookies.set(
    sessionCookieName(),
    session.val.id,
    sessionCookieOptions(SUPER_ADMIN_SESSION_SECONDS)
  );
  return response;
}
