import React from 'react';
import { redirect } from 'next/navigation';
import { summaryFor } from '@renkei/briefing';
import { getOrgSettings } from '@renkei/settings';
import { getBriefingPrefs } from '@renkei/user-prefs';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { listChatConnectors } from '@/lib/chat/tool-surface';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { PreferencesSectionBody } from '../section-body';
import BriefingForm from '../briefing-form';

export default async function BriefingPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/briefing`));
  const [prefs, connectors, settings] = await Promise.all([
    getBriefingPrefs(session.subject, { fresh: true }),
    listChatConnectors(session.subject).catch(() => []),
    getOrgSettings(),
  ]);
  const rules = settings.ok ? settings.val.briefingConnectors : {};
  // why: the organization can keep a connector out of a briefing, so only
  // those it may read are offered, named as the catalog names them.
  const sources = connectors.flatMap((connector) => {
    const summary = summaryFor(connector.key, rules);
    if (!summary) return [];
    const entry = CONNECTOR_CATALOG.find((found) => found.capabilityKey === connector.key);
    return [{ key: connector.key, label: entry?.label ?? connector.key, holds: summary.label }];
  });
  return (
    <PreferencesSectionBody
      title="Briefing"
      description="What your home page opens with: the things that need you, put together twice a day."
    >
      <BriefingForm
        initial={prefs}
        sources={sources}
        offForEveryone={settings.ok && !settings.val.briefingEnabled}
      />
    </PreferencesSectionBody>
  );
}
