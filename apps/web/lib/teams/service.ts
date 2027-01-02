/**
 * Teams of people as the web app's routes, pages and chat tools act on
 * them: anyone forms one and leads it; leaders (and administrators, who
 * lead every team without being listed on it) ask people in, take them
 * off, make and unmake leaders and write the team's context; someone asked
 * says yes or no; a member may leave, and may be asked again.
 *
 * Every call takes who is acting and answers with what happened or why
 * not, in words the screen can show. What a standing allows is rules.ts;
 * the two rules the store keeps (a name is one team's, a team keeps a
 * leader) come back from it and are worded here.
 */

import { DEACTIVATED_REFUSAL, isDeactivated } from '@/lib/people/deactivation';
import { randomUUID } from 'node:crypto';
import { getDataStore, type TeamMemberRecord, type TeamRecord } from '@renkei/db';
import { loadKeyring } from '@renkei/crypto';
import { sendPush } from '@renkei/notifications';
import {
  readTeamContext,
  teamChanged,
  teamsChangedFor,
  TEAM_CONTEXT_MAX_CHARS,
  writeTeamContext,
} from '@renkei/agents/team-context';
import { ROLE_OPERATOR } from '@/lib/access';
import { getIdentityDisplay, listIdentities } from '@/lib/identity';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { joinedTeam, leftTeam, teamGoing } from './shares';
import {
  canAnswer,
  canLeave,
  canManage,
  canRead,
  cleanTeamName,
  isTeamId,
  TEAM_NAME_MAX_CHARS,
  type Standing,
} from './rules';

/** Who is acting: a session's subject and roles are enough. */
export interface Actor {
  subject: string;
  roles: readonly string[];
}

export type Refused = { ok: false; status: 400 | 403 | 404 | 409; error: string };
export type Done<T = object> = { ok: true } & T;

const refused = (status: Refused['status'], error: string): Refused => ({
  ok: false,
  status,
  error,
});
const NOT_FOUND = refused(404, 'No such team.');
const NOT_YOURS = refused(403, 'Only a leader of this team can do that.');
const LAST_LEADER = refused(
  409,
  'A team keeps a leader: make someone else a leader first, or delete the team.'
);

export const isAdmin = (actor: Actor): boolean => actor.roles.includes(ROLE_OPERATOR);

interface Seen {
  team: TeamRecord;
  mine: TeamMemberRecord | null;
  standing: Standing;
}

/** The team and where the actor stands with it; null for no such team. */
async function see(actor: Actor, teamId: string): Promise<Seen | null> {
  if (!isTeamId(teamId)) return null;
  const store = getDataStore().teams;
  const [team, mine] = await Promise.all([
    store.get(teamId),
    store.membership(teamId, actor.subject),
  ]);
  if (!team) return null;
  const here = mine?.status === 'invited' || mine?.status === 'active' ? mine : null;
  return {
    team,
    mine: here,
    standing: {
      status: here?.status === 'invited' || here?.status === 'active' ? here.status : null,
      role: here?.role ?? null,
      admin: isAdmin(actor),
    },
  };
}

const about = async (actor: Actor, team: { id: string; name: string }) => ({
  component: 'teams',
  ...(await whoIs(actor.subject)),
  team: team.name,
  teamId: team.id,
});

/* ───────────────────────────── What a screen reads ───────────────────────────── */

export interface TeamListing {
  id: string;
  name: string;
  members: number;
  /** Null: an administrator looking at a team they are not on. */
  role: 'leader' | 'member' | null;
}

export interface Invitation {
  id: string;
  name: string;
  members: number;
  /** Who asked, by name. */
  invitedBy: string;
}

const nameOf = async (subject: string): Promise<string> => {
  const who = await getIdentityDisplay(subject);
  return who?.displayName || who?.email || 'Someone';
};

