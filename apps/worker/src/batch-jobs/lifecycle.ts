/**
 * why: a batch has two audiences beyond its own row, announced from one place
 * so they can never drift. The owner gets a notification row and, where
 * their Preferences ask for it, an Outlook mail or a WebEx note, gated by
 * `batchStarted`/`batchFinished`/`batchFailed`. Agents get a
 * `batch/job.started` or `batch/job.completed` domain event, which the
 * interactive worker's dispatch fans out to the owner's event triggers. That
 * is how "OCR the folder overnight, then have an agent file what it produced
 * into OnBase" chains without polling: the completion event carries the
 * batch id, and the agent reads the staged documents out of the sandbox
 * under it.
 *
 * invariant: a scheduled batch's owner is the schedule's owner. `createBatch`
 * copies the subject over, so nothing here knows whether a batch was started
 * by hand or by the sweep.
 *
 * invariant: a batch is announced exactly once. The caller passes the row the
 * store handed back from a terminal transition, and the store hands one back
 * only to the single call that made the transition (`recordItemOutcome`'s
 * guarded flip). A redelivered message or a concurrent finisher never
 * reaches this module with the same batch twice, so no second lock is
 * needed.
 *
 * why: every step is a WARN and carries on. By the time this runs the
 * transition has happened, and a redelivery would find the batch terminal
 * and do nothing. Throwing would not retry; it would only lose the event
 * later instead of now. The batch page is the record; this is reach.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { loadKeyring } from '@renkei/crypto';
import { sendPush } from '@renkei/notifications';
import { batchEventForStatus, getNotificationPrefs, type BatchEvent } from '@renkei/user-prefs';
import { batchKindLabel, describeBatchOutcome, type BatchJobRow } from '@renkei/batch-jobs-store';
import { publishDomainEvent } from '../domain-events';
import { deliverToOwnerChannels } from '../handlers/owner-channels';
import { registrationUrl } from '../handlers/feed-url';
import { logger } from '../logger';
import { whoIs } from '../log-actor';

const COMPONENT = 'batch-jobs/lifecycle';

export const BATCH_JOBS_CONNECTOR = 'batch-jobs';

export type BatchPhase = 'started' | 'completed';

/**
 * invariant: mirrored by apps/web/lib/notifications/batch-meta.ts, which parses
 * it back. Change both together.
 */
