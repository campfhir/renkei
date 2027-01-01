import React from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getOrgSettings } from '@renkei/settings';
import { getOrgAppThemes, getOrgCodeThemes } from '@renkei/user-prefs';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { listSizeRequests } from '@/lib/code/size-requests';
import { observedIdpGroups } from '@/lib/identity';
import { getTenantOidcSummary } from '@/lib/tenant-operations';
import { getOrigin } from '@/lib/get-origin';
import { listedSignInProviders, passwordSignInOffered } from '@/lib/sign-in/registrations';
import { listHighRiskToolGroups } from '@/lib/chat/permission-catalog';
import CoachTarget from '@/components/coach-marks/anchor';
import CodeThemesEditor from '@/components/code-themes-editor';
import AppThemesEditor from '@/components/app-themes-editor';
import HighRiskForm from '../../../preferences/high-risk-form';
import { SETTINGS_HREF, settingsGroup } from '../../admin-nav.model';
import { editableSettings } from '../editable-settings';
import IdentityForm from '../identity-form';
import SignInProviders from '../sign-in-providers';
import MailSetup from '../mail-setup';
import { mailSetup } from '@/lib/message-service/setup';
import SignInProviderIcon from '@/components/sign-in-provider-icon';
import { PROVIDER_LABELS } from '@/lib/sign-in/providers';
import { SettingsForm } from '../settings-form';
import { SizeRequests } from '../size-requests';
import { Badge, cardClass } from '@renkei/ui';

/**
 * One group of Settings: the parts of the form the group holds, saved
 * together, and under them whatever else belongs with it and saves on
 * its own — the locked tools under Safety, sign-in and the code themes
 * under General, the checkout size requests under Sandbox & code. Each page reads only what
 * it shows.
 */
export default async function SettingsGroupPage({
  params,
}: {
  params: Promise<{ group: string }>;
}): Promise<React.ReactNode> {
  const access = await checkAccess([ROLE_OPERATOR]);
  if (!access) {
    redirect(`/admin`);
  }
  const group = settingsGroup((await params).group);
  if (!group) notFound();

  const settingsResult = await getOrgSettings();
  if (!settingsResult.ok) {
    return (
      <div>
        <h2 className="mb-2 text-lg font-semibold">Error</h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">Could not read org settings.</p>
      </div>
    );
  }
  const settings = settingsResult.val;

  return (
    <div className="max-w-3xl">
      <p className="mb-1 hidden text-sm text-gray-500 lg:block dark:text-gray-400">
        <Link href={SETTINGS_HREF} className="hover:underline">
          Settings
        </Link>
      </p>
      <h1 className="mb-1 text-xl font-bold">{group.label}</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        {group.blurb}. Changes take effect within a minute and are recorded in the{' '}
        <Link href={`/admin/audit`} className="text-blue-600 hover:underline dark:text-blue-400">
          audit trail
        </Link>
        .
      </p>

      <SettingsForm initial={editableSettings(settings)} parts={group.parts} />

      {group.id === 'safety' ? (
        <LockedTools
          subject={access.subject}
          roles={access.roles}
          locked={settings.lockedHighRiskTools}
        />
      ) : null}
      {group.id === 'sandbox' ? <SizeRequests requests={await listSizeRequests()} /> : null}
      {group.id === 'general' ? <Identity /> : null}
      {group.id === 'general' ? <Mail me={access.actor.email ?? ''} /> : null}
      {group.id === 'general' ? (
        <div id="app-themes" className="mt-4 scroll-mt-20">
          <AppThemesEditor init={await getOrgAppThemes({ fresh: true })} />
        </div>
      ) : null}
      {group.id === 'general' ? (
        <div id="code-themes" className="mt-4 scroll-mt-20">
          <CodeThemesEditor init={{ owner: 'org', org: await getOrgCodeThemes({ fresh: true }) }} />
        </div>
      ) : null}
    </div>
  );
}

async function LockedTools({
  subject,
  roles,
  locked,
}: {
  subject: string;
  roles: string[];
  locked: string[];
}): Promise<React.ReactNode> {
  // Every act tool this operator can see: the locked list names tools
  // across connectors, and one locked elsewhere is still said below it.
  const toolGroups = await listHighRiskToolGroups(subject, roles, 'org').catch(() => []);
  return (
    <div id="locked-high-risk-tools" className="mt-6 scroll-mt-20">
      <HighRiskForm kind="org" groups={toolGroups} locked={locked} />
    </div>
  );
}

async function Mail({ me }: { me: string }): Promise<React.ReactNode> {
  const origin = await getOrigin();
  return <MailSetup initial={await mailSetup(origin.ok ? origin.val : '')} me={me} />;
}

async function Identity(): Promise<React.ReactNode> {
  const origin = await getOrigin();
  const [oidcResult, observedGroups, providers, password] = await Promise.all([
    getTenantOidcSummary(),
    observedIdpGroups('', 10_000),
    listedSignInProviders(origin.ok ? origin.val : ''),
    passwordSignInOffered(),
  ]);
  const oidc = oidcResult.ok ? oidcResult.val : null;
  return (
    <CoachTarget
      as="section"
      name="admin-settings-identity"
      className={`${cardClass()} mt-4 text-sm`}
    >
      <h2
        id="settings-identity"
        className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500"
      >
        Identity
      </h2>
      <SignInProviders
        initial={providers.ok ? providers.val : []}
        password={password}
        organization={
          <>
            <div className="flex items-center gap-2">
              <SignInProviderIcon provider="organization" />
              <span className="font-medium">{PROVIDER_LABELS.organization}</span>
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
  );
}