/** The actor's teams and the ones they are asked into; for an administrator, every other team too. */
export async function listTeams(
  actor: Actor
): Promise<{ teams: TeamListing[]; invitations: Invitation[]; others: TeamListing[] }> {
  const store = getDataStore().teams;
  const mine = await store.listForSubject(actor.subject);
  const teams = mine
    .filter((team) => team.status === 'active')
    .map((team) => ({ id: team.id, name: team.name, members: team.members, role: team.role }));
  const invitations = await Promise.all(
    mine
      .filter((team) => team.status === 'invited')
      .map(async (team) => ({
        id: team.id,
        name: team.name,
        members: team.members,
        invitedBy: await nameOf(team.invitedBy),
      }))
  );
  const on = new Set(teams.map((team) => team.id));
  const others = isAdmin(actor)
    ? (await store.listAll())
        .filter((team) => !on.has(team.id))
        .map((team) => ({ ...team, role: null }))
    : [];
  return { teams, invitations, others };
}

export interface TeamMemberView {
  subject: string;
  name: string;
  email: string | null;
  role: 'leader' | 'member';
  status: 'invited' | 'active';
}

export interface TeamDetail {
  id: string;
  name: string;
  /** The actor's own place: null for an administrator who is not on it. */
  role: 'leader' | 'member' | null;
  canManage: boolean;
  canLeave: boolean;
  members: TeamMemberView[];
  context: { markdown: string; unavailable: boolean; maxChars: number };
}

/** A team as a member, a leader or an administrator sees it. */
export async function teamDetail(actor: Actor, teamId: string): Promise<TeamDetail | Refused> {
  const seen = await see(actor, teamId);
  if (!seen) return NOT_FOUND;
  // Someone only asked in is sent to answer; anyone else is told nothing of it.
  if (!canRead(seen.standing)) return NOT_FOUND;
  const [rows, people, context] = await Promise.all([
    getDataStore().teams.members(teamId),
    listIdentities(),
    readTeamContext(teamId),
  ]);
  const known = new Map(people.map((person) => [person.subject, person]));
  return {
    id: seen.team.id,
    name: seen.team.name,
    role: seen.standing.status === 'active' ? seen.standing.role : null,
    canManage: canManage(seen.standing),
    canLeave: canLeave(seen.standing),
    members: rows.map((row) => ({
      subject: row.subject,
      name: known.get(row.subject)?.displayName || known.get(row.subject)?.email || row.subject,
      email: known.get(row.subject)?.email ?? null,
      role: row.role,
      status: row.status === 'invited' ? 'invited' : 'active',
    })),
    context: {
      markdown: context.markdown,
      unavailable: context.unavailable,
      maxChars: TEAM_CONTEXT_MAX_CHARS,
    },
  };
}

/* ───────────────────────────── What a person does ───────────────────────────── */

const BAD_NAME = refused(400, `A team needs a name of at most ${TEAM_NAME_MAX_CHARS} characters.`);
const NAME_TAKEN = refused(409, 'There is already a team of that name.');

/** Anyone forms a team, and leads it. */
export async function createTeam(
  actor: Actor,
  rawName: unknown
): Promise<Done<{ id: string; name: string }> | Refused> {
  const name = cleanTeamName(rawName);
  if (!name) return BAD_NAME;
  const team = await getDataStore().teams.create({
    id: randomUUID(),
    name,
    createdBy: actor.subject,
  });
  if (!team) return NAME_TAKEN;
  logger.info('{actor} formed the team "{team}"', await about(actor, team));
  return { ok: true, id: team.id, name: team.name };
}

export async function renameTeam(
  actor: Actor,
  teamId: string,
  rawName: unknown
): Promise<Done<{ name: string }> | Refused> {
  const seen = await see(actor, teamId);
  if (!seen) return NOT_FOUND;
  if (!canManage(seen.standing)) return canRead(seen.standing) ? NOT_YOURS : NOT_FOUND;
  const name = cleanTeamName(rawName);
  if (!name) return BAD_NAME;
  const outcome = await getDataStore().teams.rename(teamId, name);
  if (outcome === 'taken') return NAME_TAKEN;
  if (outcome === 'missing') return NOT_FOUND;
  // Its members' summaries name it.
  await teamChanged(teamId);
  logger.info('{actor} renamed the team "{team}" to "{name}"', {
    ...(await about(actor, seen.team)),
    name,
  });
  return { ok: true, name };
}

