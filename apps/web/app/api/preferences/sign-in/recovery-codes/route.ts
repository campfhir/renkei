/**
 * New recovery codes in place of the ones you had.
 *
 *   POST → { methods, recoveryCodes }
 *
 * Shown once: only hashes are kept. The old ones stop working.
 */

import { NextResponse } from 'next/server';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { answered, personChangingSignIn } from '@/lib/sign-in/methods-route';
import { issueRecoveryCodes } from '@/lib/sign-in/password/second-step';

export async function POST(): Promise<NextResponse> {
  const session = await personChangingSignIn('their recovery codes');
  if (session instanceof NextResponse) return session;
  const recoveryCodes = await issueRecoveryCodes(session.subject);
  logger.info('{actor} made new recovery codes; the old ones no longer work', {
    component: 'preferences/sign-in',
    ...who(session),
  });
  return answered(session.subject, { ok: true }, { recoveryCodes });
}
