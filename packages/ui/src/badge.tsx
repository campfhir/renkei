/**
 * A badge: a word or two about a thing's state, in a pill. `soft` (a
 * tinted fill) says a state — Enabled, Connected, Failed; `outline` is a
 * quieter label beside a name — "default", "beta".
 */

import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export type BadgeTone = 'neutral' | 'green' | 'yellow' | 'amber' | 'red' | 'blue';
export type BadgeVariant = 'soft' | 'outline';

const SOFT: Record<BadgeTone, string> = {
  neutral: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
  green: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
  yellow: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  red: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
};

const OUTLINE: Record<BadgeTone, string> = {
  neutral: 'border border-gray-300 text-gray-600 dark:border-gray-700 dark:text-gray-400',
  green: 'border border-green-300 text-green-700 dark:border-green-800 dark:text-green-400',
  yellow: 'border border-yellow-300 text-yellow-700 dark:border-yellow-800 dark:text-yellow-400',
  amber: 'border border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400',
  red: 'border border-red-300 text-red-700 dark:border-red-900 dark:text-red-400',
  blue: 'border border-blue-300 text-blue-700 dark:border-blue-800 dark:text-blue-400',
};

export function badgeClass(tone: BadgeTone = 'neutral', variant: BadgeVariant = 'soft'): string {
  return variant === 'soft'
    ? `rounded-full px-2.5 py-0.5 text-xs font-medium ${SOFT[tone]}`
    : `rounded-full px-2 py-0.5 text-xs font-normal ${OUTLINE[tone]}`;
}

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
}

export function Badge({ tone = 'neutral', variant = 'soft', className, ...rest }: BadgeProps) {
  return <span className={cx(badgeClass(tone, variant), className)} {...rest} />;
}
