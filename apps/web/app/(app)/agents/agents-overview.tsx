import React from 'react';
import Link from 'next/link';
import BotFace from '@/components/bot-face';
import { Pager } from '@/components/data-table';
import { fillerRows, type ListPage } from './agents-page.model';
import {
  overviewHeadline,
  waitingLines,
  type Overview,
  type OverviewRow,
  type OverviewState,
} from './agents-overview.model';
import { badgeClass, buttonClass, cardClass, noticeClass, type BadgeTone } from '@renkei/ui';

/**
 * The two pieces over the bot cards that say what is going on right now.
 *
 * "Waiting for you" is a strip at the very top, drawn only when a bot has
 * a task that waits on a go-ahead: one line per bot, each opening that
 * bot's waiting tasks. It is the one thing on the page that needs the
 * person, so it comes before everything else.
 *
 * "Working now" lists only the bots with something live, the ones needing
 * attention first, so a stuck bot shows before you go looking for it. A
 * team with nothing going gets one quiet line, not a table of idle bots.
 *
 * What each line says is agents-overview.model.ts; this only draws it.
 * Server-rendered: a reload is the refresh.
 */

/** The marker at a row's end. A bot that is merely busy needs none: the row says so. */
const MARKER: Record<OverviewState, { word: string; tone: BadgeTone } | null> = {
  stuck: { word: 'Stuck', tone: 'red' },
  'needs-you': { word: 'Waiting for you', tone: 'amber' },
  busy: { word: 'Working', tone: 'blue' },
  idle: null,
};

/** "shared", "off", or both — beside the bot's name. */
function tagsOf(row: OverviewRow): string | null {
  const tags = [row.shared ? 'shared' : null, row.enabled ? null : 'off'].filter(Boolean);
  return tags.length > 0 ? tags.join(' · ') : null;
}

export function WaitingStrip({ overview }: { overview: Overview }): React.ReactNode {
  const lines = waitingLines(overview);
  if (lines.length === 0) return null;
  return (
    <section aria-labelledby="agents-waiting-heading" className={`${noticeClass('warning')} mb-6`}>
      <h2 id="agents-waiting-heading" className="text-xs font-semibold uppercase tracking-wide">
        Waiting for you
      </h2>
      <ul className="mt-1">
        {lines.map((line) => (
          <li key={line.agentId} className="flex items-center gap-2.5 py-1.5">
            <BotFace id={line.agentId} name={line.name} size="sm" />
            <p className="min-w-0 flex-1 break-words">
              <span className="font-semibold">{line.name}</span> {line.needs}
            </p>
            <Link
              href={line.href}
              aria-label={`Look at what ${line.name} is waiting on`}
              className={`${buttonClass('secondary', 'sm')} shrink-0 border-amber-400 bg-white text-gray-900 dark:border-amber-700 dark:bg-gray-950 dark:text-gray-100`}
            >
              Look at it
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Every row is the same height — a long name truncates (the full name is
 * on the link's title) — so when the list pages, a short last page padded
 * with blank rows is as tall as a full one and the pager does not move.
 */
const ROW_HEIGHT = 'h-14';

function Row({ row }: { row: OverviewRow }) {
  const tags = tagsOf(row);
  const marker = MARKER[row.state];
  return (
    <li
      className={`${ROW_HEIGHT} flex items-center gap-3 border-t border-gray-100 first:border-t-0 dark:border-gray-800`}
    >
      <BotFace id={row.agentId} name={row.name} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline gap-1.5">
          <Link
            href={row.href}
            title={row.name}
            className="truncate text-sm font-medium text-gray-900 hover:text-blue-700 hover:underline dark:text-gray-100 dark:hover:text-blue-400"
          >
            {row.name}
          </Link>
          {tags ? (
            <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">{tags}</span>
          ) : null}
        </p>
        <p className="truncate text-xs text-gray-600 dark:text-gray-400">
          {row.doing}
          {row.oldestAge ? ` · for ${row.oldestAge}` : ''}
        </p>
      </div>
      {marker ? (
        <span className={`${badgeClass(marker.tone)} shrink-0 whitespace-nowrap`}>
          {marker.word}
        </span>
      ) : null}
    </li>
  );
}

export default function AgentsOverview({
  overview,
  page,
  previousHref,
  nextHref,
}: {
  /** Every bot's row: the headline totals all of them. */
  overview: Overview;
  /** The working bots this page shows, ten at a time, the ones needing attention first. */
  page: ListPage<OverviewRow>;
  previousHref: string | null;
  nextHref: string | null;
}): React.ReactNode {
  // Someone with no bots has nobody to be working: the page's empty card says it all.
  if (overview.rows.length === 0) return null;
  const headline = overviewHeadline(overview);
  if (overview.working.length === 0) {
    return (
      <section aria-labelledby="agents-overview-heading" className="mb-6">
        <h2 id="agents-overview-heading" className="mb-1 text-base font-semibold">
          Working now
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{headline}</p>
      </section>
    );
  }
  // A short last page is padded to ten, so the pager holds its place.
  const fillers = Array.from({ length: fillerRows(page) }, (_, index) => index);
  return (
    <section aria-labelledby="agents-overview-heading" className="mb-6">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="agents-overview-heading" className="text-base font-semibold">
          Working now
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-400">{headline}</p>
      </div>
      <div className={`${cardClass('none')} px-4`}>
        <ul aria-label="Bots working now">
          {page.rows.map((row) => (
            <Row key={row.agentId} row={row} />
          ))}
          {fillers.map((index) => (
            <li key={`filler-${index}`} aria-hidden="true" className={ROW_HEIGHT} />
          ))}
        </ul>
      </div>
      {/* Paged only when more than ten bots are at work, which is rare. */}
      {page.pageCount > 1 ? (
        <Pager
          className="mt-2"
          label="Working now pages"
          range={page.range ? `Bots ${page.range}` : null}
          previousHref={previousHref}
          nextHref={nextHref}
          keepScroll
        />
      ) : null}
    </section>
  );
}
