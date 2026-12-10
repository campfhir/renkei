import Link from 'next/link';
import { chipClass } from '@renkei/ui';
import { LIBRARY_PAGES } from '@/app/(app)/nav.model';

/**
 * The Library's three pages, one press apart: Knowledge, Artifacts and
 * Files each keep their own address and their own page, and carry this
 * strip at the top so they read as one place (the menu's Library row is
 * lit on all three). The strip goes when the three become one list.
 */
export default function LibraryTabs({
  current,
  className = 'mb-4',
}: {
  /** The address of the page this strip is on. */
  current: (typeof LIBRARY_PAGES)[number]['href'];
  className?: string;
}) {
  return (
    <nav aria-label="Library" className={`flex shrink-0 flex-wrap gap-2 ${className}`}>
      {LIBRARY_PAGES.map((page) => (
        <Link
          key={page.href}
          href={page.href}
          aria-current={page.href === current ? 'page' : undefined}
          className={
            page.href === current
              ? `${chipClass()} border-blue-600 bg-blue-50 font-medium text-blue-700 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300`
              : chipClass()
          }
        >
          {page.label}
        </Link>
      ))}
    </nav>
  );
}
