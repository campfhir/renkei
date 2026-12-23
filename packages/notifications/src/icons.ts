/**
 * Which picture a notification wears when its kind says how something went
 * or where it happened: a code chat's reply, a deployment, an application's
 * health, a watched pull request. Pure, and shared: the push that raises
 * the OS banner (send.ts's `icon`) and the feed's own row
 * (apps/web/lib/notifications/glyph.ts) both read it here, so a failed
 * deployment looks failed in both.
 */

import { isRecord } from '@renkei/guards';

export const NOTICE_ICONS = [
  'code',
  'success',
  'failure',
  'warning',
  'merged',
  'pull-request',
] as const;
export type NoticeIcon = (typeof NOTICE_ICONS)[number];

const ICON_OF_KIND: Record<string, NoticeIcon> = {
  deployment_succeeded: 'success',
  deployment_failed: 'failure',
  app_recovered: 'success',
  app_failed: 'failure',
  app_stopped: 'failure',
  app_unhealthy: 'warning',
  app_late: 'warning',
  pr_pipeline_passed: 'success',
  pr_pipeline_failed: 'failure',
  pr_merged: 'merged',
  pr_merge_failed: 'warning',
  pr_declined: 'failure',
  pr_approved: 'success',
  pr_changes_requested: 'warning',
  pr_commented: 'pull-request',
};

/** What a chat's notification keeps in `meta` when the chat is in a code space. */
export const CODE_CHAT_META = { code: true } as const;

/** The picture this row wears; null for one that says nothing of the sort. */
export function noticeIcon(kind: string, meta: unknown): NoticeIcon | null {
  if (kind === 'chat_reply' || kind === 'chat_permission') {
    return isRecord(meta) && meta.code === true ? 'code' : null;
  }
  return ICON_OF_KIND[kind] ?? null;
}

/**
 * The same picture as an address an OS banner can load: a PNG the web app
 * draws (apps/web/app/notification-icons), since browsers do not take an
 * SVG there. Undefined leaves the push its default, Renkei's mark.
 */
export function pushIcon(kind: string, meta: unknown): string | undefined {
  const icon = noticeIcon(kind, meta);
  return icon ? `/notification-icons/${icon}` : undefined;
}
