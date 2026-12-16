/**
 * invariant: a menu is raised, so a shade lighter than a card in the dark, with
 * a shadow; where it sits and its padding are the caller's. An inset has a
 * tighter corner than the card it sits in.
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
 * invariant: a `menuitem` to a screen reader and to the arrow keys
 * (use-menu.ts).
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
