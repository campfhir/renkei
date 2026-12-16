/**
 * why: a grant is opened with its holder's key, which the delegate holds only
 * while that person keeps coming back (docs/delegate-key-design.md). The
 * upkeep sweeps (Graph subscriptions, the WebEx webhook) ask for every grant
 * on every pass, so for someone who has stopped using Renkei each pass failed
 * the same way and wrote the same two warnings, theirs and the delegate's, for
 * as long as the grant existed. So a sweep leaves a person alone once they
 * have not used a session for a week, before it asks the delegate at all.
 *
 * invariant: nothing of theirs is removed: the first pass after they are back
 * picks them up as before. Only someone whose last use is known to be that old
 * is left out. A person with no session row (signed out, or never signed in
 * here) is still tried, since nothing says how long they have been gone.
 */

import { getDataStore } from '@renkei/db';
import { logger } from '../logger';

export const AWAY_AFTER_DAYS = 7;
const AWAY_AFTER_MS = AWAY_AFTER_DAYS * 24 * 60 * 60_000;

export interface AwayCheck {
  isAway(subject: string | null | undefined): boolean;
  /**
   * why: written only when the list is not the one this process reported last,
   * so a steady state is one line and not one a pass.
   */
  report(component: string, what: string): void;
}

const reported = new Map<string, string>();

export function resetAwayReportsForTests(): void {
  reported.clear();
}

/**
 * invariant: when the last session uses cannot be read nobody counts as away,
 * and the pass goes on as it always did.
 */
export async function awayCheck(now: Date): Promise<AwayCheck> {
  const lastUsed = new Map<string, Date>();
  try {
    for (const row of await getDataStore().sessions.lastUsedBySubject()) {
      lastUsed.set(row.subject, row.lastUsedAt);
    }
  } catch (error) {
    logger.warn(
      'the session table could not be read to see who has been away; this pass checks everyone: {error}',
      {
        component: 'health/away',
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
  const cut = now.getTime() - AWAY_AFTER_MS;
  const left = new Set<string>();
  return {
    isAway(subject) {
      if (!subject) return false;
      const seen = lastUsed.get(subject);
      if (!seen || seen.getTime() >= cut) return false;
      left.add(subject);
      return true;
    },
    report(component, what) {
      const subjects = [...left].sort();
      const key = subjects.join('\n');
      if (reported.get(component) === key) return;
      reported.set(component, key);
      if (subjects.length === 0) return;
      logger.info(
        `{count} people have not used Renkei for ${AWAY_AFTER_DAYS} days, so ${what} this pass; each is picked up again on the first pass after they are back`,
        { component, count: subjects.length, subjects: subjects.join(', ') }
      );
    },
  };
}
