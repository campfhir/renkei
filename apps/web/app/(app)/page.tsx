import React from 'react';
import { redirect } from 'next/navigation';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import { tenantBlobStoreConfigured } from '@renkei/blob-store';
import { getOrgSettings } from '@renkei/settings';
import AutoRefresh from '@/components/auto-refresh';
import { getIdentityDisplay } from '@/lib/identity';
import { waitingTitles } from '@/lib/notifications/waiting';
import { listChatModelsFor } from '@/lib/chat/models';
import { preferredChatModelId } from '@/lib/chat/preferred-model';
import { loadVoiceAvailability } from '@/lib/voice/availability';
import HomeBriefing from './home-briefing';

/**
 * Where a signed-in user lands: their briefing, with the chat box docked
 * under it (home-briefing.tsx). The cards that wait on their decision live
 * at the top of Notifications; Home says only that some are waiting, and
 * links there. `?archived=1` and `?page=` are the card feed's old address
 * on this page, and are sent on to it.
 */
export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string; page?: string }>;
}): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/`));
  }

  const asked = await searchParams;
  if (asked.archived !== undefined || asked.page !== undefined) {
    const query = new URLSearchParams();
    if (asked.archived) query.set('archived', asked.archived);
    if (asked.page) query.set('page', asked.page);
    redirect(`/notifications?${query.toString()}`);
  }

  // A count Home cannot read is a line Home does not show: the cards are
  // still in Notifications, which says so itself when it cannot read them.
  const waiting = await wrapAsync(() => waitingTitles(session.subject), 'DB_ERROR' as const);
  const [identity, voice, models, preferred, uploads, settings] = await Promise.all([
    getIdentityDisplay(session.subject),
    loadVoiceAvailability(session.subject),
    // Unread, Home has no model picker and the chat starts as any new one does.
    wrapAsync(() => listChatModelsFor(session.subject), 'DB_ERROR' as const),
    wrapAsync(() => preferredChatModelId(session.subject, null), 'DB_ERROR' as const),
    // Unread, Home takes no files; a chat still does.
    wrapAsync(() => tenantBlobStoreConfigured(), 'DB_ERROR' as const),
    getOrgSettings(),
  ]);

  return (
    <>
      {/*
        What waits on the person changes from OUTSIDE this page: an agent
        pausing for a go-ahead, a sweep suggesting something. Refreshing
        the server component keeps the line a direct read.
      */}
      <AutoRefresh />
      <HomeBriefing
        name={identity?.displayName ?? null}
        waiting={waiting.ok ? waiting.val : []}
        voice={voice}
        models={models.ok ? models.val : []}
        preferredModelId={preferred.ok ? preferred.val : null}
        uploads={uploads.ok && uploads.val}
        massUploadThreshold={settings.ok ? settings.val.massUploadThreshold : 10}
      />
    </>
  );
}
