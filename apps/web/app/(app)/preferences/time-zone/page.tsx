import React from 'react';
import { redirect } from 'next/navigation';
import { getAccountPrefs, getBriefingPrefs } from '@renkei/user-prefs';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { PreferencesSectionBody } from '../section-body';
import TimeZoneForm from '../time-zone-form';
import { zoneChoices } from '../time-zone-form.model';

/** Preferences › Time zone: the clock and calendar Renkei goes by for this person. */
export default async function TimeZonePage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/time-zone`));
  const [account, briefing] = await Promise.all([
    getAccountPrefs(session.subject, { fresh: true }),
    getBriefingPrefs(session.subject, { fresh: true }),
  ]);
  return (
    <PreferencesSectionBody title="Time zone" description="The clock and calendar Renkei goes by.">
      <TimeZoneForm
        initial={account.timeZone}
        seen={briefing.timeZone}
        zones={zoneChoices(Intl.supportedValuesOf('timeZone'), account.timeZone)}
      />
    </PreferencesSectionBody>
  );
}
