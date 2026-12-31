/**
 * Sharing a thing with a team of people instead of with each person: a
 * bot, a chat, a space, a prompt library or a file. Access stays a grant
 * per person, so everything that reads grants works as before; the team's
 * share (`team_shares`) is why those grants are there. Each member gets
 * one when the thing is shared, a person gets theirs on joining and loses
 * it on leaving (`joinedTeam`, `leftTeam`, called by service.ts), and a
 * grant someone was given by name is never a team's to take.
 *
 * A chat's, space's or file's content is under a key of its own, wrapped
 * person by person, and only its owner's key can wrap it for someone new
 * (the server holds no key that opens everyone's content). Sharing with a
 * team wraps it for every member there and then: the owner is the one
 * sharing. For someone who joins later it is wrapped when they join if
 * the owner is signed in, and otherwise the first time they open the thing
 * while the owner is (lib/chat/chat-keys.ts heals a grant with no
 * wrapping); until then they see it listed and cannot open it. A wrapping
 * goes with its grant.
 *
 * Only the owner shares their thing, and with a team they are on (an
 * administrator: any team).
 */

import { getDataStore, type TeamShareKind } from '@renkei/db';
import { getAgent } from '@/lib/agents/store';
import { revokeKey, shareKey } from '@/lib/chat/chat-keys';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { isAdmin, type Actor, type Done, type Refused } from './service';

const KINDS: readonly TeamShareKind[] = ['agent', 'chat', 'space', 'prompt_library', 'artifact'];

export function isShareKind(value: unknown): value is TeamShareKind {
  return typeof value === 'string' && KINDS.some((kind) => kind === value);
}

/** The kinds whose content is under a key wrapped person by person. */
function keyed(kind: TeamShareKind): 'chat' | 'space' | 'artifact' | null {
  return kind === 'chat' || kind === 'space' || kind === 'artifact' ? kind : null;
}

/** Wrap a thing's key for someone a team grant let in. False when its owner's key is not at hand. */
async function wrapFor(kind: TeamShareKind, id: string, ownerSubject: string, subject: string) {
  const kindWithKey = keyed(kind);
  return kindWithKey ? shareKey(kindWithKey, { id, ownerSubject }, subject) : true;
}

/** Take a wrapping back, unless they still hold a grant on the thing some other way. */
async function unwrapFor(kind: TeamShareKind, id: string, subject: string): Promise<void> {
  const kindWithKey = keyed(kind);
  if (!kindWithKey) return;
  const still = await getDataStore().resourceGrants.activeRole(kindWithKey, id, subject);
  if (still === null) await revokeKey(kindWithKey, id, subject);
}

const refused = (status: Refused['status'], error: string): Refused => ({
  ok: false,
  status,
  error,
});
const NOT_FOUND = refused(404, 'Not found.');

/** What a kind of thing is called in a log line. */
const NOUN: Record<TeamShareKind, string> = {
  agent: 'bot',
  chat: 'chat',
  space: 'space',
  prompt_library: 'prompt library',
  artifact: 'file',
};

/**
 * The terms a team is given, checked: a chat and a file are shared to
 * read, a space and a library to view or edit, a bot to ask or manage
 * with what the asking may lead to. Left out, they are the careful ones.
 */
export function shareTerms(
  kind: TeamShareKind,
  sent: { access?: unknown; changes?: unknown }
): { access: string; changes: string | null } | null {
  if (kind === 'agent') {
    const access = sent.access ?? 'ask';
    const changes = sent.changes ?? 'ask';
    if (access !== 'ask' && access !== 'manage') return null;
    if (changes !== 'deny' && changes !== 'ask' && changes !== 'allow') return null;
    return { access, changes };
  }
  const access = sent.access ?? 'viewer';
  if (access !== 'viewer' && access !== 'editor') return null;
  if ((kind === 'chat' || kind === 'artifact') && access !== 'viewer') return null;
  return { access, changes: null };
}

/** Whether the thing is the actor's own to share. */
async function owns(actor: Actor, kind: TeamShareKind, resourceId: string): Promise<boolean> {
  if (!isUuid(resourceId)) return false;
  if (kind === 'agent') return (await getAgent(actor.subject, resourceId)) !== null;
  return (await getDataStore().resourceGrants.ownerOf(kind, resourceId)) === actor.subject;
}

