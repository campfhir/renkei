/**
 * Surfaces that sit over or inside the page, beside the card (card.tsx):
 *
 * - a **menu** (a dropdown, a popover, a listbox): raised, so a shade
 *   lighter than a card in the dark, with a shadow. Where it sits and its
 *   padding are the caller's.
 * - a **menu item**: one row of a menu or a picker — the whole row is the
 *   press.
 * - a **dialog** panel: the box of a modal, over a dimmed page.
 * - an **inset**: a small box inside a card — a quoted value, a snippet —
 *   with a tighter corner than the card it sits in.
 */

import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

export function menuClass(): string {
  return 'rounded-lg border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900';
}

export function menuItemClass(): string {
  return 'rounded-md px-2 py-1.5 text-left hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800';
}

/**
 * A row of a menu: full width, its content in a line, and a `menuitem` to
 * a screen reader and to the arrow keys (use-menu.ts).
 */
export function MenuItem({
  type = 'button',
  role = 'menuitem',
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      role={role}
      className={cx('flex w-full items-center gap-2', menuItemClass(), className)}
      {...rest}
    />
  );
}

export function dialogClass(): string {
  return 'rounded-xl border border-gray-200 bg-white shadow-xl dark:border-gray-800 dark:bg-gray-950';
}

export function insetClass(): string {
  return 'rounded-md border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-950';
}
