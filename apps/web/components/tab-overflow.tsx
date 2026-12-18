'use client';

/**
 * A row of tabs that keeps what fits and puts the rest under More, rather
 * than scrolling sideways on a phone. Which tabs go where is
 * tab-overflow.model.ts; this measures and draws the menu.
 *
 * The row measures a hidden copy of itself (`TabRuler`: every tab, then
 * More), so it knows each tab's width even while some are under More:
 *
 *   const { row, ruler, shown, more } = useTabOverflow(ids, current);
 *   <div ref={row} className="relative flex">
 *     <nav>{shown.map(…)}</nav>
 *     <MoreTabs items={…more} />
 *     <TabRuler rulerRef={ruler} className="gap-5">{ids.map(…)}</TabRuler>
 *   </div>
 */

import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import Link from 'next/link';
import { MenuItem, menuClass, menuItemClass, useMenu } from '@renkei/ui';
import { Icon, ICONS } from '@/components/icons';
import type { CoachAnchorProps } from '@/components/coach-marks/anchor';
import { allShown, sameSplit, splitTabs, type TabSplit } from './tab-overflow.model';

/** How a tab in such a row looks: underlined in blue while it is open. */
export const TAB = 'shrink-0 border-b-2 px-1 py-2.5 text-sm font-semibold whitespace-nowrap';

export function tabClass(current: boolean): string {
  return `${TAB} ${
    current
      ? 'border-blue-600 text-blue-700 dark:text-blue-400'
      : 'border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
  }`;
}

/** `ids` is every tab in order: one array for the page's life (a constant), not one made each render. */
export function useTabOverflow<T extends string>(ids: readonly T[], current: T) {
  const row = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState<TabSplit<T>>(() => allShown(ids));

  const measure = useCallback(() => {
    const box = row.current;
    const copy = ruler.current;
    if (!box || !copy) return;
    const faces = Array.from(copy.children);
    const more = faces.pop();
    const next = splitTabs({
      ids,
      widths: faces.map((face) => face.getBoundingClientRect().width),
      gap: parseFloat(getComputedStyle(copy).columnGap) || 0,
      room: box.clientWidth,
      moreWidth: more?.getBoundingClientRect().width ?? 0,
      current,
    });
    setSplit((was) => (sameSplit(was, next) ? was : next));
  }, [ids, current]);

  // Again when the row is resized, and when the copy is (a font arrives, a count changes).
  useLayoutEffect(() => {
    measure();
    const watching = new ResizeObserver(measure);
    if (row.current) watching.observe(row.current);
    if (ruler.current) watching.observe(ruler.current);
    return () => watching.disconnect();
  }, [measure]);

  return { row, ruler, shown: split.shown, more: split.more };
}

function MoreFace({ badge }: { badge?: ReactNode }) {
  return (
    <>
      More
      {badge}
      <Icon path={ICONS.chevronDown} className="h-4 w-4" />
    </>
  );
}

/**
 * The hidden copy the row measures: every tab as the row draws it, in
 * order, then More. Each child is one tab, so give it no wrappers.
 */
export function TabRuler({
  rulerRef,
  className,
  moreClassName,
  moreBadge,
  children,
}: {
  rulerRef: RefObject<HTMLDivElement | null>;
  /** The row's own gap, so the copy spaces its tabs the same. */
  className: string;
  /** How More is drawn, as in `MoreTabs`. */
  moreClassName: string;
  /** What More carries when it has something to show, as in `MoreTabs`. */
  moreBadge?: ReactNode;
  children: ReactNode;
}) {
  // Clipped to the row's own box, so its full width never widens the page.
  return (
    <div
      aria-hidden
      inert
      className="pointer-events-none invisible absolute inset-0 overflow-hidden"
    >
      <div ref={rulerRef} className={`absolute top-0 left-0 flex w-max ${className}`}>
        {children}
        <span className={`inline-flex shrink-0 items-center gap-1 ${moreClassName}`}>
          <MoreFace badge={moreBadge} />
        </span>
      </div>
    </div>
  );
}

export interface MoreTab<T extends string> {
  id: T;
  label: ReactNode;
  /** Where the tab is, for tabs that are addresses; otherwise `onPick` opens it. */
  href?: string;
}

/** More, at the end of the row: the tabs that did not fit. Nothing when they all did. */
export function MoreTabs<T extends string>({
  items,
  onPick,
  badge,
  className,
  menuLabel,
  buttonLabel,
  anchor,
}: {
  items: MoreTab<T>[];
  onPick?: (id: T) => void;
  /** Something under More that wants attention (requests waiting). */
  badge?: ReactNode;
  /** How More is drawn: like a tab that is not open. */
  className: string;
  menuLabel: string;
  /**
   * What More is called to a screen reader, where the page has another
   * button called More (a header's "⋯"); it still reads "More".
   */
  buttonLabel?: string;
  /** A tour step's target that is on a tab under More: the tour points at More instead. */
  anchor?: CoachAnchorProps;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useMenu(open, root, close);
  if (items.length === 0) return null;

  return (
    <div ref={root} className="relative flex shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={buttonLabel}
        onClick={() => setOpen((was) => !was)}
        className={`inline-flex items-center gap-1 ${className}`}
        {...anchor}
      >
        <MoreFace badge={badge} />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={menuLabel}
          className={`${menuClass()} absolute top-full right-0 z-20 mt-1 flex w-max flex-col p-1`}
        >
          {items.map((item) =>
            item.href ? (
              <Link
                key={item.id}
                role="menuitem"
                href={item.href}
                onClick={close}
                className={`${menuItemClass()} flex w-full items-center gap-2 text-sm whitespace-nowrap`}
              >
                {item.label}
              </Link>
            ) : (
              <MenuItem
                key={item.id}
                onClick={() => {
                  close();
                  onPick?.(item.id);
                }}
                className="text-sm whitespace-nowrap"
              >
                {item.label}
              </MenuItem>
            )
          )}
        </div>
      ) : null}
    </div>
  );
}