export interface BatchNotificationMeta {
  batchId: string;
  kind: string;
  kindLabel: string;
  name: string;
  status: string;
  total: number | null;
  succeeded: number;
  failed: number;
  /** invariant: already-processed items the batch deliberately did not run. */
  skipped: number;
  error: string | null;
  scheduleId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export function batchNotificationMeta(batch: BatchJobRow): BatchNotificationMeta {
  return {
    batchId: batch.id,
    kind: batch.kind,
    kindLabel: batchKindLabel(batch.kind),
    name: batch.name,
    status: batch.status,
    total: batch.total,
    succeeded: batch.succeeded,
    failed: batch.failed,
    skipped: batch.skipped,
    error: batch.last_error,
    scheduleId: batch.schedule_id,
    startedAt: batch.started_at ? batch.started_at.toISOString() : null,
    finishedAt: batch.finished_at ? batch.finished_at.toISOString() : null,
  };
}

/**
 * invariant: every key here is a `provides` entry on the matching
 * TRIGGER_EVENT_CATALOG row, and the filters compare `kind`, `status` and
 * `name` as strings.
 *
 * why: numbers stay numbers. The engine renders them, and an agent asked to
 * "retry if failed > 0" reads them more naturally that way.
 */
export function batchEventData(batch: BatchJobRow, phase: BatchPhase): Record<string, unknown> {
  const identity = {
    batchId: batch.id,
    name: batch.name,
    kind: batch.kind,
    kindLabel: batchKindLabel(batch.kind),
    scheduleId: batch.schedule_id ?? '',
  };
  if (phase === 'started') return identity;
  return {
    ...identity,
    status: batch.status,
    total: batch.total ?? 0,
    succeeded: batch.succeeded,
    failed: batch.failed,
    skipped: batch.skipped,
    summary: describeBatchOutcome(batch),
    error: batch.total === null ? (batch.last_error ?? '') : '',
  };
}

function phraseFor(phase: BatchPhase): string {
  return phase === 'started' ? 'started' : 'finished';
}

/** invariant: 'partial' is a finish with news in it, not a failure. */
function notificationKindFor(batch: BatchJobRow, phase: BatchPhase): string {
  if (phase === 'started') return 'batch_started';
  return batch.status === 'failed' ? 'batch_failed' : 'batch_finished';
}

function headlineFor(batch: BatchJobRow, phase: BatchPhase): string {
  const name = `“${batch.name}”`;
  if (phase === 'started') return `${name} started`;
  const outcome = describeBatchOutcome(batch);
  switch (batch.status) {
    case 'failed':
      return `${name} failed: ${outcome}`;
    case 'partial':
      return `${name} finished with failures: ${outcome}`;
    default:
      return `${name} finished: ${outcome}`;
  }
}

async function publish(batch: BatchJobRow, phase: BatchPhase): Promise<void> {
  const at = phase === 'started' ? batch.started_at : batch.finished_at;
  try {
    await publishDomainEvent({
      provider: 'batch',
      type: phase === 'started' ? 'job.started' : 'job.completed',
      ownerSubject: batch.subject,
      data: batchEventData(batch, phase),
      occurredAt: at ? at.toISOString() : new Date().toISOString(),
      orderingKey: `batch/${batch.id}`,
    });
  } catch (error) {
    logger.warn(
      '{actor}\'s batch "{name}" {phrase}, but the event for agents was not published; no trigger will fire on it: {error}',
      {
        component: COMPONENT,
        ...(await whoIs(batch.subject)),
        batchJobId: batch.id,
        name: batch.name,
        phase,
        phrase: phraseFor(phase),
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

async function notifyOwner(batch: BatchJobRow, phase: BatchPhase): Promise<void> {
  const prefs = await getNotificationPrefs(batch.subject);
  const key: BatchEvent = phase === 'started' ? 'batchStarted' : batchEventForStatus(batch.status);
  const wanted = prefs[key];

  if (!wanted || (!wanted.app && !wanted.email && !wanted.webex)) return;

  const headline = headlineFor(batch, phase);
  const kindLabel = batchKindLabel(batch.kind);
  const owner = await whoIs(batch.subject);

  if (wanted.app) {
    const id = randomUUID();
    try {
      await getDataStore().notifications.insert({
        id,
        subject: batch.subject,
        kind: notificationKindFor(batch, phase),
        category: null,
        connector: BATCH_JOBS_CONNECTOR,
        tool: null,
        entity: 'batch',
        headline,
        refUrl: null,
        refId: batch.name,
        agentId: null,
        agentName: null,
        runId: null,
        meta: batchNotificationMeta(batch),
      });

      const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
      if (keyResult.ok) {
        void sendPush(
          batch.subject,
          keyResult.val,
          {
            title: headline,
            body: kindLabel,
            tag: `batch:${batch.id}`,
            refUrl: null,
            notificationId: id,
          },
          {
            // why: sendPush's own words ride as {outcome}. The owner and batch are
            // resolved here, where the async context is.
            log: (message, meta) =>
              logger.warn(
                '{actor} was not reached by push about batch "{name}" ({outcome}): {error}',
                {
                  ...meta,
                  ...owner,
                  batchJobId: batch.id,
                  name: batch.name,
                  outcome: message,
                  error: meta.error ?? '',
                }
              ),
          }
        );
      }
    } catch (error) {
      logger.warn(
        '{actor}\'s batch "{name}" {phrase}, but no notification was recorded in their feed and no push was sent: {error}',
        {
          component: COMPONENT,
          ...owner,
          batchJobId: batch.id,
          name: batch.name,
          phrase: phraseFor(phase),
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }

  if (wanted.email || wanted.webex) {
    const base = await registrationUrl();
    const link = base ? `${base}/batch-jobs/${batch.id}` : null;
    const body =
      `${kindLabel} batch “${batch.name}” ${phase === 'started' ? 'started' : describeBatchOutcome(batch)}.` +
      (link ? `\n\nSee the batch: ${link}` : '');
    await deliverToOwnerChannels({
      ownerSubject: batch.subject,
      email: wanted.email,
      webex: wanted.webex,
      heading: headline,
      body,
      log: { component: COMPONENT, ...owner, batchJobId: batch.id, name: batch.name },
    });
  }
}

async function announce(batch: BatchJobRow, phase: BatchPhase): Promise<void> {
  // why: agents first. The event is the cheaper, more consequential half, and a
  // chained agent waiting on it should not queue behind a mail send.
  await publish(batch, phase);
  try {
    await notifyOwner(batch, phase);
  } catch (error) {
    logger.warn(
      '{actor}\'s batch "{name}" {phrase}, but they were not notified; the batch page still shows it: {error}',
      {
        component: COMPONENT,
        ...(await whoIs(batch.subject)),
        batchJobId: batch.id,
        name: batch.name,
        phrase: phraseFor(phase),
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

/** invariant: call with the row `beginDiscovery` returned. */
export async function announceBatchStarted(batch: BatchJobRow): Promise<void> {
  await announce(batch, 'started');
}

/**
 * invariant: call with the row a terminal transition returned (`failBatch`,
 * `completeEmptyBatch`, or `recordItemOutcome` when it finalized), never
 * with a row read back afterwards, which is how a batch would get announced
 * twice.
 */
export async function announceBatchFinished(batch: BatchJobRow): Promise<void> {
  await announce(batch, 'completed');
}
