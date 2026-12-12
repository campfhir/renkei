'use client';

/**
 * A bot page's tabs and what is under them: the row of tabs, then the tab
 * in front. The page (page.tsx) draws every tab's content on the server
 * and hands them in; this only decides
 * which one is in front, the way the project page does
 * (chat/_components/project-view.tsx): the address says which (`?tab=`),
 * so a link, Back and a refresh all land where the person was, and the
 * arrow keys walk the row. Which tabs there are and where a key goes is
 * bot-page.model.ts.
 */

import { useEffect, useId, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { scrollToHash } from '@/lib/hash-scroll';
import {
  botTabs,
  tabForHash,
  tabForKey,
  tabFromParam,
  tabQuery,
  type BotTab,
} from './bot-page.model';

export default function BotTabs({
  viewerIsOwner,
  panels,
}: {
  viewerIsOwner: boolean;
  /** Each tab's content. `shared` is only read for the owner. */
  panels: Record<BotTab, ReactNode>;
}) {
  const tabs = botTabs(viewerIsOwner);
  const tab = tabFromParam(useSearchParams().get('tab'), tabs);
  const tabsId = useId();
  const showTab = (next: BotTab) => {
    if (next === tab) return;
    const { pathname, search } = window.location;
    window.history.pushState(null, '', `${pathname}${tabQuery(next, search)}`);
  };
  // A link to a place on a tab (`#improve`) says no tab: bring its tab to
  // the front, then the place into view once it is drawn.
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const named = tabForHash(hash, botTabs(viewerIsOwner));
    if (!named || new URLSearchParams(search).has('tab')) return;
    window.history.replaceState(null, '', `${pathname}${tabQuery(named, search)}${hash}`);
  }, [viewerIsOwner]);
  useEffect(() => {
    if (tabForHash(window.location.hash, botTabs(viewerIsOwner)) === tab) scrollToHash();
  }, [tab, viewerIsOwner]);
  // The tour's steps on a bot's history, its job and sharing point at their tabs.
  const tabAnchors: Partial<Record<BotTab, ReturnType<typeof useCoachAnchor>>> = {
    tasks: useCoachAnchor('agent-runs-card'),
    about: useCoachAnchor('agent-edit'),
    shared: useCoachAnchor('agent-share'),
  };

  return (
    <>
      <div
        role="tablist"
        aria-label="Bot sections"
        className="mb-5 flex gap-5 overflow-x-auto overflow-y-hidden border-b border-gray-200 dark:border-gray-800"
        onKeyDown={(event) => {
          const next = tabForKey(event.key, tab, tabs);
          if (!next) return;
          event.preventDefault();
          showTab(next);
          document.getElementById(`${tabsId}-${next}`)?.focus();
        }}
      >
        {tabs.map((item) => {
          const current = item.id === tab;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`${tabsId}-${item.id}`}
              aria-selected={current}
              aria-controls={`${tabsId}-panel`}
              tabIndex={current ? 0 : -1}
              onClick={() => showTab(item.id)}
              className={`border-b-2 px-1 py-2.5 text-sm font-semibold whitespace-nowrap ${
                current
                  ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                  : 'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
              }`}
              {...tabAnchors[item.id]}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`${tabsId}-panel`}
        aria-labelledby={`${tabsId}-${tab}`}
        className="min-w-0 space-y-4"
      >
        {panels[tab]}
      </div>
    </>
  );
}
