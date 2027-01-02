import { has } from '@/lib/permissions';
import React from 'react';
import { redirect } from 'next/navigation';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { keyStatusView } from '@/lib/keys/status';
import { signInMethods } from '@/lib/sign-in/methods';
import { offeredSignInProviders, passwordSignInOffered } from '@/lib/sign-in/registrations';
import SignInMethods from '../sign-in-methods';
import { PreferencesSectionBody } from '../section-body';
import EncryptionKeySection from '../encryption-key-section';
import { cardClass } from '@renkei/ui';

/**
 * Preferences › Security: how you sign in (your logins, linking another,
 * a password's second step), and the encryption key your chats and agents'
 * credentials are sealed with.
 */
export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/security`));
  // The delegate answers; unreachable, and there is nothing to show.
  const [keyStatus, methods, offered, passwords, query] = await Promise.all([
    keyStatusView(session),
    signInMethods(session.subject),
    offeredSignInProviders(),
    passwordSignInOffered(),
    searchParams,
  ]);
  const password = methods.logins.find((login) => login.provider === 'password');
  return (
    <PreferencesSectionBody
      title="Security"
      description="How you sign in, and the key that keeps what is yours sealed."
    >
      <SignInMethods
        initial={methods}
        linkable={offered.ok ? offered.val : []}
        passwordOffered={passwords}
        username={password?.name ?? ''}
        suggested={session.actor.email ?? ''}
        linked={typeof query.link === 'string' ? query.link : undefined}
      />
      {keyStatus ? (
        <EncryptionKeySection
          initial={keyStatus}
          account={session.actor.email ?? null}
          bots={has(session.permissions, 'bots.use')}
        />
      ) : (
        <p className={`${cardClass()} text-sm text-gray-600 dark:text-gray-400`}>
          Your key&rsquo;s status could not be read right now. Try again in a moment.
        </p>
      )}
    </PreferencesSectionBody>
  );
}
