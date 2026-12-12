/**
 * Keeping the organization's key with the admins, and only with them.
 *
 * The key seals what an admin sets up for everybody: a service account's
 * sign-in, and what a bot the organization owns writes. The delegate
 * wraps it once for each admin and opens it through whichever admin's
 * key it holds at the moment (@renkei/user-keys, organization-key.ts).
 * It does not know who an admin is; this module tells it, at the one
 * moment the app is sure — a sign-in, when the session carries the
 * person's roles and their key has just been delegated:
 *
 *   - an admin joins: the first one makes the key, a later one is given
 *     it through an admin who already holds it, nobody having to do
 *     anything. If no such admin has been in the app within their
 *     background window, the newcomer waits and their next sign-in asks
 *     again;
 *   - anyone else leaves: a person who was an admin and is not any more
 *     stops being a way to open the key the next time they sign in.
 *
 * A sign-in never fails over this. The key service not answering leaves
 * things as they were, with a line in the log, and the next sign-in does
 * it again.
 */

import { delegateClient, type DelegateClient } from '@renkei/delegate-client';
import { ROLE_OPERATOR } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';
import type { Session } from '@/lib/session';

/** What the sign-in did about the organization's key, for the route's tests and the log. */
export type OrganizationKeySync = 'created' | 'held' | 'joined' | 'waiting' | 'left' | 'none';

type KeyClient = Pick<DelegateClient, 'joinOrganizationKey' | 'leaveOrganizationKey'>;

export async function syncOrganizationKey(
  session: Session,
  client: KeyClient = delegateClient()
): Promise<OrganizationKeySync> {
  if (!session.roles.includes(ROLE_OPERATOR)) {
    const left = await client.leaveOrganizationKey(session.subject);
    if (!left.ok) {
      logger.warn(
        '{actor} signed in without the admin role, but the key service did not answer when asked to take the organization key from them; if they held it they still do, until their next sign-in: {error}',
        {
          component: 'keys/organization-key',
          ...who(session),
          error: left.err.message ?? left.err.type,
        }
      );
      return 'none';
    }
    if (!left.val) return 'none';
    logger.info(
      '{actor} is no longer an admin, so their copy of the organization key was removed',
      { component: 'keys/organization-key', ...who(session) }
    );
    recordAuditEvent({ actorSubject: session.subject, action: 'organization-key.left' });
    return 'left';
  }
  const joined = await client.joinOrganizationKey(session.subject);
  if (!joined.ok) {
    logger.warn(
      '{actor}, an admin, signed in, but the organization key could not be wrapped for them; they are not a way to open it yet, and their next sign-in tries again: {error}',
      {
        component: 'keys/organization-key',
        ...who(session),
        error: joined.err.message ?? joined.err.type,
      }
    );
    return 'none';
  }
  if (joined.val === 'created') {
    logger.info('{actor} is the first admin to sign in, so the organization key was made', {
      component: 'keys/organization-key',
      ...who(session),
    });
    recordAuditEvent({ actorSubject: session.subject, action: 'organization-key.created' });
  } else if (joined.val === 'joined') {
    logger.info('{actor}, an admin, was given the organization key through another admin', {
      component: 'keys/organization-key',
      ...who(session),
    });
    recordAuditEvent({ actorSubject: session.subject, action: 'organization-key.joined' });
  } else if (joined.val === 'waiting') {
    logger.warn(
      '{actor}, an admin, signed in, but no admin who holds the organization key has been in the app within their background window; nothing was wrapped for {actor}, and their next sign-in after one of those admins tries again',
      { component: 'keys/organization-key', ...who(session) }
    );
  }
  return joined.val;
}
