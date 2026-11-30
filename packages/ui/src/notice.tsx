/**
 * A notice: a line or two the person should not miss, in a tinted box —
 * something went wrong (error), something to know before acting
 * (warning), something that worked (success), or plain information.
 */

import type { HTMLAttributes } from 'react';
import { cx } from './cx';

export type NoticeTone = 'error' | 'warning' | 'success' | 'info';

const TONE: Record<NoticeTone, string> = {
  error:
    'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200',
  warning:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200',
  success:
    'border-green-300 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200',
  info: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200',
};

export function noticeClass(tone: NoticeTone = 'info'): string {
  return `rounded-lg border px-3 py-2 text-sm ${TONE[tone]}`;
}

export interface NoticeProps extends HTMLAttributes<HTMLDivElement> {
  tone?: NoticeTone;
}

/** An error or a warning is announced to a screen reader as it appears. */
export function Notice({ tone = 'info', className, role, ...rest }: NoticeProps) {
  const announced = tone === 'error' || tone === 'warning' ? 'alert' : 'status';
  return <div role={role ?? announced} className={cx(noticeClass(tone), className)} {...rest} />;
}
