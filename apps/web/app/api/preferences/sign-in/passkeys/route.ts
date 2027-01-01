/**
 * Add a passkey to your own sign-in.
 *
 *   POST { options: true, device?: 'phone' } → { options }   what the browser makes it with
 *   POST { passkey, name? }                  → { methods, recoveryCodes? }
 *
 * The challenge waits in a cookie only this route reads. Someone with no
 * recovery codes left is given new ones with their new passkey.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import {
  answered,
  PASSKEY_CHALLENGE_COOKIE,
  passkeyChallengeOptions,
  personChangingSignIn,
  refuse,
} from '@/lib/sign-in/methods-route';
import {
  addPasskey,
  issueRecoveryCodes,
  passkeyRegistrationOptions,
  siteOf,
} from '@/lib/sign-in/password/second-step';
import { getDataStore } from '@renkei/db';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await personChangingSignIn('their passkeys');
  if (session instanceof NextResponse) return session;
  const origin = await getOrigin(request);
  if (!origin.ok) return refuse(500, 'Could not start');
  const site = siteOf(origin.val);
  const body = recordOrNull(await request.json().catch(() => null));
  const { subject } = session;

  if (body?.options === true) {
    const account = session.actor.email ?? subject;
    const options = await passkeyRegistrationOptions(
      subject,
      { name: session.actor.displayName ?? account, account },
      site,
      body.device === 'phone'
    );
    const response = NextResponse.json({ options });
    response.cookies.set(PASSKEY_CHALLENGE_COOKIE, options.challenge, passkeyChallengeOptions(300));
    return response;
  }

  const challenge = request.cookies.get(PASSKEY_CHALLENGE_COOKIE)?.value;
  const name = isString(body?.name) ? body.name : '';
  const added =
    challenge && body?.passkey !== undefined
      ? await addPasskey(subject, body.passkey, challenge, site, name)
      : false;
  let response: NextResponse;
  if (added) {
    const store = getDataStore().passwordLogins;
    const recoveryCodes =
      (await store.recoveryCodesLeft(subject)) === 0
        ? await issueRecoveryCodes(subject)
        : undefined;
    recordAuditEvent({
      actorSubject: subject,
      action: 'user.second_step_added',
      details: { kind: 'a passkey' },
    });
    logger.info('{actor} added a passkey to their sign-in', {
      component: 'preferences/sign-in',
      ...who(session),
    });
    response = await answered(subject, { ok: true }, recoveryCodes ? { recoveryCodes } : {});
  } else {
    response = refuse(400, 'That passkey could not be saved.');
  }
  // A challenge is answered once.
  response.cookies.set(PASSKEY_CHALLENGE_COOKIE, '', passkeyChallengeOptions(0));
  return response;
}
