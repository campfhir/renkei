/**
 * Deactivating a person, and putting them back.
 *
 * A deactivated person cannot sign in, holds no permissions, is offered
 * in no list of people to share with or add, and nothing runs for them:
 * their sessions and tokens end, their webhooks stop, and their bots'
 * tasks are refused (apps/worker-agents). Nothing of theirs is removed.
 * They stay on the projects, spaces and teams they were on, shown as
 * inactive, so the work they own can be seen and handed on; and an
 * administrator reactivating them puts them back as they were.
 *
 * Nobody deactivates themselves, so there is always the administrator
 * who did the deactivating left.
 */

import { forgetActor, getDataStore } from '@renkei/db';
import { stopPersonWebhooks, type StoppedWebhooks } from './webhook-stops';

export type DeactivationProblem = 'self' | 'missing' | 'already';

export interface Deactivated {
  sessions: number;
  accessTokens: number;
  refreshTokens: number;
  webhooks: StoppedWebhooks;
}

export async function deactivatePerson(change: {
  subject: string;
  by: string;
  at: Date;
  /** The app's address, which a WebEx webhook is found by. */
  origin?: string;
}): Promise<{ ok: true; ended: Deactivated } | { ok: false; problem: DeactivationProblem }> {
  if (change.subject === change.by) return { ok: false, problem: 'self' };
  const store = getDataStore();
  if (!(await store.identities.deactivate(change.subject, change.by, change.at))) {
    const known = await store.identities.get(change.subject);
    return { ok: false, problem: known ? 'already' : 'missing' };
  }
  // Before their sessions end: a grant opens only while its holder's key is held.
  const webhooks = await stopPersonWebhooks(change.subject, change.at, {
    record: false,
    origin: change.origin,
  });
  const revoked = await store.sessions.revokeAll(change.subject);
  forgetActor(change.subject);
  return { ok: true, ended: { ...revoked, webhooks } };
}

/** False when the person was not deactivated. They sign in again to carry on. */
export async function reactivatePerson(subject: string): Promise<boolean> {
  const back = await getDataStore().identities.reactivate(subject);
  if (back) forgetActor(subject);
  return back;
}

/** Whether a person is deactivated; a stranger is not. */
export async function isDeactivated(subject: string): Promise<boolean> {
  return (await getDataStore().identities.deactivatedAt(subject)) !== null;
}

/** The deactivated among these people: the ones nothing may be shared with or given to. */
export async function deactivatedAmong(subjects: readonly string[]): Promise<string[]> {
  if (subjects.length === 0) return [];
  const gone = new Set(await getDataStore().identities.deactivatedSubjects());
  return subjects.filter((subject) => gone.has(subject));
}

/** What a route answers when someone deactivated is named to share with or add. */
export const DEACTIVATED_REFUSAL = 'This person is deactivated and cannot be added.';