/** The teams the actor may share with: the ones they are on; for an administrator, every team. */
async function shareableTeams(
  actor: Actor
): Promise<{ id: string; name: string; members: number }[]> {
  const store = getDataStore().teams;
  if (isAdmin(actor)) return store.listAll();
  return (await store.listForSubject(actor.subject))
    .filter((team) => team.status === 'active')
    .map((team) => ({ id: team.id, name: team.name, members: team.members }));
}

export interface TeamShareView {
  teamId: string;
  teamName: string;
  members: number;
  access: string;
  changes: string | null;
}

/** The teams the owner's thing is shared with, and the teams it could be. */
export async function listTeamShares(
  actor: Actor,
  kind: TeamShareKind,
  resourceId: string
): Promise<
  | Done<{ shares: TeamShareView[]; teams: { id: string; name: string; members: number }[] }>
  | Refused
> {
  if (!(await owns(actor, kind, resourceId))) return NOT_FOUND;
  const [shares, teams] = await Promise.all([
    getDataStore().teams.sharesOf(kind, resourceId),
    shareableTeams(actor),
  ]);
  return { ok: true, shares, teams };
}

export async function shareWithTeam(
  actor: Actor,
  teamId: string,
  kind: TeamShareKind,
  resourceId: string,
  sent: { access?: unknown; changes?: unknown }
): Promise<Done<{ granted: number }> | Refused> {
  if (!(await owns(actor, kind, resourceId))) return NOT_FOUND;
  const team = (await shareableTeams(actor)).find((row) => row.id === teamId);
  if (!team) return refused(403, 'You can share with a team you are on.');
  const terms = shareTerms(kind, sent);
  if (!terms) return refused(400, 'It cannot be shared on those terms.');
  const granted = await getDataStore().teams.shareWith({
    teamId,
    kind,
    resourceId,
    ownerSubject: actor.subject,
    ...terms,
  });
  for (const subject of granted) await wrapFor(kind, resourceId, actor.subject, subject);
  logger.info(
    '{actor} shared a {kind} with the team "{team}"; {granted} of its people were given access',
    {
      component: 'teams/shares',
      ...(await whoIs(actor.subject)),
      kind: NOUN[kind],
      resourceId,
      team: team.name,
      teamId,
      granted: granted.length,
    }
  );
  return { ok: true, granted: granted.length };
}

export async function unshareFromTeam(
  actor: Actor,
  teamId: string,
  kind: TeamShareKind,
  resourceId: string
): Promise<Done | Refused> {
  if (!isUuid(teamId) || !(await owns(actor, kind, resourceId))) return NOT_FOUND;
  const lost = await getDataStore().teams.unshare(teamId, kind, resourceId);
  if (!lost) return NOT_FOUND;
  for (const subject of lost) await unwrapFor(kind, resourceId, subject);
  logger.info('{actor} stopped sharing a {kind} with a team', {
    component: 'teams/shares',
    ...(await whoIs(actor.subject)),
    kind: NOUN[kind],
    resourceId,
    teamId,
  });
  return { ok: true };
}

/** Someone joined: they are given what the team is shared. Never throws. */
export async function joinedTeam(teamId: string, subject: string): Promise<void> {
  try {
    for (const share of await getDataStore().teams.grantSharesTo(teamId, subject)) {
      await wrapFor(share.kind, share.resourceId, share.ownerSubject, subject);
    }
  } catch {
    // They are in; a grant with no wrapping is healed when they open the thing.
  }
}

/** A team is being deleted: everything it was shared is unshared first. Never throws. */
export async function teamGoing(teamId: string): Promise<void> {
  try {
    const store = getDataStore().teams;
    for (const share of await store.sharesWith(teamId)) {
      const lost = (await store.unshare(teamId, share.kind, share.resourceId)) ?? [];
      for (const subject of lost) await unwrapFor(share.kind, share.resourceId, subject);
    }
  } catch {
    // The team's deletion takes its grants with it all the same.
  }
}

/**
 * Someone left, or was taken off: what the team gave them goes. What
 * another team of theirs is also shared stays theirs, through that team.
 * Never throws.
 */
export async function leftTeam(teamId: string, subject: string): Promise<void> {
  try {
    const store = getDataStore().teams;
    const lost = await store.revokeSharesFrom(teamId, subject);
    for (const team of await store.listForSubject(subject)) {
      if (team.status === 'active') await store.grantSharesTo(team.id, subject);
    }
    for (const share of lost) await unwrapFor(share.kind, share.resourceId, subject);
  } catch {
    // The membership is already gone; a grant left behind is taken by the next unshare.
  }
}
