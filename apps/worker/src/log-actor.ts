/**
 * why: these lookups exist only so a log line names a person and their email
 * instead of "5b21a397a6d3c211bbc5f967". That is worth a query and not worth an
 * exception: indexing that fails because a display name could not be resolved
 * would be a bad trade, and a jest mock missing the export is enough to cause
 * exactly that.
 *
 * invariant: total functions. Anything unexpected degrades to the id, which is
 * still the thing you would search on.
 *
 * why: the attribute shapes are the vocabulary in docs/logging.md, built here
 * rather than imported so a test that mocks `@renkei/db` down to `getDataStore`
 * still logs.
 */

import {
  describeAccountActor,
  describeActor,
  describeAgent,
  type Actor,
  type ActorFields,
  type AgentFields,
} from '@renkei/db';

function fallback(id: string | null | undefined): Actor {
  const name = id ?? '(none)';
  return { subject: name, displayName: name, email: null, label: name };
}

/** invariant: never throws. */
export async function actorForSubject(subject: string | null | undefined): Promise<Actor> {
  try {
    return await describeActor(subject);
  } catch {
    return fallback(subject);
  }
}

/** invariant: never throws. */
export async function actorForAccount(accountId: string | null | undefined): Promise<Actor> {
  try {
    return await describeAccountActor(accountId);
  } catch {
    return fallback(accountId);
  }
}

export function actorFields(actor: Actor): ActorFields {
  return {
    subject: actor.subject,
    user: actor.displayName,
    email: actor.email,
    actor: actor.label,
  };
}

export async function whoIs(subject: string | null | undefined): Promise<ActorFields> {
  return actorFields(await actorForSubject(subject));
}

export async function whoHas(accountId: string | null | undefined): Promise<ActorFields> {
  return actorFields(await actorForAccount(accountId));
}

/**
 * invariant: without a name on the row the agent is read, and one that is gone
 * logs as '(unknown agent)'. Never throws.
 */
export async function whichAgentOf(row: {
  agentId: string;
  agentName?: string | null;
  ownerSubject: string | null | undefined;
}): Promise<AgentFields> {
  let agentName = row.agentName ?? null;
  if (!agentName) {
    try {
      agentName = (await describeAgent(row.agentId)).agentName;
    } catch {
      agentName = '(unknown bot)';
    }
  }
  const owner = await actorForSubject(row.ownerSubject);
  return {
    agentId: row.agentId,
    agent: agentName,
    ownerSubject: owner.subject,
    ownerName: owner.displayName,
    ownerEmail: owner.email,
    owner: owner.label,
  };
}
