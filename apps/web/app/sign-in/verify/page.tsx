import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import SignInFrame from '@/components/sign-in-frame';
import { secondStepsOf } from '@/lib/sign-in/password/second-step';
import { ATTEMPT_COOKIE, attemptOf, ENROLL_PATH } from '@/lib/sign-in/password/sign-in';
import SecondStep from './second-step';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Second step', referrer: 'no-referrer' };

/**
 * Where a right password lands: the second step. Without an attempt in
 * hand there is nothing to finish, and the sign-in starts over.
 */
export default async function SecondStepPage() {
  const attempt = await attemptOf((await cookies()).get(ATTEMPT_COOKIE)?.value, new Date());
  if (!attempt) redirect('/sign-in');
  if (attempt.stage === 'enroll') redirect(ENROLL_PATH);
  return (
    <SignInFrame>
      <SecondStep available={await secondStepsOf(attempt.subject)} />
    </SignInFrame>
  );
}
