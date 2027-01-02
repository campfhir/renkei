import type { Metadata } from 'next';
import { getDataStore } from '@renkei/db';
import { Badge, buttonClass, cardClass } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import SignInProviderIcon from '@/components/sign-in-provider-icon';
import { invitePath, inviteTokenOfPath, inviteView, openInvite } from '@/lib/invites/invites';
import { ROLE_LABEL } from '@/lib/projects/roles';
import { getSessionFromCookies } from '@/lib/session';
import { buttonLabel, getSignInBranding } from '@/lib/sign-in/branding';
import { PROVIDER_LABELS } from '@/lib/sign-in/providers';
import { offeredSignInProviders, passwordSignInOffered } from '@/lib/sign-in/registrations';
import { organizationSignInUrl, providerSignInUrl, signInPageUrl } from '@/lib/sign-in-url';

export const dynamic = 'force-dynamic';

// The address is the invitation: it goes to no other site as a referrer.
export const metadata: Metadata = { title: 'Invitation', referrer: 'no-referrer' };

const ROW = 'flex items-center justify-center gap-2';

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-start justify-center bg-gray-50 px-4 py-16 dark:bg-black">
      <main className={`${cardClass()} w-full max-w-sm text-center`}>{children}</main>
    </div>
  );
}

/**
 * Where an invite's link lands. Someone signed in joins as themselves,
 * with one press; anyone else picks how to sign in, and the sign-in
 * brings them onto the project (the provider's callback takes the invite
 * up). A link that was used, ended or ran out says only that.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const token = inviteTokenOfPath(invitePath((await params).token));
  const now = new Date();
  const open = token ? await openInvite(token, now) : null;
  if (!token || !open) {
    return (
      <Frame>
        <h1 className="text-lg font-semibold">This invite is no longer valid</h1>
        <p className="mt-2 text-sm text-gray-500">Ask whoever invited you for a new one.</p>
      </Frame>
    );
  }

  const here = invitePath(token);
  const session = await getSessionFromCookies();
  const me = session ? await getDataStore().identities.get(session.subject) : null;
  const offered = session ? null : await offeredSignInProviders();
  const providers = offered?.ok ? offered.val : [];
  const password = !session && (await passwordSignInOffered());
  const branding = await getSignInBranding();

  return (
    <Frame>
      <p className="text-sm text-gray-500">{open.invitedBy} invited you to</p>
      <h1 className="mt-1 text-xl font-semibold">{open.projectName}</h1>
      <p className="mt-2">
        <Badge tone="blue">{ROLE_LABEL[inviteView(open.invite, now).role]}</Badge>
      </p>
      {session ? (
        <>
          <p className="mt-5 truncate text-sm" data-testid="invite-account">
            <span className="font-medium">{me?.displayName ?? me?.email ?? session.subject}</span>
            {me?.displayName && me.email ? (
              <span className="block truncate text-gray-500">{me.email}</span>
            ) : null}
          </p>
          <form method="post" action="/api/invites/accept" className="mt-3 flex flex-col gap-2">
            <input type="hidden" name="token" value={token} />
            <button type="submit" className={buttonClass('primary', 'lg')}>
              Join
            </button>
            <a className={buttonClass('secondary', 'lg')} href={signInPageUrl(here)}>
              Use another account
            </a>
          </form>
        </>
      ) : (
        <div className="mt-5 flex flex-col gap-2">
          {providers.map((provider) => (
            <a
              key={provider}
              className={`${buttonClass('secondary', 'lg')} ${ROW}`}
              href={providerSignInUrl(provider, here)}
            >
              <SignInProviderIcon provider={provider} />
              Continue with {PROVIDER_LABELS[provider]}
            </a>
          ))}
          {password && (
            <a className={`${buttonClass('secondary', 'lg')} ${ROW}`} href={`${here}/password`}>
              <Icon path={ICONS.lock} className="h-5 w-5" />
              Continue with a password
            </a>
          )}
          <a
            className={`${buttonClass('secondary', 'lg')} ${ROW}`}
            href={organizationSignInUrl(here, false)}
          >
            <SignInProviderIcon provider="organization" />
            {buttonLabel(branding.buttonText)}
          </a>
        </div>
      )}
    </Frame>
  );
}
