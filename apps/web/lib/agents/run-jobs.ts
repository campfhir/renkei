/**
 * invariant: no queue row may resume or double-process a run that
 * force-halt.ts closed out from under it. This is queue plumbing, not run
 * state: the work is the data store's `queues.discardAgentRunJobs`, one
 * transaction on Postgres.
 */

import { getDataStore } from '@renkei/db';

/**
 * why: bypasses the janitor's live-job check on purpose: that safety check is
 * what makes the force-halt override necessary in the first place.
 *
 * invariant: a row still 'processing' is treated the same as a 'pending' one
 * and never gets claimed again; the run's dead letters are dropped too.
 */
export async function discardRunJobs(runId: string): Promise<void> {
  await getDataStore().queues.discardAgentRunJobs(runId);
}
