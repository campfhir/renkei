/**
 * Badges: a word or two about a thing, in a pill.
 *
 * One spelling per tone. Five say a state, and mean the same everywhere:
 * `neutral` (nothing to say: idle, draft, default), `green` (good: on,
 * done, connected), `blue` (in hand: running, new, selected), `amber`
 * (look at this: waiting, disabled, a warning), `red` (wrong: failed,
 * stuck). Four more only tell kinds apart — a file's type, a block's
 * kind, where a search hit came from — and carry no judgement: `purple`,
 * `indigo`, `orange`, `teal`.
 *
 * `soft` (a tinted fill) is the usual one; `outline` is a quieter label
 * beside a name ("default", "beta"). `xs` is for a count or a tag inside a
 * dense row.
 *
 * `badgeToneClass` is the colours alone, for a map from a state to its
 * tone's classes where the pill is written elsewhere; prefer keeping the
 * tone's NAME in the map and calling `badgeClass(tone)`.
 *
 * Two relatives that are not badges: `Count` (a number on a solid dot — the
 * unread count on a menu row) and `chipClass` (a pill that is pressed — a
 * filter, a suggestion).
 */

import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export type BadgeTone =
  'neutral' | 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'indigo' | 'orange' | 'teal';
export type BadgeVariant = 'soft' | 'outline';
export type BadgeSize = 'xs' | 'sm';

const SOFT: Record<BadgeTone, string> = {
  neutral: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
  green: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  red: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  purple: 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300',
  indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300',
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300',
};

const OUTLINE: Record<BadgeTone, string> = {
  neutral: 'border border-gray-300 text-gray-600 dark:border-gray-700 dark:text-gray-400',
  green: 'border border-green-300 text-green-700 dark:border-green-800 dark:text-green-400',
  blue: 'border border-blue-300 text-blue-700 dark:border-blue-800 dark:text-blue-400',
  amber: 'border border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400',
  red: 'border border-red-300 text-red-700 dark:border-red-900 dark:text-red-400',
  purple: 'border border-purple-300 text-purple-700 dark:border-purple-800 dark:text-purple-400',
  indigo: 'border border-indigo-300 text-indigo-700 dark:border-indigo-800 dark:text-indigo-400',
  orange: 'border border-orange-300 text-orange-700 dark:border-orange-800 dark:text-orange-400',
  teal: 'border border-teal-300 text-teal-700 dark:border-teal-800 dark:text-teal-400',
};

const SHAPE: Record<BadgeSize, string> = {
  xs: 'rounded-full px-1.5 text-[10px] leading-4 font-medium',
  sm: 'rounded-full px-2 py-0.5 text-xs font-medium',
};

/** The pill alone, for a badge whose colours come from a map (`badgeToneClass`). */
export function badgeShapeClass(size: BadgeSize = 'sm'): string {
  return SHAPE[size];
}

/** A tone's colours alone. */
export function badgeToneClass(
  tone: BadgeTone = 'neutral',
  variant: BadgeVariant = 'soft'
): string {
  return variant === 'soft' ? SOFT[tone] : OUTLINE[tone];
}

export function badgeClass(
  tone: BadgeTone = 'neutral',
  variant: BadgeVariant = 'soft',
  size: BadgeSize = 'sm'
): string {
  return `${SHAPE[size]} ${badgeToneClass(tone, variant)}`;
}

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
  size?: BadgeSize;
}

export function Badge({
  tone = 'neutral',
  variant = 'soft',
  size = 'sm',
  className,
  ...rest
}: BadgeProps) {
  return <span className={cx(badgeClass(tone, variant, size), className)} {...rest} />;
}

// ——— a count ———

export type CountTone = 'blue' | 'amber' | 'neutral';

const COUNT: Record<CountTone, string> = {
  blue: 'bg-blue-600 text-white dark:bg-blue-500',
  amber: 'bg-amber-500 text-white',
  neutral: 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900',
};

/** A number on a solid dot: how many are unread, waiting, changed. */
export function countClass(tone: CountTone = 'blue'): string {
  return `rounded-full px-1.5 text-[10px] leading-4 font-semibold ${COUNT[tone]}`;
}

export interface CountProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: CountTone;
}

export function Count({ tone = 'blue', className, ...rest }: CountProps) {
  return <span className={cx(countClass(tone), className)} {...rest} />;
}

// ——— a chip ———

/** A pill that is pressed: a filter, a suggestion, "show more". On a <button> or a link. */
export function chipClass(): string {
  return 'rounded-full border border-gray-300 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800';
}
