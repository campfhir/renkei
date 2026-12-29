/**
 * Telling administrators what people reported (the `reports` table).
 *
 * A reported problem is told of at once, to every administrator who has
 * not switched that off. Ratings of chat replies are different: they can
 * come often, so nobody is told unless they asked to be, and then never
 * one each — a sweep counts what gathered and says so at most once an
 * hour (the claim in the store is the lock, so of several replicas one
 * sends).
 *
 * An administrator here is a person holding an unexpired session with the
 * operator role: the roles are the identity provider's, recorded at
 * sign-in, and there is no other list of who administers.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { getNotificationPrefs } from '@renkei/user-prefs';

const OPERATOR_ROLE = 'renkei-operator';
/** Where an administrator reads reports. */
export const REPORTS_PAGE = '/admin/reports';
/** A ratings digest goes out at most once in this span. */
export const RATINGS_DIGEST_QUIET_MS = 60 * 60_000;

export const REPORT_ISSUE_KIND = 'report_issue';
export const REPORT_RATINGS_KIND = 'report_ratings';

/** The headline an administrator's notification carries for a reported problem. */
export function issueHeadline(reporter: string): string {
  return `${reporter} reported a problem`;
}

/** The digest's headline; null when nothing was rated. */
export function ratingsHeadline(counts: { up: number; down: number }): string | null {
  const total = counts.up + counts.down;
  if (total === 0) return null;
  const parts = [
    ...(counts.down > 0 ? [`${counts.down} down`] : []),
    ...(counts.up > 0 ? [`${counts.up} up`] : []),
  ];
  return `${total} chat ${total === 1 ? 'reply was' : 'replies were'} rated: ${parts.join(', ')}`;
}

async function tell(
  wants: 'reportIssues' | 'reportRatings',
  now: Date,
  row: { kind: string; headline: string; refUrl: string },
  except: string | null = null
): Promise<string[]> {
  const store = getDataStore();
  const told: string[] = [];
  for (const subject of await store.sessions.subjectsWithRole(OPERATOR_ROLE, now)) {
    if (subject === except) continue;
    const prefs = await getNotificationPrefs(subject, { fresh: true });
    if (!prefs[wants]) continue;
    await store.notifications.insert({
      id: randomUUID(),
      subject,
      kind: row.kind,
      category: null,
      connector: null,
      tool: null,
      entity: null,
      headline: row.headline,
      refUrl: row.refUrl,
      agentId: null,
      agentName: null,
      runId: null,
      meta: null,
    });
    told.push(subject);
  }
  return told;
}

/**
 * Tell the administrators of a problem somebody reported; returns who was
 * told. The reporter is not told of their own report.
 */
export async function notifyAdminsOfIssue(input: {
  reportId: string;
  reporterSubject: string;
  reporterName: string;
  now: Date;
}): Promise<string[]> {
  return tell(
    'reportIssues',
    input.now,
    {
      kind: REPORT_ISSUE_KIND,
      headline: issueHeadline(input.reporterName),
      refUrl: `${REPORTS_PAGE}?report=${input.reportId}`,
    },
    input.reporterSubject
  );
}

/**
 * The ratings digest: count what was rated since the last one and tell the
 * administrators who asked. Does nothing while a digest went out within the
 * hour, or when nothing was rated. Returns the counts and who was told.
 */
export async function sendRatingsDigest(
  now: Date
): Promise<{ up: number; down: number; told: string[] }> {
  const counts = await getDataStore().reports.claimRatingsDigest(
    now,
    new Date(now.getTime() - RATINGS_DIGEST_QUIET_MS)
  );
  const headline = ratingsHeadline(counts);
  if (!headline) return { ...counts, told: [] };
  const told = await tell('reportRatings', now, {
    kind: REPORT_RATINGS_KIND,
    headline,
    refUrl: `${REPORTS_PAGE}?kind=rating`,
  });
  return { ...counts, told };
}
