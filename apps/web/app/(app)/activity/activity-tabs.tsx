'use client';

/**
 * The frame both Activity pages sit in: the title, then the row of tabs.
 * Each tab is a page of its own (activity.model.ts), so the row is links
 * and the one the person is on is marked as the current page.
 */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { tabClass } from '@/components/tab-overflow';
import { ACTIVITY_TABS, currentTab } from './activity.model';

export default function ActivityFrame({ children }: { children: ReactNode }) {
  const current = currentTab(usePathname());

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="mb-2 text-xl font-semibold">Activity</h1>
        <nav
          aria-label="Activity"
          className="flex gap-5 border-b border-gray-200 dark:border-gray-800"
        >
          {ACTIVITY_TABS.map((tab) => (
            <Link
              key={tab.id}
              href={tab.href}
              aria-current={current === tab.id ? 'page' : undefined}
              className={`-mb-px ${tabClass(current === tab.id)}`}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
      </header>
      {children}
    </div>
  );
}
