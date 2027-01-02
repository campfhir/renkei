import React from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getOrgSettings } from '@renkei/settings';
import { getOrgAppThemes, getOrgCodeThemes } from '@renkei/user-prefs';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { listSizeRequests } from '@/lib/code/size-requests';
import { listHighRiskToolGroups } from '@/lib/chat/permission-catalog';
import CodeThemesEditor from '@/components/code-themes-editor';
import AppThemesEditor from '@/components/app-themes-editor';
import HighRiskForm from '../../../preferences/high-risk-form';
import { SETTINGS_HREF, settingsGroup } from '../../admin-nav.model';
import { editableSettings } from '../editable-settings';
import { SettingsForm } from '../settings-form';
import { SizeRequests } from '../size-requests';

/**
 * One group of Settings: the parts of the form the group holds, saved
 * together, and under them whatever else belongs with it and saves on
 * its own — the locked tools under Safety, the code themes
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
