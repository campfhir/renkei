import { redirect } from 'next/navigation';
import { buttonClass, cardClass, Notice } from '@renkei/ui';
import SignInProviderIcon from '@/components/sign-in-provider-icon';
import { safeReturnPath } from '@/lib/return-path';
import { PROVIDER_LABELS } from '@/lib/sign-in/providers';
import { signInProblem } from '@/lib/sign-in/problems';
import { offeredSignInProviders } from '@/lib/sign-in/registrations';
import { organizationSignInUrl, providerSignInUrl } from '@/lib/sign-in-url';

export const dynamic = 'force-dynamic';

/** A button's mark and name, side by side. */
const ROW = 'flex items-center justify-center gap-2';

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Where a signed-out person picks how to sign in: the organization's own
 * provider first, then each one it offers beside it. With nothing beside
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
  if (providers.length === 0 && !problem) redirect(organizationSignInUrl(returnTo, fresh));

  return (
    <div className="flex min-h-screen items-start justify-center bg-gray-50 px-4 py-16 dark:bg-black">
      <main className={`${cardClass()} w-full max-w-sm`}>
        <h1 className="mb-4 text-xl font-semibold">Sign in to Renkei</h1>
        {problem && (
          <Notice tone="error" className="mb-4">
            {problem}
          </Notice>
        )}
        <div className="flex flex-col gap-2">
          <a
            className={`${buttonClass('primary', 'lg')} ${ROW}`}
            href={organizationSignInUrl(returnTo, fresh)}
          >
            <SignInProviderIcon provider="organization" />
            {PROVIDER_LABELS.organization}
          </a>
          {providers.map((provider) => (
            <a
              key={provider}
              className={`${buttonClass('secondary', 'lg')} ${ROW}`}
              href={providerSignInUrl(provider, returnTo)}
            >
              <SignInProviderIcon provider={provider} />
              {PROVIDER_LABELS[provider]}
            </a>
          ))}
        </div>
      </main>
    </div>
  );
}
