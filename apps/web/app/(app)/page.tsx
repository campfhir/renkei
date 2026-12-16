import React from 'react';
import { redirect } from 'next/navigation';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import AutoRefresh from '@/components/auto-refresh';
import { getIdentityDisplay } from '@/lib/identity';
import { waitingTitles } from '@/lib/notifications/waiting';
import HomeBriefing from './home-briefing';

/**
 * why: `?archived=1` and `?page=` are the card feed's old address on this
 * page, so they are sent on to Notifications, where the cards now live.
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

  // why: a count Home cannot read is a line Home does not show: the cards are
  // still in Notifications, which says so itself when it cannot read them.
  const waiting = await wrapAsync(() => waitingTitles(session.subject), 'DB_ERROR' as const);
  const identity = await getIdentityDisplay(session.subject);

  return (
    <>
      {/* why: what waits on the person changes from outside this page (an agent
          pausing for a go-ahead, a sweep suggesting something). Refreshing
          the server component keeps the line a direct read. */}
      <AutoRefresh />
      <HomeBriefing name={identity?.displayName ?? null} waiting={waiting.ok ? waiting.val : []} />
    </>
  );
}
