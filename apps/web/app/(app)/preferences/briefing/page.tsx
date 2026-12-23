import React from 'react';
import { redirect } from 'next/navigation';
import { summaryFor } from '@renkei/briefing';
import { getOrgSettings } from '@renkei/settings';
import { getZonedBriefingPrefs } from '@renkei/user-prefs';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { listChatConnectors } from '@/lib/chat/tool-surface';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { resolveVoiceConfig } from '@/lib/voice/config';
import { PreferencesSectionBody } from '../section-body';
import BriefingForm from '../briefing-form';

/** Preferences › Briefing: Home's briefing, when it is written and what it reads. */
export default async function BriefingPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/briefing`));
  const [prefs, connectors, settings, voice] = await Promise.all([
    getZonedBriefingPrefs(session.subject, { fresh: true }),
    listChatConnectors(session.subject).catch(() => []),
    getOrgSettings(),
    resolveVoiceConfig(),
  ]);
  const rules = settings.ok ? settings.val.briefingConnectors : {};
  // The person's connectors a briefing may read (the organization can keep
  // one out), named as the catalog names them.
  const sources = connectors.flatMap((connector) => {
    const summary = summaryFor(connector.key, rules);
    if (!summary) return [];
    const entry = CONNECTOR_CATALOG.find((found) => found.capabilityKey === connector.key);
    return [
      {
        key: connector.key,
        label: entry?.label ?? connector.key,
        holds: summary.label,
        // The organization's words, or the built-in ones: what the person's own start from.
        standardWords: summary.lookFor,
      },
    ];
  });
  return (
    <PreferencesSectionBody
      title="Briefing"
      description="What your home page opens with: the things that need you, put together twice a day."
    >
      <BriefingForm
        initial={prefs}
        sources={sources}
        timeZone={prefs.timeZone ?? (settings.ok ? settings.val.tokenLimitTimeZone : 'UTC')}
        offForEveryone={settings.ok && !settings.val.briefingEnabled}
        voiceOffered={voice !== null}
      />
    </PreferencesSectionBody>
  );
}
