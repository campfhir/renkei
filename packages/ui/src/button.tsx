/**
 * Buttons. One primary action per place (blue), secondary beside it
 * (outlined), danger for what cannot be taken back (red outline) and
 * dangerSolid for the last press that does it (filled red, in a confirm
 * dialog), quiet for an action in a row that should not shout.
 *
 * `buttonClass` is the look alone, for something that is not a <button>
 * but reads as one — a link that starts a flow, a <summary>. `Button` is
 * the element: a plain <button> that does not submit a form unless told.
 */

import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'dangerSolid' | 'quiet';
export type ButtonSize = 'sm' | 'md' | 'lg';

const SIZE: Record<ButtonSize, string> = {
  sm: 'rounded-md px-2.5 py-1 text-xs',
  md: 'rounded-md px-3 py-1.5 text-sm',
  lg: 'rounded-lg px-4 py-2 text-sm',
};

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-blue-600 font-medium text-white hover:bg-blue-700',
  secondary: 'border border-gray-300 hover:bg-gray-100 dark:border-gray-700 dark:hover:bg-gray-900',
  danger:
    'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/40',
  dangerSolid: 'bg-red-600 font-medium text-white hover:bg-red-700',
  quiet:
    'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100',
};

/** A button's classes: `buttonClass()` is the primary one at the usual size. */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md'): string {
  return `${SIZE[size]} ${VARIANT[variant]} disabled:opacity-50`;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = 'primary',
  size = 'md',
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  return <button type={type} className={cx(buttonClass(variant, size), className)} {...rest} />;
}
