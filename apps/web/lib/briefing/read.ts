/**
 * A person's Home briefing as Home reads it: the latest one, opened, and
 * what state it is in. Strictly their own: a briefing is sealed under the
 * person's key and read by subject.
 *
 * Writing one is the agents worker's (apps/worker-agents/src/briefing.ts);
 * this side reads the row and asks for a fresh one.
 */

import { getDataStore } from '@renkei/db';
import { briefingJob, parseBriefingDocument, type BriefingDocument } from '@renkei/briefing';
import { delegateClient } from '@renkei/delegate-client';
import { agentJobsQueue } from '@renkei/queue';
import { getBriefingPrefs } from '@renkei/user-prefs';

/** How long a briefing "being written" is believed: past it the writer is taken for dead. */
const WRITING_MINUTES = 20;

export interface BriefingView {
  /** False when the person turned their briefing off: Home shows the chat box alone. */
  enabled: boolean;
  /** The latest briefing; null before their first, or when it would not open. */
  document: BriefingDocument | null;
  generatedAt: string | null;
  /** One is being written now. */
  updating: boolean;
  /**
   * Why the last attempt wrote nothing, when it did not: 'needs-sign-in'
   * (their key is not delegated; signing in again renews it) or 'failed'.
   */
  problem: 'needs-sign-in' | 'failed' | null;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function readBriefing(subject: string, now: Date = new Date()): Promise<BriefingView> {
  const prefs = await getBriefingPrefs(subject, { fresh: true });
  if (!prefs.enabled) {
    return { enabled: false, document: null, generatedAt: null, updating: false, problem: null };
  }
  const row = await getDataStore().briefings.get(subject);
  let document: BriefingDocument | null = null;
  if (row?.content) {
    const opened = await delegateClient().openForSubject(subject, [row.content]);
    const text = opened.ok ? opened.val[0] : null;
    document = text ? parseBriefingDocument(parsed(text)) : null;
  }
  const writingSince = row?.runningSince?.getTime() ?? null;
  return {
    enabled: true,
    document,
    generatedAt: document && row?.generatedAt ? row.generatedAt.toISOString() : null,
    updating: writingSince !== null && now.getTime() - writingSince < WRITING_MINUTES * 60_000,
    problem: !row?.lastError
      ? null
      : row.lastError === 'needs-sign-in'
        ? 'needs-sign-in'
        : 'failed',
  };
}

export type RefreshOutcome = 'queued' | 'off' | 'unavailable';

/**
 * Ask for a fresh briefing now. Pressed twice, or while one is being
 * written, it queues one briefing behind the one in hand (the job
 * coalesces), never a pile.
 */
export async function refreshBriefing(subject: string): Promise<RefreshOutcome> {
  const prefs = await getBriefingPrefs(subject, { fresh: true });
  if (!prefs.enabled) return 'off';
  const enqueued = await agentJobsQueue().producer.enqueue(briefingJob(subject));
  return enqueued.ok ? 'queued' : 'unavailable';
}
