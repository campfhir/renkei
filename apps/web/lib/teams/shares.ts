/**
 * Sharing a thing with a team of people instead of with each person: a
 * bot, a chat, a space, a prompt library or a file. Access stays a grant
 * per person, so everything that reads grants works as before; the team's
 * share (`team_shares`) is why those grants are there. Each member gets
 * one when the thing is shared, a person gets theirs on joining and loses
 * it on leaving (`joinedTeam`, `leftTeam`, called by service.ts), and a
 * grant someone was given by name is never a team's to take.
 *
 * A chat's or space's content is under a key wrapped person by person. A
 * team grant makes no wrapping of its own: the wrapping is made the first
 * time the member opens the thing while its owner's key is delegated
 * (lib/chat/chat-keys.ts heals a grant with no wrapping), so until the
 * owner is next active a new member sees it listed and cannot open it yet.
 *
 * Only the owner shares their thing, and with a team they are on (an
 * administrator: any team).
 */

import { getDataStore, type TeamShareKind } from '@renkei/db';
import { getAgent } from '@/lib/agents/store';
import { isUuid } from '@/lib/uuid';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { isAdmin, type Actor, type Done, type Refused } from './service';

const KINDS: readonly TeamShareKind[] = ['agent', 'chat', 'space', 'prompt_library', 'artifact'];

export function isShareKind(value: unknown): value is TeamShareKind {
  return typeof value === 'string' && KINDS.some((kind) => kind === value);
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
  const gone = await getDataStore().teams.unshare(teamId, kind, resourceId);
  if (!gone) return NOT_FOUND;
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
  await getDataStore()
    .teams.grantSharesTo(teamId, subject)
    .catch(() => 0);
}

/**
 * Someone left, or was taken off: what the team gave them goes. What
 * another team of theirs is also shared stays theirs, through that team.
 * Never throws.
 */
export async function leftTeam(teamId: string, subject: string): Promise<void> {
  try {
    const store = getDataStore().teams;
    await store.revokeSharesFrom(teamId, subject);
    for (const team of await store.listForSubject(subject)) {
      if (team.status === 'active') await store.grantSharesTo(team.id, subject);
    }
  } catch {
    // The membership is already gone; a grant left behind is taken by the next unshare.
  }
}
