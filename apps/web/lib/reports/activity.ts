/**
 * "Include my recent activity": the person's own warnings and errors of the
 * last half hour, as the Activity page would show them — the lines tagged
 * with their subject or their connected account, never anybody else's.
 * Only the message, level, time and component are kept: the payloads a log
 * line can carry stay in the log.
 */

import { getDataStore } from '@renkei/db';
import { isString } from '@renkei/guards';
import { buildLogQueryOptions } from '@/lib/log-query';
import { REPORT_ACTIVITY_LINES, REPORT_ACTIVITY_MS, type ActivityLine } from './shape';

const LEVELS = ['warn', 'error', 'critical'];

export async function recentActivityOf(subject: string, now: Date): Promise<ActivityLine[]> {
  const store = getDataStore();
  const accountId = await store.personalAccount
    .providerAccountId(subject, 'atlassian')
    .catch(() => null);
  const rows = await store.activityLogs.search(
    buildLogQueryOptions(
      null,
      { accountId, subject },
      {
        levels: LEVELS,
        start: new Date(now.getTime() - REPORT_ACTIVITY_MS).toISOString(),
        end: now.toISOString(),
        sort: 'desc',
        limit: REPORT_ACTIVITY_LINES,
      }
    )
  );
  return rows.map((row) => ({
    at: row.timestamp ? new Date(row.timestamp).toISOString() : '',
    level: String(row.level),
    message: row.message,
    ...(isString(row.meta.component) ? { component: row.meta.component } : {}),
  }));
}
