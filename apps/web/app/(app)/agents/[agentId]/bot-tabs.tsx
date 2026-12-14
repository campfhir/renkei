'use client';

/**
 * A bot page's tabs and what is under them: the row of tabs, then the tab
 * in front. The page (page.tsx) draws every tab's content on the server
 * and hands them in; this only decides
 * which one is in front, the way the space page does
 * (chat/_components/space-view.tsx): the address says which (`?tab=`),
 * so a link, Back and a refresh all land where the person was, and the
 * arrow keys walk the row. On a narrow screen the tabs that do not fit go
 * under More (components/tab-overflow.tsx). Which tabs there are and
 * where a key goes is bot-page.model.ts.
 */

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { scrollToHash } from '@/lib/hash-scroll';
import { MoreTabs, TabRuler, useTabOverflow } from '@/components/tab-overflow';
import {
  botTabs,
  tabForHash,
  tabForKey,
  tabFromParam,
  tabQuery,
  type BotTab,
} from './bot-page.model';

const TABS = botTabs();
const TAB_IDS = TABS.map((item) => item.id);

const TAB = 'shrink-0 border-b-2 px-1 py-2.5 text-sm font-semibold whitespace-nowrap';
const TAB_ON = 'border-blue-600 text-blue-700 dark:text-blue-400';
const TAB_OFF =
  'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100';

export default function BotTabs({
  panels,
}: {
  /** Each tab's content. */
  panels: Record<BotTab, ReactNode>;
}) {
  const tabs = TABS;
  const tab = tabFromParam(useSearchParams().get('tab'), tabs);
  const tabsId = useId();
  const { row, ruler, shown, more } = useTabOverflow(TAB_IDS, tab);
  // A tab opened from the keyboard or from More takes the focus once it is drawn
  // (it may have been under More until then).
  const focusOpened = useRef(false);
  useEffect(() => {
    if (!focusOpened.current) return;
    const opened = document.getElementById(`${tabsId}-${tab}`);
    if (!opened) return;
    focusOpened.current = false;
    opened.focus();
  }, [tab, tabsId, shown]);
  const showTab = (next: BotTab) => {
    if (next === tab) return;
    const { pathname, search } = window.location;
    window.history.pushState(null, '', `${pathname}${tabQuery(next, search)}`);
  };
  // A link to a place on a tab (`#improve`) says no tab: bring its tab to
  // the front, then the place into view once it is drawn.
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const named = tabForHash(hash, botTabs());
    if (!named || new URLSearchParams(search).has('tab')) return;
    window.history.replaceState(null, '', `${pathname}${tabQuery(named, search)}${hash}`);
  }, []);
  useEffect(() => {
    if (tabForHash(window.location.hash, botTabs()) === tab) scrollToHash();
  }, [tab]);
  // The tour's steps on a bot's history and on sharing point at their tabs.
  const tabAnchors: Partial<Record<BotTab, ReturnType<typeof useCoachAnchor>>> = {
    tasks: useCoachAnchor('agent-runs-card'),
    team: useCoachAnchor('agent-share'),
  };
  // On a phone those tabs may be under More: the tour points at More then.
  const moreAnchor = more.map((id) => tabAnchors[id]).find(Boolean);

  return (
    <>
      <div
        ref={row}
        className="relative mb-5 flex items-start border-b border-gray-200 dark:border-gray-800"
      >
        <div
          role="tablist"
          aria-label="Bot sections"
          className="flex min-w-0 flex-1 gap-5 overflow-x-clip"
          onKeyDown={(event) => {
            const next = tabForKey(event.key, tab, tabs);
            if (!next) return;
            event.preventDefault();
            focusOpened.current = true;
            showTab(next);
          }}
        >
          {tabs
            .filter((item) => shown.includes(item.id))
            .map((item) => {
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
                  className={`${TAB} ${current ? TAB_ON : TAB_OFF}`}
                  {...tabAnchors[item.id]}
                >
                  {item.label}
                </button>
              );
            })}
        </div>
        <MoreTabs
          menuLabel="More about the bot"
          anchor={moreAnchor}
          className={`${TAB} ${TAB_OFF}`}
          items={tabs.filter((item) => more.includes(item.id))}
          onPick={(id) => {
            focusOpened.current = true;
            showTab(id);
          }}
        />
        <TabRuler rulerRef={ruler} className="gap-5" moreClassName={TAB}>
          {tabs.map((item) => (
            <span key={item.id} className={TAB}>
              {item.label}
            </span>
          ))}
        </TabRuler>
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
