/**
 * Setting a second step up, for someone whose password was right and who
 * has none yet. They are signed in only when it is done.
 *
 *   POST { start: 'totp' }          → { secret, uri }   a secret for an authenticator app
 *   POST { totp }                   → { recoveryCodes } the app's first code proves it has the secret
 *   POST { passkey, name? }         → { recoveryCodes } the passkey the browser made
 *   POST { finish: true }           → { next }          signed in
 *
 * The recovery codes are shown once, when the first second step is set
 * up. More passkeys, or an app beside one, are added once signed in.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorAttrs, getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import {
  attemptFrom,
  attemptOver,
  passwordSignInRefusal,
  refuse,
  signedIn,
  siteFrom,
} from '@/lib/sign-in/password/http';
import {
  addPasskey,
  beginTotp,
  confirmTotp,
  hasSecondStep,
  issueRecoveryCodes,
  secondStepsOf,
} from '@/lib/sign-in/password/second-step';
import { finishSignIn } from '@/lib/sign-in/password/sign-in';

const component = 'auth/password';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await passwordSignInRefusal(request);
  if (refusal) return refusal;
  const now = new Date();
  const attempt = await attemptFrom(request, now);
  if (!attempt || attempt.stage !== 'enroll') return attemptOver();
  const body = recordOrNull(await request.json().catch(() => null));
  const { subject } = attempt;
  const actor = await actorAttrs(subject);
  const store = getDataStore();

  if (body?.finish === true) {
    const done = await finishSignIn(attempt, now);
    if (!done.ok) {
      if (done.reason === 'no-second-step') return refuse(409, 'Set a second step up first.');
      if (done.reason === 'deactivated') {
        return refuse(403, 'This account is deactivated. Ask an administrator.');
      }
      logger.error(
        '{actor} set their second step up, but no session could be made; nobody was signed in',
        { component, ...actor }
      );
      return refuse(500, 'Could not sign in');
    }
    recordAuditEvent({
      actorSubject: subject,
      action: 'user.signed_in',
      details: { provider: 'password', secondStep: 'just set up' },
    });
    logger.info(
      '{actor} finished signing in with a password for the first time; sent to {redirect}',
      {
        component,
        ...actor,
        redirect: done.landing,
      }
    );
    return signedIn(done.sessionId, done.landing);
  }

  if (hasSecondStep(await secondStepsOf(subject))) {
    return refuse(409, 'Your second step is already set up.');
  }

  if (body?.start === 'totp') {
    const me = await store.identities.get(subject);
    const begun = await beginTotp(subject, me?.email || subject);
    if (!begun) return refuse(500, 'Could not start');
    return NextResponse.json(begun);
  }

  let by: string;
  if (isString(body?.totp)) {
    by = 'an authenticator app';
    if (!(await confirmTotp(subject, body.totp, now)))
      return refuse(400, 'That code is not right.');
  } else if (body?.passkey !== undefined) {
    by = 'a passkey';
    const site = await siteFrom(request);
    const name = isString(body.name) ? body.name : '';
    const added =
      site && attempt.challenge
        ? await addPasskey(subject, body.passkey, attempt.challenge, site, name)
        : false;
    await store.passwordLogins.setAttemptChallenge(attempt.id, null);
    if (!added) return refuse(400, 'That passkey could not be saved.');
  } else {
    return refuse(400, 'Nothing to set up.');
  }

  const recoveryCodes = await issueRecoveryCodes(subject);
  recordAuditEvent({
    actorSubject: subject,
    action: 'user.second_step_added',
    details: { kind: by },
  });
  logger.info('{actor} set {by} up as the second step of their sign-in', {
    component,
    ...actor,
    by,
  });
  return NextResponse.json({ recoveryCodes });
}
