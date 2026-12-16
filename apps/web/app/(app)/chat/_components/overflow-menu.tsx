'use client';

/**
 * invariant: picking an item closes the menu; the item's own dialog, if any,
 * is the caller's and outlives the menu.
 *
 * why: the compact variant (a file tree's per-row menu) opens inside a
 * narrow, scrolling, sometimes dimmed column, where a menu rendered in
 * place inherits the row's opacity (an ignored entry is drawn at half), is
 * clipped by the column's overflow and fades into a same-coloured page on
 * dark. So that one is portalled to <body> and placed with
 * `position: fixed` beside its button, on a surface of its own with a
 * visible ring.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, ICONS } from '@/components/icons';
import DownloadLink, { useDownloadReady } from '@/components/download-link';
import { Spinner } from '@/components/skeleton';
import { useDismiss } from '@/lib/use-dismiss';
import { useFloating } from '@/lib/floating';
import { useCoachAnchor } from '@/components/coach-marks/anchor';

export interface OverflowItem {
  label: string;
  icon: string;
  /** invariant: nothing of its own when the item is a download (`href`). */
  onSelect?: () => void;
  /**
   * why: a download is a DownloadLink (components/download-link.tsx) to this
   * URL. It is a real link, so the browser's download manager and the iOS
   * home-screen app's share sheet both get it.
   */
  href?: string;
  filename?: string;
  /** example: a diff's +added and -deleted counts beside the label. */
  extra?: ReactNode;

  danger?: boolean;
}

const MENU_CLASS =
  'w-52 rounded-md border border-gray-200 bg-white py-1 shadow-lg ring-1 ring-black/5 dark:border-gray-700 dark:bg-gray-900 dark:ring-white/10';

export default function OverflowMenu({
  items,
  label = 'More',
  anchored = true,
  compact = false,
}: {
  items: OverflowItem[];
  /**
   * why: several of these can sit on one page (a file tree's per-row menu,
   * say), so a caller with more than one gives each a distinct accessible
   * name.
   */
  label?: string;
  /**
   * invariant: true only for the title bar's own menu, the one the
   * "chat-more" coach-mark tour means. Every other caller passes false so the
   * tour does not latch onto whichever instance happened to mount last.
   */
  anchored?: boolean;
  /**
   * why: a borderless, icon-sized button fits inline with a line of text
   * without stretching the row to its own height (a file tree's per-row menu
   * beside a name at text-xs). Its menu is portalled.
   */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const moreAnchor = useCoachAnchor('chat-more');
  useDismiss(open && !compact, ref, () => setOpen(false));
  // why: the portalled menu is outside `ref`, so a press inside it must not count as one outside.
  useEffect(() => {
    if (!open || !compact) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (ref.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, compact]);
  const box = useFloating(open && compact, buttonRef, menuRef, { align: 'end' });
  if (items.length === 0) return null;

  const itemClass = (item: OverflowItem) =>
    `flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${item.danger ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'}`;
  const itemBody = (item: OverflowItem) => (
    <>
      <Icon
        path={item.icon}
        className={`h-4 w-4 shrink-0 ${item.danger ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}
      />
      <span className="flex-1">{item.label}</span>
      {item.extra}
    </>
  );
  const list = items.map((item) =>
    item.href ? (
      <DownloadMenuItem
        key={item.label}
        item={item}
        className={itemClass(item)}
        onPick={() => {
          setOpen(false);
          item.onSelect?.();
        }}
      >
        {itemBody(item)}
      </DownloadMenuItem>
    ) : (
      <button
        key={item.label}
        type="button"
        role="menuitem"
        onClick={() => {
          setOpen(false);
          item.onSelect?.();
        }}
        className={itemClass(item)}
      >
        {itemBody(item)}
      </button>
    )
  );

  return (
    <div ref={ref} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        {...(anchored ? moreAnchor : null)}
        className={
          compact
            ? 'flex items-center rounded p-0.5 text-gray-400 hover:bg-gray-200 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200'
            : 'flex items-center rounded-md border border-gray-300 px-2 py-1 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-900'
        }
      >
        <Icon path={ICONS.moreHorizontal} className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      </button>
      {open && !compact ? (
        <div role="menu" aria-label={label} className={`absolute right-0 z-40 mt-1 ${MENU_CLASS}`}>
          {list}
        </div>
      ) : null}
      {open && compact && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={label}
              data-placement={box?.placement}
              // why: above the dialogs' z-50 it would cover a dialog opened from a
              // row; z-40 keeps it under them and over the page.
              style={{
                position: 'fixed',
                top: box?.top ?? 0,
                left: box?.left ?? 0,
                visibility: box ? 'visible' : 'hidden',
              }}
              className={`z-40 ${MENU_CLASS}`}
            >
              {list}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

/**
 * vendor: in the iOS home-screen app the share sheet has to open from the
 * tap itself with the file already fetched. So the fetch starts as the menu
 * opens and the item waits, with a spinner, until the file is in hand.
 * Everywhere else the file is ready at once.
 */
function DownloadMenuItem({
  item,
  className,
  onPick,
  children,
}: {
  item: OverflowItem;
  className: string;
  onPick: () => void;
  children: ReactNode;
}) {
  const state = useDownloadReady(item.href ?? '', item.filename);
  if (state === 'pending') {
    return (
      <div role="menuitem" aria-disabled="true" className={`${className} opacity-70`}>
        {children}
        <Spinner size={3} label="Preparing the download" />
      </div>
    );
  }
  return (
    <DownloadLink
      role="menuitem"
      href={item.href ?? ''}
      filename={item.filename}
      onClick={onPick}
      className={className}
    >
      {children}
    </DownloadLink>
  );
}
