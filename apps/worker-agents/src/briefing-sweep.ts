/**
 * The briefing sweep: finds whose briefing is due and queues it.
 *
 * Briefings are on by default, so the sweep first gives a row to everyone
 * the organization knows who has none, due at the first of their times.
 * Then, for each briefing that has come due, it moves the row on to the
 * person's next time and queues the job (briefing.ts). The move is the
 * lock, as it is for agent schedules (schedule-sweep.ts): of several
 * replicas that saw the same row due, one moves it and queues.
 *
 * A person who has not been around is not briefed: nothing is read or
 * spent for somebody who will not look. "Around" is a session used, or
 * model spend of theirs on the ledger (a chat, or an agent of theirs
 * running), within ACTIVE_DAYS. Briefings themselves are no such spend
 * (the store leaves them out), so being briefed does not count as being
 * here. Their row still moves on, and the first sweep after they are back
 * finds it due within half a day.
 */

import { actorAttrs, getDataStore } from '@renkei/db';
import { briefingJob } from '@renkei/briefing';
import { nextBriefingAt } from '@renkei/briefing/schedule';
import type { QueueProducer } from '@renkei/queue';
import { getOrgSettings } from '@renkei/settings';
import { getZonedBriefingPrefs } from '@renkei/user-prefs';
import { logger } from './logger';

export const BRIEFING_SWEEP_MS = 5 * 60_000;
/** How long ago a person may last have been around and still be briefed. */
export const ACTIVE_DAYS = 14;
/** Rows one sweep takes on; the rest are still due at the next. */
const ENROLL_AT_ONCE = 200;
const DUE_AT_ONCE = 100;

/** Whether the person used a session, or spent anything but briefings, since `since`. */
async function aroundSince(subject: string, since: Date): Promise<boolean> {
  const lastUsed = await getDataStore().sessions.lastUsedOf(subject);
  if (lastUsed && lastUsed.getTime() >= since.getTime()) return true;
  return (await getDataStore().tokenLimits.spentSince(subject, since)).length > 0;
}

export function createBriefingSweep(producer: QueueProducer, clock: () => number = Date.now) {
  return async function sweepBriefings(): Promise<void> {
    const settings = await getOrgSettings();
    if (!settings.ok) return;
    const zone = settings.val.tokenLimitTimeZone;
    const briefings = getDataStore().briefings;
    const now = new Date(clock());

    for (const subject of await briefings.listUnenrolled(ENROLL_AT_ONCE)) {
      const prefs = await getZonedBriefingPrefs(subject, { fresh: true });
      await briefings.enroll(subject, nextBriefingAt(prefs, now, zone));
    }

    const since = new Date(now.getTime() - ACTIVE_DAYS * 24 * 60 * 60_000);
    for (const due of await briefings.listDue(now, DUE_AT_ONCE)) {
      const prefs = await getZonedBriefingPrefs(due.subject, { fresh: true });
      // The optimistic lock: one replica moves the row on, the rest lose.
      const moved = await briefings.advance(
        due.subject,
        due.nextRunAt,
        nextBriefingAt(prefs, now, zone)
      );
      if (!moved || !prefs.enabled || !settings.val.briefingEnabled) continue;
      if (!(await aroundSince(due.subject, since))) continue;

      const enqueued = await producer.enqueue(briefingJob(due.subject));
      if (!enqueued.ok) {
        logger.warn(
          "{actor}'s briefing came due but could not be queued; none is written until their next time",
          {
            component: 'worker-agents/briefing-sweep',
            ...(await actorAttrs(due.subject)),
            dueAt: due.nextRunAt.toISOString(),
          }
        );
      }
    }
  };
}
