/**
 * The organization's registrations with the providers people may sign in
 * through beside its own: Microsoft, Google, GitHub. Operator-only.
 *
 *   GET    → { providers: [{ provider, label, callbackUrl, registered, clientId, enabled }], password }
 *   PUT    { provider, clientId, clientSecret?, enabled } → registers or changes one;
 *          a secret left out keeps the stored one
 *   PUT    { provider: 'password', enabled } → lets people sign in with a password
 *          Renkei keeps, or stops it; there is nothing to register
 *   DELETE ?provider= → forgets one
 *
 * A secret is written and never read back. Changing who may be vouched
 * for needs a recent sign-in, as replacing the identity provider does.
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordOrNull } from '@renkei/guards';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import type { Session } from '@/lib/session';
import { isExternalProvider, PASSWORD_PROVIDER, PROVIDER_LABELS } from '@/lib/sign-in/providers';
import {
  listedSignInProviders,
  passwordSignInOffered,
  removeSignInRegistration,
  saveSignInRegistration,
  setPasswordSignIn,
} from '@/lib/sign-in/registrations';

const RECENT_SIGN_IN_MS = 15 * 60 * 1000;
const MAX_LENGTH = 1024;

const unauthorized = () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

function staleSignIn(session: Session): NextResponse | null {
  if (session.createdAt && Date.now() - session.createdAt.getTime() <= RECENT_SIGN_IN_MS) {
    return null;
  }
  logger.warn(
    '{actor} tried to change a sign-in provider on a sign-in older than 15 minutes; refused, nothing was changed',
    { component: 'api/admin/sign-in-providers', ...who(session) }
  );
  return NextResponse.json(
    {
      error:
        'Changing a sign-in provider needs a recent sign-in. Sign out, sign in again and retry.',
      code: 'reauthentication_required',
    },
    { status: 403 }
  );
}

/** Password sign-in has a switch and nothing else. */
async function switchPasswords(session: Session, enabled: unknown): Promise<NextResponse> {
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 });
  }
  const saved = await setPasswordSignIn(enabled, new Date());
  if (!saved.ok) {
    logger.error(
      '{actor} switched password sign-in {state}, but it could not be written; nothing was saved',
      { component: 'api/admin/sign-in-providers', ...who(session), state: enabled ? 'on' : 'off' }
    );
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'sign-in-provider',
    targetLabel: 'Password',
    details: { enabled },
  });
  logger.info('{actor} switched password sign-in {state}', {
    component: 'api/admin/sign-in-providers',
    ...who(session),
    state: enabled ? 'on' : 'off',
  });
  return NextResponse.json({ provider: PASSWORD_PROVIDER, enabled });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  const origin = await getOrigin(request);
  const providers = await listedSignInProviders(origin.ok ? origin.val : '');
  if (!providers.ok) {
    logger.error(
      '{actor} opened the sign-in providers, but they could not be read; the page got a 500',
      { component: 'api/admin/sign-in-providers', ...who(session) }
    );
    return NextResponse.json({ error: 'Could not read' }, { status: 500 });
  }
  return NextResponse.json({ providers: providers.val, password: await passwordSignInOffered() });
}

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  const stale = staleSignIn(session);
  if (stale) return stale;

  const body = recordOrNull(await request.json().catch(() => null));
  if (!body) return NextResponse.json({ error: 'JSON body required' }, { status: 400 });
  const { provider, clientId, clientSecret, enabled } = body;
  if (provider === PASSWORD_PROVIDER) return switchPasswords(session, enabled);
  if (typeof provider !== 'string' || !isExternalProvider(provider)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
  }
  if (typeof clientId !== 'string' || !clientId.trim() || clientId.length > MAX_LENGTH) {
    return NextResponse.json({ error: 'A client id is required' }, { status: 400 });
  }
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 });
  }
  if (clientSecret !== undefined && (typeof clientSecret !== 'string' || !clientSecret)) {
    return NextResponse.json({ error: 'The client secret must be text' }, { status: 400 });
  }
  if (typeof clientSecret === 'string' && clientSecret.length > MAX_LENGTH) {
    return NextResponse.json({ error: 'The client secret is too long' }, { status: 400 });
  }
  const label = PROVIDER_LABELS[provider];

  const saved = await saveSignInRegistration(
    { provider, clientId: clientId.trim(), clientSecret, enabled },
    new Date()
  );
  if (!saved.ok) {
    logger.error(
      '{actor} saved sign-in through {provider}, but the registration could not be written; nothing was saved: {error}',
      {
        component: 'api/admin/sign-in-providers',
        ...who(session),
        provider: label,
        error: saved.err.type,
      }
    );
    return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  }
  if (!saved.val) {
    return NextResponse.json({ error: 'A client secret is required' }, { status: 400 });
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'settings.updated',
    targetKind: 'sign-in-provider',
    targetLabel: label,
    details: { enabled, secretReplaced: clientSecret !== undefined },
  });
  logger.info('{actor} saved sign-in through {provider}, switched {state}', {
    component: 'api/admin/sign-in-providers',
    ...who(session),
    provider: label,
    state: enabled ? 'on' : 'off',
  });
  return NextResponse.json({ provider, registered: true, clientId: clientId.trim(), enabled });
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  const session = await checkAccess([ROLE_OPERATOR]);
  if (!session) return unauthorized();
  const stale = staleSignIn(session);
  if (stale) return stale;

  const provider = new URL(request.url).searchParams.get('provider') ?? '';
  if (!isExternalProvider(provider)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 400 });
  }
  const label = PROVIDER_LABELS[provider];
  const removed = await removeSignInRegistration(provider);
  if (!removed.ok) {
    logger.error(
      '{actor} removed sign-in through {provider}, but the registration could not be deleted; it is still there',
      { component: 'api/admin/sign-in-providers', ...who(session), provider: label }
    );
    return NextResponse.json({ error: 'Could not remove' }, { status: 500 });
  }
  if (removed.val) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'settings.updated',
      targetKind: 'sign-in-provider',
      targetLabel: label,
      details: { removed: true },
    });
    logger.info('{actor} removed sign-in through {provider}', {
      component: 'api/admin/sign-in-providers',
      ...who(session),
      provider: label,
    });
  }
  return NextResponse.json({ provider, registered: false });
}
