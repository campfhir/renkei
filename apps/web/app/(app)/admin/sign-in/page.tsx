import React from 'react';
import { redirect } from 'next/navigation';
import { Badge, cardClass } from '@renkei/ui';
import CoachTarget from '@/components/coach-marks/anchor';
import SignInProviderIcon from '@/components/sign-in-provider-icon';
import { requirePermissions } from '@/lib/access';
import { getOrigin } from '@/lib/get-origin';
import { observedIdpGroups } from '@/lib/identity';
import { buttonLabel, getSignInBranding } from '@/lib/sign-in/branding';
import {
  listedSignInProviders,
  offeredSignInProviders,
  passwordSignInOffered,
} from '@/lib/sign-in/registrations';
import { getTenantOidcSummary } from '@/lib/tenant-operations';
import PasswordForm from '../../../sign-in/password-form';
import SignInBrandingCard from './branding';
import IdentityForm from './identity-form';
import SignInProviders from './sign-in-providers';

export const dynamic = 'force-dynamic';

/**
 * Organization › Sign-in: the ways people sign in (the organization's
 * own provider and its claims, the providers offered beside it,
 * passwords) and how the sign-in page shows the organization's.
 */
export default async function SignInPage(): Promise<React.ReactNode> {
  const session = await requirePermissions(['organization.manage']);
  if (!session) redirect('/admin');

  const origin = await getOrigin();
  const [oidcResult, observedGroups, providers, password, offered, branding] = await Promise.all([
    getTenantOidcSummary(),
    observedIdpGroups('', 10_000),
    listedSignInProviders(origin.ok ? origin.val : ''),
    passwordSignInOffered(),
    offeredSignInProviders(),
    getSignInBranding({ fresh: true }),
  ]);
  const oidc = oidcResult.ok ? oidcResult.val : null;

  return (
    <div className="max-w-4xl">
      <h1 className="mb-4 text-xl font-bold">Sign-in</h1>
      <CoachTarget as="section" name="admin-sign-in-providers" className={`${cardClass()} text-sm`}>
        <SignInProviders
          initial={providers.ok ? providers.val : []}
          password={password}
          organization={
            <>
              <div className="flex items-center gap-2">
                <SignInProviderIcon provider="organization" />
                <span className="font-medium">{buttonLabel(branding.buttonText)}</span>
                {oidcResult.ok ? (
                  <Badge tone={oidc ? 'green' : 'amber'}>
                    {oidc ? 'Configured' : 'Not configured'}
                  </Badge>
                ) : (
                  <Badge tone="red">Could not read</Badge>
                )}
              </div>
              {oidc && (
                <>
                  <code className="mt-2 block break-all text-xs text-gray-600 dark:text-gray-400">
                    {oidc.issuer}
                  </code>
                  <IdentityForm
                    initial={{
                      roleClaim: oidc.roleClaim ?? '',
                      operatorIdpValue: oidc.operatorIdpValue ?? '',
                      userIdpValue: oidc.userIdpValue ?? '',
                      groupsClaim: oidc.groupsClaim ?? '',
                    }}
                    observedGroups={observedGroups.length}
                  />
                </>
              )}
            </>
          }
        />
      </CoachTarget>
      <SignInBrandingCard
        initial={branding}
        providers={offered.ok ? offered.val : []}
        password={password ? <PasswordForm redirect={undefined} /> : null}
      />
    </div>
  );
}
