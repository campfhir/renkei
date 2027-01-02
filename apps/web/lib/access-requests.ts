/**
 * Asking for more access for someone inside a project or a space.
 *
 * Whoever runs a project, or owns a space, gives roles there only as far
 * as the person's permissions in the organization allow
 * (lib/projects/ceiling.ts, lib/chat/space-ceiling.ts). When they want
 * more for someone, they ask: the ask names the person, the place and
 * the permissions that are missing, and waits on Organization › Access ›
 * Requests. Whoever looks after people and roles answers it by giving
 * the person those permissions as their own, by giving them a role that
 * holds them, or by declining; the asker is told either way. Nothing in
 * the project or space changes by the answer: the asker gives the role
 * there once it is allowed.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type AccessRequestRecord } from '@renkei/db';
import { EVERYTHING, isPermission, type Permission } from '@/lib/permissions';
import { isDeactivated } from '@/lib/people/deactivation';
import { permissionLabels } from '@/lib/projects/ceiling';
import { givePersonPermissions, refreshSessions } from '@/lib/roles';

type Refusal = { ok: false; status: number; error: string };
const refuse = (status: number, error: string): Refusal => ({ ok: false, status, error });

export interface AccessRequestView {
  id: string;
  subject: string;
  /** The person's name, else their email, else the subject. */
  name: string;
  requestedBy: string;
  requestedByName: string;
  kind: 'project' | 'space';
  resourceName: string;
  permissions: string[];
  /** The permissions as a person reads them. */
  asks: string;
  note: string | null;
  createdAt: string;
}

export interface Ask {
  by: string;
  kind: 'project' | 'space';
  resource: { id: string; name: string };
  subject: string;
  /** What the person lacks for what the asker wants to give them. */
  permissions: readonly Permission[];
  note: string | null;
  at: Date;
}

/** File an ask. One open ask per person and place: a second says so. */
export async function askForAccess(
  ask: Ask
): Promise<{ ok: true; request: AccessRequestRecord } | Refusal> {
  const store = getDataStore();
  if (ask.permissions.length === 0) return refuse(400, 'Their roles already allow that.');
  if (!(await store.identities.get(ask.subject)) || (await isDeactivated(ask.subject))) {
    return refuse(404, 'That person is not in your organization.');
  }
  const open = await store.accessRequests.listOpenFor(ask.kind, ask.resource.id);
  if (open.some((one) => one.subject === ask.subject)) {
    return refuse(409, 'An administrator has already been asked about this person.');
  }
  const request = await store.accessRequests.create({
    id: randomUUID(),
    subject: ask.subject,
    requestedBy: ask.by,
    kind: ask.kind,
    resourceId: ask.resource.id,
    resourceName: ask.resource.name,
    permissions: [...ask.permissions],
    note: ask.note,
    at: ask.at,
  });
  return { ok: true, request };
}

/** Every open ask, oldest first, with the names a person reads. */
export async function openAccessRequests(): Promise<AccessRequestView[]> {
  const store = getDataStore();
  const open = await store.accessRequests.listOpen();
  const subjects = [...new Set(open.flatMap((ask) => [ask.subject, ask.requestedBy]))];
  const people = subjects.length > 0 ? await store.identities.listBySubjects(subjects) : [];
  const nameOf = (subject: string) => {
    const person = people.find((identity) => identity.subject === subject);
    return person?.displayName ?? person?.email ?? subject;
  };
  return open.map((ask) => ({
    id: ask.id,
    subject: ask.subject,
    name: nameOf(ask.subject),
    requestedBy: ask.requestedBy,
    requestedByName: nameOf(ask.requestedBy),
    kind: ask.kind,
    resourceName: ask.resourceName,
    permissions: ask.permissions,
    asks: permissionLabels(ask.permissions),
    note: ask.note,
    createdAt: ask.createdAt.toISOString(),
  }));
}

export type Answer =
  /** The permissions asked for, given to the person as their own. */
  | { how: 'permissions' }
  /** A role that holds them, given beside the person's others. */
  | { how: 'role'; roleId: string }
  | { how: 'declined' };

export type Answered =
  { ok: true; request: AccessRequestRecord; granted: boolean; role: string | null } | Refusal;

/**
 * Answer an open ask. `held` is what the person answering holds: nobody
 * gives what they do not hold themselves. A role given must hold
 * everything asked for, or the ask would still stand.
 */
export async function answerAccessRequest(
  id: string,
  answer: Answer,
  by: { subject: string; held: readonly string[] },
  at: Date
): Promise<Answered> {
  const store = getDataStore();
  const request = await store.accessRequests.get(id);
  if (!request || request.decidedAt) return refuse(404, 'That request is no longer open.');
  const within = (permissions: readonly string[]) =>
    by.held.includes(EVERYTHING) || permissions.every((one) => by.held.includes(one));
  let role: string | null = null;

  if (answer.how === 'permissions') {
    if (!within(request.permissions)) {
      return refuse(403, 'You can only give what you hold yourself.');
    }
    const own = await store.roles.personPermissions(request.subject);
    const given = await givePersonPermissions({
      subject: request.subject,
      permissions: [...new Set([...own, ...request.permissions.filter(isPermission)])],
      by: by.subject,
      at,
    });
    if (!given) return refuse(400, 'What was asked for is no longer a permission there is.');
  } else if (answer.how === 'role') {
    const found = await store.roles.get(answer.roleId);
    if (!found) return refuse(400, 'There is no such role.');
    if (!within(found.permissions)) return refuse(403, 'You can only give what you hold yourself.');
    const covers =
      found.permissions.includes(EVERYTHING) ||
      request.permissions.every((one) => found.permissions.includes(one));
    if (!covers) return refuse(400, `${found.name} does not hold what was asked for.`);
    await store.roles.add({ subject: request.subject, roleIds: [found.id], by: by.subject, at });
    await refreshSessions([request.subject]);
    role = found.name;
  }

  const granted = answer.how !== 'declined';
  if (!(await store.accessRequests.decide(id, by.subject, granted ? 'granted' : 'declined', at))) {
    return refuse(404, 'That request is no longer open.');
  }
  const person = await store.identities.get(request.subject);
  const name = person?.displayName ?? person?.email ?? request.subject;
  // The asker is told, and gives the role in their project or space themselves.
  await store.notifications.insert({
    id: randomUUID(),
    subject: request.requestedBy,
    kind: 'notice',
    category: null,
    connector: null,
    tool: null,
    entity: null,
    headline: granted
      ? `${name} can now be given more in ${request.resourceName}`
      : `More access for ${name} in ${request.resourceName} was declined`,
    refUrl: request.kind === 'project' ? `/projects/${request.resourceId}` : `/spaces`,
    agentId: null,
    agentName: null,
    runId: null,
    meta: null,
  });
  return { ok: true, request, granted, role };
}
