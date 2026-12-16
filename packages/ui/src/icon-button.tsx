/**
 * why: it has no words, so it must be named for a screen reader: `label` is
 * required, and is the tooltip too.
 *
 * invariant: `sm` sits in a dense row or beside small text; `md` is the usual
 * one.
 */

import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

export type IconButtonSize = 'sm' | 'md';

const PAD: Record<IconButtonSize, string> = { sm: 'p-1', md: 'p-1.5' };

export function iconButtonClass(size: IconButtonSize = 'md'): string {
  return `rounded-md ${PAD[size]} text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50 dark:hover:bg-gray-800 dark:hover:text-gray-200`;
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: IconButtonSize;
}

export function IconButton({
  label,
  size = 'md',
  type = 'button',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx(iconButtonClass(size), className)}
      {...rest}
    />
  );
}
