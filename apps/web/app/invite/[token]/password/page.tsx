import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { buttonClass } from '@renkei/ui';
import SignInFrame from '@/components/sign-in-frame';
import { invitePath, inviteTokenOfPath, openInvite } from '@/lib/invites/invites';
import { passwordSignInOffered } from '@/lib/sign-in/registrations';
import { signInPageUrl } from '@/lib/sign-in-url';
import SetPassword from './set-password';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Choose a password', referrer: 'no-referrer' };

/**
 * Where an invited person who has no account elsewhere chooses a
 * password. It is for the address the invite was made for; somebody who
 * already has a password there signs in with it instead.
 */
export default async function InvitePasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!(await passwordSignInOffered())) notFound();
  const token = inviteTokenOfPath(invitePath((await params).token));
  const open = token ? await openInvite(token, new Date()) : null;
  if (!token || !open) {
    return (
      <SignInFrame className="text-center">
        <h1 className="text-lg font-semibold">This invite is no longer valid</h1>
        <p className="mt-2 text-sm text-gray-500">Ask whoever invited you for a new one.</p>
      </SignInFrame>
    );
  }
  return (
    <SignInFrame className="text-center">
      <h1 className="text-xl font-semibold">Choose a password</h1>
      <p className="mb-5 mt-1 truncate text-sm text-gray-500" data-testid="invite-email">
        {open.invite.email}
      </p>
      <SetPassword token={token} email={open.invite.email} />
      <a
        className={`${buttonClass('quiet', 'sm')} mt-3 inline-block`}
        href={signInPageUrl(invitePath(token))}
      >
        Sign in instead
      </a>
    </SignInFrame>
  );
}
