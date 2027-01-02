import { redirect } from 'next/navigation';
import SignInCard from '@/components/sign-in-card';
import SignInReady from '@/components/sign-in-ready';
import { safeReturnPath } from '@/lib/return-path';
import { getSignInBranding } from '@/lib/sign-in/branding';
import { signInProblem } from '@/lib/sign-in/problems';
import { offeredSignInProviders, passwordSignInOffered } from '@/lib/sign-in/registrations';
import { organizationSignInUrl, providerSignInUrl } from '@/lib/sign-in-url';
import PasswordForm from './password-form';

export const dynamic = 'force-dynamic';

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Where a signed-out person picks how to sign in: the organization's own
 * provider first, then each one it offers beside it, then an address and
 * a password where the organization keeps those. With nothing beside
 * it there is nothing to pick, and the browser goes straight on to the
 * organization's sign-in, as it did before this page existed.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const returnTo = safeReturnPath(one(query.redirect)) ?? undefined;
  const fresh = one(query.fresh) === '1';
  const problem = signInProblem(one(query.problem));

  const offered = await offeredSignInProviders();
  const providers = offered.ok ? offered.val : [];
  const password = await passwordSignInOffered();
  if (providers.length === 0 && !password && !problem) {
    redirect(organizationSignInUrl(returnTo, fresh));
  }

  return (
    <div className="flex min-h-screen items-start justify-center bg-gray-50 px-4 py-16 dark:bg-black">
      <main className="w-full max-w-sm">
        <SignInCard
          branding={await getSignInBranding()}
          organizationHref={organizationSignInUrl(returnTo, fresh)}
          providers={providers.map((provider) => ({
            provider,
            href: providerSignInUrl(provider, returnTo),
          }))}
          problem={problem}
        >
          {password ? <PasswordForm redirect={returnTo} /> : null}
        </SignInCard>
      </main>
      <SignInReady />
    </div>
  );
}
