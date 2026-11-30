import { badgeToneClass } from '@renkei/ui';

/** The colours a deployment’s tone takes on a code project’s Environments page. */
export const DOT = {
  good: 'bg-green-600',
  running: 'bg-blue-600',
  bad: 'bg-red-600',
  none: 'bg-gray-400',
} as const;

export const PILL = {
  good: badgeToneClass('green'),
  running: badgeToneClass('blue'),
  bad: badgeToneClass('red'),
  none: badgeToneClass(),
} as const;

export const NOTE = {
  warn: badgeToneClass('amber'),
  bad: badgeToneClass('red'),
  info: badgeToneClass('blue'),
} as const;

export const card = 'rounded-lg border border-gray-200 p-4 dark:border-gray-800';
