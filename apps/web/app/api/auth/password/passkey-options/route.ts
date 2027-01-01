/**
 * What the browser is asked before a passkey is used or made.
 *
 *   POST { device?: 'phone' } → { options }
 *
 * For an attempt awaiting its second step, a challenge for one of the
 * person's passkeys; for one setting a second step up, what a new
 * passkey is made with — on this device, or with `device: 'phone'` on a
 * phone that scans the browser's own code. The challenge is kept on the attempt: the answer
 * must be to the one handed out last.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { recordOrNull } from '@renkei/guards';
import {
  attemptFrom,
  attemptOver,
  passwordSignInRefusal,
  refuse,
  siteFrom,
} from '@/lib/sign-in/password/http';
import {
  passkeyAuthenticationOptions,
  passkeyRegistrationOptions,
} from '@/lib/sign-in/password/second-step';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await passwordSignInRefusal(request);
  if (refusal) return refusal;
  const attempt = await attemptFrom(request, new Date());
  if (!attempt) return attemptOver();
  const site = await siteFrom(request);
  if (!site) return refuse(500, 'Could not start');

  const store = getDataStore();
  let options;
  if (attempt.stage === 'enroll') {
    const me = await store.identities.get(attempt.subject);
    const account = me?.email || attempt.subject;
    options = await passkeyRegistrationOptions(
      attempt.subject,
      { name: me?.displayName || account, account },
      site,
      recordOrNull(await request.json().catch(() => null))?.device === 'phone'
    );
  } else {
    options = await passkeyAuthenticationOptions(attempt.subject, site);
  }
  await store.passwordLogins.setAttemptChallenge(attempt.id, options.challenge);
  return NextResponse.json({ options });
}
