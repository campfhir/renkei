/**
 * The queue job that writes one person's briefing. It rides the agents
 * worker's queue (agent_jobs); the worker's sweep enqueues it when a
 * briefing comes due, the web app when the person asks for a fresh one.
 */

/** The job's type, and the lane it is enqueued under (an `agents:` source is the agents worker's). */
export const BRIEFING_JOB_TYPE = 'briefing';
export const BRIEFING_JOB_SOURCE = 'agents:briefing';

/** The job that puts a briefing together again from what was last read, after something was marked done. */
export const BRIEFING_REDRAFT_JOB_TYPE = 'briefing-redraft';

export function briefingJob(subject: string) {
  return {
    source: BRIEFING_JOB_SOURCE,
    type: BRIEFING_JOB_TYPE,
    payload: { subject },
    // One at a time per person, and one waiting at most: a refresh pressed
    // twice, or during a scheduled one, queues a single briefing behind it.
    orderingKey: `briefing:${subject}`,
    coalesce: true,
  };
}

/**
 * A type of its own, so one waiting never stands in for a full briefing;
 * the same ordering key, so the two never write at once.
 */
export function briefingRedraftJob(subject: string) {
  return { ...briefingJob(subject), type: BRIEFING_REDRAFT_JOB_TYPE };
}
