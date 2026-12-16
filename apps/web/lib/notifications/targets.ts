/**
 * why: the OS banner's click arrives at the row's open route rather than at a
 * rendered card. The precedence the notifications page applies to a card's
 * primary link (notifications-list.tsx) is written down once here so a banner
 * and a card land in the same place.
 *
 * invariant: the source application, when the row links to one and the person
 * wants that (`openInSourceApp`); else in Renkei: the row's own in-app link (a
 * chat), the batch or agent it is about, the run it came from, or failing all
 * of those the notifications page.
 *
 * invariant: pure and client-safe: no database, no Node imports.
 */

import { isExternalNotificationUrl } from '@renkei/notifications';
import {
  batchNotificationHref,
  isBatchNotificationKind,
  parseBatchNotificationMeta,
} from './batch-meta';

export interface NotificationTargetRow {
  kind: string;
  refUrl: string | null;
  agentId: string | null;
  runId: string | null;
  meta: unknown;
}

export interface NotificationTarget {
  url: string;
  /** invariant: true when the link is the provider's own, outside Renkei. */
  external: boolean;
}

/** invariant: the row's home inside Renkei, whatever the preference says. */
export function notificationInAppPath(row: NotificationTargetRow): string {
  if (row.refUrl && row.refUrl.startsWith('/') && !row.refUrl.startsWith('//')) return row.refUrl;
  if (isBatchNotificationKind(row.kind)) {
    const batch = parseBatchNotificationMeta(row.meta);
    if (batch) return batchNotificationHref(batch);
  }
  if (
    (row.kind === 'agent_edited' || row.kind === 'agent_disabled' || row.kind === 'agent_shared') &&
    row.agentId
  ) {
    return `/agents/${row.agentId}`;
  }
  if (row.runId && row.agentId) return `/agents/${row.agentId}/runs/${row.runId}`;
  return `/notifications`;
}

export function notificationTarget(
  row: NotificationTargetRow,
  openInSourceApp: boolean
): NotificationTarget {
  if (openInSourceApp && isExternalNotificationUrl(row.refUrl)) {
    return { url: row.refUrl, external: true };
  }
  return { url: notificationInAppPath(row), external: false };
}
