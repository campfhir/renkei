import React from 'react';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getDataStore, type ActionableItemRecord } from '@renkei/db';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import AutoRefresh from '@/components/auto-refresh';
import NotificationsList, { type NotificationCard } from './notifications-list';
import CoachTarget from '@/components/coach-marks/anchor';
import ActionableCards, { type ActionableItemRow } from '../cards';
import ActionableFeed from '../actionable-feed';

/**
 * What needs you, and what your agents have been doing.
 *
 * "Needs you" leads: the cards waiting on the person's decision (an
 * agent's go-ahead, a question, a suggested action), each with what it
 * would do and the buttons that decide it. `?archived=1` widens it to the
 * full history, archived cards included; `?page=` pages through it,
 * CARDS_PAGE_SIZE at a time. With nothing waiting it is one quiet line
 * with the way to that history. Under it, what happened.
 *
 * A server component reading the database directly, and `<AutoRefresh/>`
 * rather than a second poller — the same reasoning the card feed uses: the
 * page stays a plain query, with no duplicate of it hiding in an API route
 * and no loading flash on refresh. The corner toasts are the live surface;
 * this is the one you come to on purpose. The rows render through a client
 * component (notifications-list) because the feed is interactive now —
 * selection, swipe-to-delete, per-card menus.
 */

const PAGE_SIZE = 100;

/** How many cards a page of "Needs you" shows: a full history can run
 * into the hundreds, and rendering all of it (evidence blocks, action
 * buttons and all) on every toggle was most of what made it slow. */
const CARDS_PAGE_SIZE = 10;

/** A stored card as the card component reads it. */
function toCardRow(item: ActionableItemRecord): ActionableItemRow {
  return {
    id: item.id,
    source: item.source,
    kind: item.kind,
    status: item.status,
    title: item.title,
    summary: item.summary,
    evidence: item.evidence,
    result: item.result,
    suggested_action: item.suggestedAction,
    run_id: item.runId,
    agent_id: item.agentId,
    archived_at: item.archivedAt,
    agent_name: item.agentName,
  };
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ archived?: string; page?: string }>;
}): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) redirect(signInUrl(`/notifications`));

  const asked = await searchParams;
  const showArchived = asked.archived === '1';
  const requestedPage = Number.parseInt(asked.page ?? '1', 10);
  const cardsPage = Number.isFinite(requestedPage) && requestedPage > 1 ? requestedPage : 1;
  // One extra row, never rendered, just to answer "is there another page?".
  const cardsRead = await wrapAsync(
    () =>
      getDataStore().actionableItems.listVisible(session.subject, {
        limit: CARDS_PAGE_SIZE + 1,
        offset: (cardsPage - 1) * CARDS_PAGE_SIZE,
        includeArchived: showArchived,
      }),
    'DB_ERROR' as const
  );
  const fetchedCards: ActionableItemRow[] = cardsRead.ok ? cardsRead.val.map(toCardRow) : [];
  const moreCards = fetchedCards.length > CARDS_PAGE_SIZE;
  const items = moreCards ? fetchedCards.slice(0, CARDS_PAGE_SIZE) : fetchedCards;
  // Nothing waiting and nothing asked for: no heading, no empty words, one link to the history.
  const nothingWaiting = cardsRead.ok && items.length === 0 && !showArchived && cardsPage === 1;

  // One extra row, never rendered, just to answer "is there more?" without
  // a second count query — PAGE_SIZE + 1 rows back means yes. Own rows
  // only, and structurally so: no parameter here can name another subject.
  //
  // A person can have more unread notifications than fit in PAGE_SIZE — the
  // ones past it never render, so they can never be clicked read one at a
  // time. "Mark all as read" has to reach every one of them, which means
  // knowing the true total, not just what's on the page.
  const store = getDataStore().notifications;
  const read = await wrapAsync(
    () =>
      Promise.all([
        store.list(session.subject, { limit: PAGE_SIZE + 1 }),
        store.countUnread(session.subject),
      ]),
    'DB_ERROR' as const
  );
  const [fetched, unreadCount] = read.ok ? read.val : [[], 0];
  const hasMore = fetched.length > PAGE_SIZE;
  const rows = hasMore ? fetched.slice(0, PAGE_SIZE) : fetched;

  const cards: NotificationCard[] = rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    connector: row.connector,
    entity: row.entity,
    headline: row.headline,
    refUrl: row.refUrl,
    agentId: row.agentId,
    agentName: row.agentName,
    runId: row.runId,
    meta: row.meta,
    unread: row.readAt === null,
    createdAt: row.createdAt.toISOString(),
  }));

  return (
    <div className="mx-auto max-w-3xl">
      <AutoRefresh />
      <h1 className="mb-1 text-xl font-bold">Notifications</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        What is waiting on your decision, what your agents and batch jobs did, and what happened to
        your deployments: the things that changed something, not every step they took.{' '}
        <CoachTarget name="notifications-preferences-link" as="span">
          <Link
            href={`/preferences/notifications`}
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            Choose what appears here
          </Link>
        </CoachTarget>
        .
      </p>

      {nothingWaiting ? null : (
        <section aria-labelledby="needs-you" className="mb-10">
          <ActionableFeed showArchived={showArchived} page={cardsPage} hasMore={moreCards}>
            {cardsRead.ok ? (
              <ActionableCards
                items={items}
                subject={session.subject}
                showArchived={showArchived}
              />
            ) : (
              <p className="text-sm text-red-700 dark:text-red-300">
                Unable to connect to the database. Please try again later.
              </p>
            )}
          </ActionableFeed>
        </section>
      )}

      {nothingWaiting ? null : <h2 className="mb-3 text-lg font-semibold">What happened</h2>}
      {cards.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500 dark:border-gray-700">
          Nothing yet. When one of your agents files a ticket or sends a message, it lands here.
        </p>
      ) : (
        <NotificationsList rows={cards} unreadCount={unreadCount} initialHasMore={hasMore} />
      )}

      {nothingWaiting ? (
        <p className="mt-6 text-sm text-gray-600 dark:text-gray-400">
          Nothing is waiting on your decision.{' '}
          <Link
            href="/notifications?archived=1"
            className="text-blue-600 hover:underline dark:text-blue-400"
          >
            Show archived
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}
