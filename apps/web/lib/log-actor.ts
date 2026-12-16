/**
 * invariant: every line about something a person did carries the person:
 * display name, email and subject together (docs/logging.md). None of
 * these helpers throw: a line about someone the identity table does not
 * know names them by subject, which is still what you would search on.
 *
 * why: a route handler has the session, which already describes its
 * subject, so `who(session)` is synchronous and free. A line about some
 * other subject (the owner of a shared agent, the grantor of a token)
 * resolves it with `whoIs`, from the same five-minute cache the workers
 * use.
 */

import {
  actorAttrs,
  actorFields,
  actorFrom,
  agentAttrs,
  agentAttrsFor,
  type ActorFields,
  type AgentFields,
} from '@renkei/db';
import type { Session } from '@/lib/session';

/**
 * why: a session built without `actor` (a test's stub) is tolerated by
 * naming the subject.
 */
export function who(
  session: Pick<Session, 'subject'> & Partial<Pick<Session, 'actor'>>
): ActorFields {
  return actorFields(session.actor ?? actorFrom(session.subject, null, null));
}

export const whoIs: (subject: string | null | undefined) => Promise<ActorFields> = actorAttrs;

export const whichAgent: (agentId: string | null | undefined) => Promise<AgentFields> = agentAttrs;

export const whichAgentOf = agentAttrsFor;
