import React from 'react';
import { redirect } from 'next/navigation';
import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import { getBriefingPrefs } from '@renkei/user-prefs';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { listChatConnectors } from '@/lib/chat/tool-surface';
import { CONNECTOR_CATALOG } from '@/lib/connector-catalog';
import { PreferencesSectionBody } from '../section-body';
import BriefingForm from '../briefing-form';

/** Preferences › Briefing: Home's briefing, when it is written and what it reads. */
export default async function BriefingPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/preferences/briefing`));
  const [prefs, connectors] = await Promise.all([
    getBriefingPrefs(session.subject, { fresh: true }),
    listChatConnectors(session.subject).catch(() => []),
  ]);
  // The person's connectors that offer a summary, named as the catalog names them.
  const sources = connectors.flatMap((connector) => {
    const summary = CONNECTOR_SUMMARIES[connector.key];
    if (!summary) return [];
    const entry = CONNECTOR_CATALOG.find((found) => found.capabilityKey === connector.key);
    return [{ key: connector.key, label: entry?.label ?? connector.key, holds: summary.label }];
  });
  return (
    <PreferencesSectionBody
      title="Briefing"
      description="What your home page opens with: the things that need you, put together twice a day."
    >
      <BriefingForm initial={prefs} sources={sources} />
    </PreferencesSectionBody>
  );
}
