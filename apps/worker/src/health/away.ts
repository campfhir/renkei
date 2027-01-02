/**
 * Who has been away, for the sweeps that work on a person's own grant.
 *
 * A grant is opened with its holder's key, which the delegate holds only
 * while that person keeps coming back (docs/delegate-key-design.md). The
 * upkeep sweeps (Graph subscriptions, the WebEx webhook) ask for every
 * grant on every pass, so for someone who has stopped using Renkei each
 * pass failed the same way and wrote the same two warnings, theirs and
 * the delegate's, for as long as the grant existed.
 *
 * So a sweep leaves a person alone once they have not used a session for
 * a week, before it asks the delegate at all. Nothing of theirs is
 * removed: the first pass after they are back picks them up as before.
 * Only someone whose last use is KNOWN to be that old is left out: the
 * later of their newest session use and the day their identity records
 * them as last seen, which outlives an expired session's row. A person
 * nothing is known of is still tried.
 *
 * Someone whose webhooks were stopped (by an administrator, by thirty
 * days away, or because they were deactivated) is left alone too, until
 * they sign in again (inactive-webhooks.ts).
 */

import { getDataStore } from '@renkei/db';
import { logger } from '../logger';

export const AWAY_AFTER_DAYS = 7;
const AWAY_AFTER_MS = AWAY_AFTER_DAYS * 24 * 60 * 60_000;

export interface AwayCheck {
  /** Whether the holder of a grant has been away long enough to be left alone this pass. */
  isAway(subject: string | null | undefined): boolean;
  /**
   * Say who was left alone, once the pass is over. Written when the list
   * is not the one this process reported last, so a steady state is one
   * line and not one a pass.
   */
  report(component: string, what: string): void;
}

/** What each sweep last reported, by component, so the same list is not said again. */
const reported = new Map<string, string>();

/** Test-only: forget what was reported. */
export function resetAwayReportsForTests(): void {
  reported.clear();
}

/**
 * Each person's last session use, read once for the pass. When it cannot
 * be read nobody counts as away, and the pass goes on as it always did.
 */
export async function awayCheck(now: Date): Promise<AwayCheck> {
  const lastUsed = new Map<string, Date>();
  const stopped = new Set<string>();
  try {
    const store = getDataStore();
    for (const row of await store.sessions.lastUsedBySubject()) {
      lastUsed.set(row.subject, row.lastUsedAt);
    }
    for (const row of await store.identities.lastSeen()) {
      const known = lastUsed.get(row.subject);
      if (row.lastSeenAt && (!known || row.lastSeenAt > known)) {
        lastUsed.set(row.subject, row.lastSeenAt);
      }
    }
    for (const subject of await store.identities.webhooksStoppedSubjects()) stopped.add(subject);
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
      if (stopped.has(subject)) return true;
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
