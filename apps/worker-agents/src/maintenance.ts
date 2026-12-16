/**
 * invariant: both housekeeping sweeps (retention, the stuck-run janitor)
 * are idempotent and re-runnable, so N replicas sweeping at once cost
 * duplicate reads, never wrong writes.
 */

import { agentAttrs, getDataStore } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { recordAgentRunOutcome } from '@renkei/agents/runs';
import { deleteStaleChatPresence } from '@renkei/notifications';
import { logger } from './logger';

/**
 * why: an hour is well past the org's `chatReplyPresenceWindowSeconds`
 * (capped at 300s at the admin API). A presence row this old cannot
 * satisfy the window, so there is no setting to consult here, unlike the
 * sweeps above.
 */
const CHAT_PRESENCE_MAX_AGE_MS = 60 * 60_000;

const RETENTION_BATCH = 500;
const DAY_MS = 86_400_000;
/**
 * invariant: a queued or running run this old with no live job has been
 * abandoned.
 */
const STUCK_RUN_MS = 2 * 60 * 60_000;
const ABANDONED_ERROR = 'The run was abandoned — its job left the queue without finishing.';

/**
 * why: batched so a neglected table never produces one giant delete; steps
 * go by cascade. One batch per pass, because the hourly cadence catches
 * up quickly and a pass stays cheap.
 */
export function createRetentionSweep() {
  return async function sweep(): Promise<void> {
    const settingsResult = await getOrgSettings();
    if (!settingsResult.ok) return;
    const days = settingsResult.val.agentRunRetentionDays;

    const deleted = await getDataStore().agentRuns.pruneFinishedBefore(
      new Date(Date.now() - days * DAY_MS),
      RETENTION_BATCH
    );
    if (deleted > 0) {
      logger.info(
        "retention deleted {count} finished agent run(s) older than the organization's {days}-day window",
        {
          component: 'worker-agents/retention',
          count: deleted,
          days,
        }
      );
    }
  };
}

/**
 * why: not wrapped in `withSweepLock`, like the run sweep: a bounded DELETE
 * is idempotent, so two replicas running it cost a duplicate read and
 * never a wrong write.
 *
 * why: a notification is deleted whether or not it was ever read.
 * Retention is about how long the record of an act lives, not about
 * whether somebody got round to looking, and an unread notification from
 * three weeks ago is not going to be read now.
 */
export function createNotificationRetentionSweep() {
  return async function sweep(): Promise<void> {
    const settingsResult = await getOrgSettings();
    if (!settingsResult.ok) return;
    const days = settingsResult.val.agentNotificationRetentionDays;

    const deleted = await getDataStore().notifications.pruneBefore(
      new Date(Date.now() - days * DAY_MS),
      RETENTION_BATCH
    );
    if (deleted > 0) {
      logger.info(
        "retention deleted {count} notification(s) older than the organization's {days}-day window, read or not",
        {
          component: 'worker-agents/notification-retention',
          count: deleted,
          days,
        }
      );
    }
  };
}

/**
 * why: a 'running' run whose wall clock is spent and whose agent_jobs row
 * no longer exists (completed, dead-lettered with a stale payload, or
 * manually purged) will never be claimed again. Without this it would sit
 * as 'running' for ever.
 *
 * invariant: the live-job check keeps the janitor from racing a real
 * worker. A slow but alive run still has its processing row, and is left
 * alone.
 *
 * why: a run with a cancel request is closed as canceled rather than
 * failed. The request only ever reaches a live worker, so without this a
 * run whose job died after someone pressed Stop would read as a failure
 * nobody had.
 */
export function createStuckRunJanitor() {
  return async function sweep(): Promise<void> {
    const store = getDataStore();
    const stuck = await store.agentRuns.listStaleInProgress(
      new Date(Date.now() - STUCK_RUN_MS),
      50
    );

    for (const run of stuck) {
      if (await store.queues.hasLiveAgentRunJob(run.id)) continue;

      const closed = await store.agentRuns.closeAbandoned(run.id, {
        errorKind: 'timeout',
        error: ABANDONED_ERROR,
      });
      if (closed === null) continue; // why: null means it finished in the meantime
      // invariant: the run log must agree with the run.
      await recordAgentRunOutcome(
        closed === 'canceled'
          ? {
              agentId: run.agentId,
              runId: run.id,
              ownerSubject: run.ownerSubject,
              status: 'canceled',
            }
          : {
              agentId: run.agentId,
              runId: run.id,
              ownerSubject: run.ownerSubject,
              status: 'failed',
              errorKind: 'timeout',
              error: ABANDONED_ERROR,
            }
      );
      logger.warn(
        'run {runId} of agent "{agent}" of {owner} was abandoned (its job left the queue without finishing); the janitor closed it as {status}',
        {
          component: 'worker-agents/janitor',
          ...(await agentAttrs(run.agentId)),
          runId: run.id,
          status: closed,
        }
      );
    }
  };
}

/**
 * why: the usage ledgers (the run log, the token, voice and image ledgers)
 * are kept longer than runs by default, a year against 30 days, because
 * they are what make a year of usage readable after the runs are gone.
 * One bounded, idempotent DELETE per table per pass, as in the run sweep.
 */
export function createUsageRetentionSweep() {
  return async function sweep(): Promise<void> {
    const settingsResult = await getOrgSettings();
    if (!settingsResult.ok) return;
    const days = settingsResult.val.agentUsageRetentionDays;

    const pruned = await getDataStore().agentUsage.pruneLedgersBefore(
      new Date(Date.now() - days * DAY_MS),
      RETENTION_BATCH
    );
    if (
      pruned.runLog > 0 ||
      pruned.llmCalls > 0 ||
      pruned.voice > 0 ||
      pruned.images > 0 ||
      pruned.documents > 0
    ) {
      logger.info(
        'retention pruned {runs} run log row(s), {calls} token ledger row(s), {voice} voice ledger row(s), {images} image ledger row(s) and {documents} document ledger row(s)',
        {
          component: 'worker-agents/usage-retention',
          voice: pruned.voice,
          images: pruned.images,
          documents: pruned.documents,
          runs: pruned.runLog,
          calls: pruned.llmCalls,
        }
      );
    }
  };
}

/**
 * why: unlike the sweeps above this is hygiene on a table nothing reads
 * past a fixed, generous age, not a retention policy an org has a reason
 * to tune. The rows are left by a chat's turn stream heartbeat
 * (@renkei/notifications' presence.ts).
 */
export function createChatPresenceSweep() {
  return async function sweep(): Promise<void> {
    const deleted = await deleteStaleChatPresence(CHAT_PRESENCE_MAX_AGE_MS);
    if (deleted > 0) {
      logger.info('deleted {count} chat presence row(s) whose heartbeat stopped long ago', {
        component: 'worker-agents/chat-presence-sweep',
        count: deleted,
      });
    }
  };
}
