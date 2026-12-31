/**
 * The glyph a notification row wears in the feed and in the corner toast:
 * which of our icons, in which colour, and what hovering it says. Null for
 * a row that wears its connector's mark instead (an act in Jira, say).
 *
 * What went right or wrong — a deployment, an application's health, a
 * watched pull request — is `noticeIcon`'s to say, the same answer the OS
 * banner's picture is chosen by. Pure and client-safe.
 */

import { noticeIcon, type NoticeIcon } from '@renkei/notifications/pure';
import type { IconName } from '@/components/icons';
import {
  isBatchNotificationKind,
  isDeploymentNotificationKind,
  parseBatchNotificationMeta,
} from './batch-meta';

export type GlyphTone = 'blue' | 'green' | 'amber' | 'red';

export interface NotificationGlyph {
  icon: IconName;
  tone: GlyphTone;
  title: string;
}

export const GLYPH_TONE_CLASS: Record<GlyphTone, string> = {
  blue: 'text-blue-600 dark:text-blue-400',
  green: 'text-green-600 dark:text-green-400',
  amber: 'text-amber-600 dark:text-amber-400',
  red: 'text-red-600 dark:text-red-400',
};

const SHARED: NotificationGlyph = { icon: 'share', tone: 'blue', title: 'Shared with you' };

const BY_KIND: Record<string, NotificationGlyph> = {
  agent_edited: { icon: 'pencil', tone: 'amber', title: 'Someone edited this bot' },
  approval: { icon: 'approval', tone: 'amber', title: 'Needs your approval' },
  question: { icon: 'question', tone: 'amber', title: 'Has a question for you' },
  chat_shared: SHARED,
  agent_shared: SHARED,
  artifact_shared: SHARED,
  artifact_transferred: SHARED,
  team_invite: { icon: 'share', tone: 'amber', title: 'You are asked to join a team' },
  artifact_copied: { icon: 'copy', tone: 'blue', title: 'Copied a file of yours' },
  chat_permission: {
    icon: 'approval',
    tone: 'amber',
    title: 'A chat is waiting for your permission',
  },
  // Our own glyph, not the Salesforce or Jira logo: a change request must
  // not read as one more Salesforce/Jira event.
  change_request: { icon: 'changeRequest', tone: 'amber', title: 'A change request is waiting' },
  change_result: { icon: 'changeRequest', tone: 'blue', title: 'A change request finished' },
  // To administrators: what people reported and rated (Organization › Reports).
  report_issue: { icon: 'flag', tone: 'amber', title: 'Someone reported a problem' },
  report_ratings: { icon: 'thumbDown', tone: 'blue', title: 'Chat replies were rated' },
};

const BY_NOTICE: Record<NoticeIcon, Pick<NotificationGlyph, 'icon' | 'tone'>> = {
  code: { icon: 'code', tone: 'blue' },
  success: { icon: 'approval', tone: 'green' },
  failure: { icon: 'failed', tone: 'red' },
  warning: { icon: 'warning', tone: 'amber' },
  merged: { icon: 'gitMerge', tone: 'green' },
  'pull-request': { icon: 'gitPullRequest', tone: 'blue' },
};

export function notificationGlyph(row: { kind: string; meta: unknown }): NotificationGlyph | null {
  const known = BY_KIND[row.kind];
  if (known) return known;
  const notice = noticeIcon(row.kind, row.meta);
  if (row.kind === 'chat_reply') {
    return notice
      ? { ...BY_NOTICE[notice], title: 'Replied in a code chat' }
      : { icon: 'chat', tone: 'blue', title: 'Replied in a chat' };
  }
  if (notice) {
    return {
      ...BY_NOTICE[notice],
      title: isDeploymentNotificationKind(row.kind) ? 'Deployments' : 'Pull request',
    };
  }
  if (isBatchNotificationKind(row.kind)) {
    // Failed rows go red so a failure reads at a glance in a feed of finishes.
    return {
      icon: 'fileText',
      tone: row.kind === 'batch_failed' ? 'red' : 'blue',
      title: parseBatchNotificationMeta(row.meta)?.kindLabel ?? 'Batch job',
    };
  }
  return null;
}
