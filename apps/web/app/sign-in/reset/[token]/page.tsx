import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import SignInFrame from '@/components/sign-in-frame';
import SignInReady from '@/components/sign-in-ready';
import { openPasswordReset } from '@/lib/sign-in/password/reset';
import { passwordSignInOffered } from '@/lib/sign-in/registrations';
import ResetPassword from './reset-password';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer' };

/**
 * Where a reset link leads: a new password for the login the link is
 * for. The link is the credential; it signs nobody in.
 */
export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!(await passwordSignInOffered())) notFound();
  const { token } = await params;
  const open = await openPasswordReset(token, new Date());
  if (!open) {
    return (
      <SignInFrame className="text-center">
        <h1 className="text-lg font-semibold">This link is no longer valid</h1>
        <p className="mt-2 text-sm text-gray-500">Ask an administrator for a new one.</p>
      </SignInFrame>
    );
  }
  return (
    <SignInFrame className="text-center">
      <h1 className="text-xl font-semibold">Choose a new password</h1>
      <p className="mb-5 mt-1 truncate text-sm text-gray-500" data-testid="reset-username">
        {open.username}
      </p>
      <ResetPassword token={token} username={open.username} />
      <SignInReady />
    </SignInFrame>
  );
}
