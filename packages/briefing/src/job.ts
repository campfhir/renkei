/**
 * The queue job that writes one person's briefing. It rides the agents
 * worker's queue (agent_jobs); the worker's sweep enqueues it when a
 * briefing comes due, the web app when the person asks for a fresh one.
 */

/** The job's type, and the lane it is enqueued under (an `agents:` source is the agents worker's). */
export const BRIEFING_JOB_TYPE = 'briefing';
export const BRIEFING_JOB_SOURCE = 'agents:briefing';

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
