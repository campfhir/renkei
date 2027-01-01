import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import SignInFrame from '@/components/sign-in-frame';
import { hasSecondStep, secondStepsOf } from '@/lib/sign-in/password/second-step';
import { ATTEMPT_COOKIE, attemptOf, VERIFY_PATH } from '@/lib/sign-in/password/sign-in';
import Enroll from './enroll';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Set up a second step', referrer: 'no-referrer' };

/**
 * Where a first right password lands: a password is never enough alone,
 * so a person with no second step sets one up before they are signed in.
 */
export default async function EnrollPage() {
  const attempt = await attemptOf((await cookies()).get(ATTEMPT_COOKIE)?.value, new Date());
  if (!attempt) redirect('/sign-in');
  if (attempt.stage !== 'enroll') redirect(VERIFY_PATH);
  return (
    <SignInFrame>
      <Enroll ready={hasSecondStep(await secondStepsOf(attempt.subject))} />
    </SignInFrame>
  );
}
