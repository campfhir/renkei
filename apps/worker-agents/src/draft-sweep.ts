/**
 * why: a draft is claimed by flipping `queued` → `running`, which is what makes
 * a redelivered queue row a no-op. The cost is that a process which dies
 * mid-draft leaves a row nothing can ever claim again: the queue retries, the
 * claim fails, and the builder polls a draft that will never move. So a
 * `running` row past a generous deadline is failed with a message that says
 * what happened: a draft that visibly gave up is worth far more than one that
 * spins forever.
 *
 * why: drafts accumulate. They hold prose someone wrote and the steps they were
 * editing (content, not telemetry), so they are pruned rather than kept
 * indefinitely. Consumed ones especially: their result is already in an agent.
 */

import { getDataStore } from '@renkei/db';
import { logger } from './logger';

export const DRAFT_SWEEP_INTERVAL_MS = 5 * 60_000;

/**
 * why: generously past the worst honest case: the run route's own drafting can
 * take a few minutes of model time, and the worker's token is good for twenty.
 * Anything past this is not slow, it is gone.
 */
const STUCK_MINUTES = 25;

/** why: drafts are content; they do not outlive their usefulness by much. */
const RETENTION_DAYS = 14;
const RETENTION_BATCH = 500;

export function createDraftSweep() {
  return async function sweep(): Promise<void> {
    const store = getDataStore().agentDrafts;
    const now = Date.now();
    const rescued = await store.failStuck(
      new Date(now - STUCK_MINUTES * 60_000),
      'Drafting stopped unexpectedly and did not finish. Try again.'
    );
    if (rescued > 0) {
      // why: at warn, because a draft dying mid-flight means a process died
      // mid-flight, which is worth someone's attention even though the user is
      // told.
      logger.warn(
        'marked {count} agent draft(s) failed that had been drafting for over {minutes} minutes; their authors are told to try again',
        {
          component: 'worker-agents/draft-sweep',
          count: rescued,
          minutes: STUCK_MINUTES,
        }
      );
    }

    const pruned = await store.pruneBefore(
      new Date(now - RETENTION_DAYS * 86_400_000),
      RETENTION_BATCH
    );
    if (pruned > 0) {
      logger.info('retention deleted {count} agent draft(s) older than {days} days', {
        component: 'worker-agents/draft-sweep',
        count: pruned,
        days: RETENTION_DAYS,
      });
    }
  };
}