export async function deleteTeam(actor: Actor, teamId: string): Promise<Done | Refused> {
  const seen = await see(actor, teamId);
  if (!seen) return NOT_FOUND;
  if (!canManage(seen.standing)) return canRead(seen.standing) ? NOT_YOURS : NOT_FOUND;
  // What it was shared goes back, and its members stop carrying its context.
  await teamGoing(teamId);
  await teamChanged(teamId, true);
  await getDataStore().teams.delete(teamId);
  logger.info('{actor} deleted the team "{team}"', await about(actor, seen.team));
  return { ok: true };
}

/** Tell someone they are asked in: a notification that opens Teams, and a push. Never throws. */
function notifyInvited(actor: Actor, team: { id: string; name: string }, subject: string): void {
  void (async () => {
    const headline = `${await nameOf(actor.subject)} asked you to join the team “${team.name}”`;
    const id = randomUUID();
    await getDataStore().notifications.insert({
      id,
      subject,
      kind: 'team_invite',
      category: null,
      connector: null,
      tool: null,
      entity: 'team',
      headline,
      refUrl: '/preferences/teams',
      refId: team.id,
      agentId: null,
      agentName: null,
      runId: null,
      meta: null,
    });
    const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
    if (!keyring.ok) return;
    void sendPush(
      subject,
      keyring.val,
      {
        title: headline,
        body: team.name,
        tag: id,
        refUrl: '/preferences/teams',
        notificationId: id,
      },
      { log: () => undefined }
    );
  })().catch(async (error: unknown) => {
    const invited = await whoIs(subject);
    logger.warn(
      '{actor} asked {invited} to join the team "{team}", but they were not notified: {error}',
      {
        ...(await about(actor, team)),
        invited: invited.actor,
        invitedSubject: invited.subject,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  });
}

/** A leader asks someone in. They are a member once they say yes. */
export async function inviteToTeam(
  actor: Actor,
  teamId: string,
  subject: unknown,
  /** What they will be once they accept: a member unless `leader`. */
  as: unknown = 'member'
): Promise<Done | Refused> {
  const seen = await see(actor, teamId);
  if (!seen) return NOT_FOUND;
  if (!canManage(seen.standing)) return canRead(seen.standing) ? NOT_YOURS : NOT_FOUND;
  if (typeof subject !== 'string' || !subject) return refused(400, 'Choose someone to ask.');
  const role = as === 'leader' ? 'leader' : 'member';
  if (!(await getIdentityDisplay(subject))) {
    return refused(400, 'Only someone who has signed in can be asked.');
  }
  if (await isDeactivated(subject)) return refused(400, DEACTIVATED_REFUSAL);
  const outcome = await getDataStore().teams.invite(teamId, subject, actor.subject, role);
  if (outcome === 'already') return refused(409, 'They are already on the team, or already asked.');
  notifyInvited(actor, seen.team, subject);
  const invited = await whoIs(subject);
  logger.info('{actor} asked {invited} to join the team "{team}" as a {role}', {
    ...(await about(actor, seen.team)),
    role,
    invited: invited.actor,
    invitedSubject: invited.subject,
  });
  return { ok: true };
}

/** Someone asked says yes or no. */
export async function answerInvitation(
  actor: Actor,
  teamId: string,
  accept: boolean
): Promise<Done | Refused> {
  const seen = await see(actor, teamId);
  if (!seen || !canAnswer(seen.standing)) return refused(404, 'You have not been asked to join.');
  const answered = await getDataStore().teams.respond(teamId, actor.subject, accept);
  if (!answered) return refused(404, 'You have not been asked to join.');
  // What the team is shared becomes theirs with the team.
  if (accept) {
    await joinedTeam(teamId, actor.subject);
    // Everyone on the team now works with them.
    await teamChanged(teamId);
  }
  await getDataStore()
    .notifications.markReadByRef(actor.subject, 'team_invite', teamId)
    .catch(() => 0);
  logger.info(
    accept ? '{actor} joined the team "{team}"' : '{actor} declined to join the team "{team}"',
    await about(actor, seen.team)
  );
  return { ok: true };
}

/**
 * Take someone off the team, or take back an invitation: a leader's call,
 * or anyone's for themselves (leaving).
 */
export async function removeFromTeam(
  actor: Actor,
  teamId: string,
  subject: string
): Promise<Done | Refused> {
  const seen = await see(actor, teamId);
  if (!seen) return NOT_FOUND;
  const self = subject === actor.subject;
  if (self ? seen.standing.status === null : !canManage(seen.standing)) {
    return canRead(seen.standing) ? NOT_YOURS : NOT_FOUND;
  }
  const outcome = await getDataStore().teams.removeMember(teamId, subject);
  if (outcome === 'last_leader') return LAST_LEADER;
  if (outcome === 'missing') return refused(404, 'They are not on the team.');
  // What the team gave them goes with the team.
  await leftTeam(teamId, subject);
  await teamsChangedFor(subject, true);
  await teamChanged(teamId);
  const removed = await whoIs(subject);
  logger.info(
    self ? '{actor} left the team "{team}"' : '{actor} took {removed} off the team "{team}"',
    { ...(await about(actor, seen.team)), removed: removed.actor, removedSubject: removed.subject }
  );
  return { ok: true };
}

/** Make a member a leader, or a leader a member. */
export async function setTeamRole(
  actor: Actor,
  teamId: string,
  subject: string,
  role: unknown
): Promise<Done | Refused> {
  const seen = await see(actor, teamId);
  if (!seen) return NOT_FOUND;
  if (!canManage(seen.standing)) return canRead(seen.standing) ? NOT_YOURS : NOT_FOUND;
  if (role !== 'leader' && role !== 'member') return refused(400, 'A role is leader or member.');
  const outcome = await getDataStore().teams.setRole(teamId, subject, role);
  if (outcome === 'last_leader') return LAST_LEADER;
  if (outcome === 'missing') return refused(404, 'Only someone who has joined can be a leader.');
  // Its members' summaries say who leads it.
  await teamChanged(teamId);
  const changed = await whoIs(subject);
  logger.info('{actor} made {changed} a {role} of the team "{team}"', {
    ...(await about(actor, seen.team)),
    changed: changed.actor,
    changedSubject: changed.subject,
    role,
  });
  return { ok: true };
}

/** A member reads the team's context as its leaders wrote it. */
export async function readContextOfTeam(
  actor: Actor,
  teamId: string
): Promise<Done<{ name: string; markdown: string; canEdit: boolean }> | Refused> {
  const seen = await see(actor, teamId);
  if (!seen || !canRead(seen.standing)) return NOT_FOUND;
  const context = await readTeamContext(teamId);
  if (context.unavailable) return refused(409, 'The team’s context could not be opened.');
  return {
    ok: true,
    name: seen.team.name,
    markdown: context.markdown,
    canEdit: canManage(seen.standing),
  };
}

/** A leader replaces the team's context ('' clears it). */
export async function writeContextOfTeam(
  actor: Actor,
  teamId: string,
  markdown: unknown
): Promise<Done<{ markdown: string }> | Refused> {
  const seen = await see(actor, teamId);
  if (!seen) return NOT_FOUND;
  if (!canManage(seen.standing)) return canRead(seen.standing) ? NOT_YOURS : NOT_FOUND;
  if (typeof markdown !== 'string') return refused(400, 'Expected the markdown to save.');
  if (markdown.length > TEAM_CONTEXT_MAX_CHARS) {
    return refused(400, `Keep it under ${TEAM_CONTEXT_MAX_CHARS} characters.`);
  }
  const saved = await writeTeamContext(teamId, markdown, actor.subject);
  // Each member's summary of their teams is rewritten on the hour.
  if (saved) await teamChanged(teamId);
  if (!saved) {
    logger.warn(
      '{actor} changed the context of the team "{team}", but it could not be encrypted; nothing was saved',
      await about(actor, seen.team)
    );
    return refused(409, 'It could not be encrypted.');
  }
  logger.info('{actor} changed the context of the team "{team}"', await about(actor, seen.team));
  return { ok: true, markdown: saved.markdown };
}
