/**
 * Inviting someone from outside the organization onto a project.
 *
 * A project manager makes an invite: an address it is meant for, one of
 * the three roles an outside person may hold, and a link that works once
 * within seven days. Whoever opens the link and signs in joins the
 * project as the person they signed in as; an account nobody has yet
 * becomes a new person, marked external, with the Guest role. Nothing
 * compares the address with the account: the link is the invitation.
 *
 * Only a hash of the link's token is stored, so the link is shown when it
 * is made and never again; a new one ends the old.
 */

import { createHash, randomBytes, randomUUID } from 'crypto';
import { getDataStore, type LoginAccount, type ProjectInviteRecord } from '@renkei/db';
import { isRecord, isString } from '@renkei/guards';
import { has } from '@/lib/permissions';
import { shareProjectKey } from '@/lib/projects/project-keys';
import { canManagePeople, ROLE_LABEL, type ProjectRole } from '@/lib/projects/roles';
import { givePersonRoles } from '@/lib/roles';
import { inviteDelivery } from './delivery';

/** What someone from outside may be on a project: never its manager or product owner. */
export const INVITE_ROLES = ['contributor', 'stakeholder', 'follower'] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];
export const isInviteRole = (value: unknown): value is InviteRole =>
  INVITE_ROLES.some((role) => role === value);

export const INVITE_DAYS = 7;
const INVITE_MS = INVITE_DAYS * 24 * 60 * 60 * 1000;
/** The `builtin` name of the role a person who arrives by invite starts with. */
export const GUEST = 'guest';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
const newToken = (): string => randomBytes(32).toString('base64url');

export const invitePath = (token: string): string => `/invite/${token}`;

/** The token of an invite's own address, or null for any other path. */
export function inviteTokenOfPath(path: string | undefined): string | null {
  return /^\/invite\/([A-Za-z0-9_-]{20,})$/.exec(path ?? '')?.[1] ?? null;
}

export interface InviteView {
  id: string;
  email: string;
  role: InviteRole;
  expiresAt: string;
  expired: boolean;
}

export function inviteView(invite: ProjectInviteRecord, now: Date): InviteView {
  return {
    id: invite.id,
    email: invite.email,
    role: isInviteRole(invite.role) ? invite.role : 'follower',
    expiresAt: invite.expiresAt.toISOString(),
    expired: invite.expiresAt <= now,
  };
}

type Refusal = { ok: false; status: number; error: string };
const refuse = (status: number, error: string): Refusal => ({ ok: false, status, error });

/** Who is asking: a person, and their role on the project. */
export interface Inviter {
  subject: string;
  role: ProjectRole;
  project: { id: string; name: string };
}

export type LinkMade = { ok: true; invite: InviteView; link: string; delivered: boolean } | Refusal;

const ONLY_MANAGERS = refuse(403, 'Only the project manager invites people.');

async function handOver(
  by: Inviter,
  invite: ProjectInviteRecord,
  token: string,
  origin: string,
  now: Date
): Promise<LinkMade> {
  const link = `${origin}${invitePath(token)}`;
  const inviter = await getDataStore().identities.get(by.subject);
  const delivery = await inviteDelivery();
  const result = await delivery
    .deliver({
      email: invite.email,
      link,
      projectName: by.project.name,
      roleLabel: ROLE_LABEL[inviteView(invite, now).role],
      invitedBy: inviter?.displayName ?? inviter?.email ?? 'Someone',
      expiresAt: invite.expiresAt,
    })
    .catch(() => ({ delivered: false }));
  return { ok: true, invite: inviteView(invite, now), link, delivered: result.delivered };
}

/** Make an invite (`{ email, role }`), and hand its link to whatever delivers it. */
export async function createInvite(
  by: Inviter,
  body: unknown,
  origin: string,
  now: Date
): Promise<LinkMade> {
  if (!canManagePeople(by.role)) return ONLY_MANAGERS;
  const email = isRecord(body) && isString(body.email) ? body.email.trim() : '';
  if (!EMAIL.test(email) || email.length > 254) return refuse(400, 'Enter an email address.');
  if (!isRecord(body) || !isInviteRole(body.role)) {
    return refuse(400, 'Someone invited is a contributor, a stakeholder or a follower.');
  }
  const token = newToken();
  const invite = await getDataStore().projectInvites.create({
    id: randomUUID(),
    projectId: by.project.id,
    email,
    role: body.role,
    tokenHash: hashToken(token),
    invitedBy: by.subject,
    expiresAt: new Date(now.getTime() + INVITE_MS),
  });
  return handOver(by, invite, token, origin, now);
}

/** A new link for an open invite, good for another seven days; the old link stops working. */
export async function renewInvite(
  by: Inviter,
  inviteId: string,
  origin: string,
  now: Date
): Promise<LinkMade> {
  if (!canManagePeople(by.role)) return ONLY_MANAGERS;
  const invites = getDataStore().projectInvites;
  const invite = await invites.get(inviteId);
  const token = newToken();
  const expiresAt = new Date(now.getTime() + INVITE_MS);
  if (
    !invite ||
    invite.projectId !== by.project.id ||
    !(await invites.renew(inviteId, hashToken(token), expiresAt))
  ) {
    return refuse(404, 'That invite is no longer open.');
  }
  return handOver(by, { ...invite, expiresAt }, token, origin, now);
}

/**
 * End an open invite. A project manager ends their project's
 * (`projectId`); an administrator ends any (`projectId` null). Answers
 * the invite that was ended, or null when there was none open.
 */
export async function revokeInvite(
  inviteId: string,
  projectId: string | null,
  by: string,
  now: Date
): Promise<ProjectInviteRecord | null> {
  const invites = getDataStore().projectInvites;
  const invite = await invites.get(inviteId);
  if (!invite || (projectId !== null && invite.projectId !== projectId)) return null;
  return (await invites.revoke(inviteId, by, now)) ? invite : null;
}

export interface OpenInvite {
  invite: ProjectInviteRecord;
  projectName: string;
  /** Who asked, as a person reads them. */
  invitedBy: string;
}

/** The invite a link opens while it can still be accepted, or null: used, revoked, expired and unknown all read the same. */
export async function openInvite(token: string, now: Date): Promise<OpenInvite | null> {
  const store = getDataStore();
  const invite = await store.projectInvites.findByTokenHash(hashToken(token));
  if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt <= now) return null;
  const [project, inviter] = await Promise.all([
    store.projects.get(invite.projectId),
    store.identities.get(invite.invitedBy),
  ]);
  if (!project) return null;
  return {
    invite,
    projectName: project.name,
    invitedBy: inviter?.displayName ?? inviter?.email ?? 'Someone',
  };
}

export type Joined =
  | { ok: true; projectId: string; projectName: string; role: string; already: boolean }
  | { ok: false };

/**
 * Put a signed-in person on the project a link invites to, and use the
 * link up. Someone already on the project keeps the role they have, and
 * the link stays good for whoever it was meant for. A person who could
 * not open Projects at all is given the Guest role, so that they can.
 */
export async function joinThroughInvite(
  token: string,
  subject: string,
  now: Date
): Promise<Joined> {
  const store = getDataStore();
  const open = await openInvite(token, now);
  if (!open) return { ok: false };
  const { invite, projectName } = open;
  const joined = { ok: true as const, projectId: invite.projectId, projectName };

  const member = await store.projects.member(invite.projectId, subject);
  if (member) return { ...joined, role: member.role, already: true };
  // Of two people opening one link at once, one gets it.
  if (!(await store.projectInvites.accept(invite.id, subject, now))) return { ok: false };

  await store.projects.putMember(invite.projectId, {
    subject,
    role: invite.role,
    note: null,
    addedBy: invite.invitedBy,
  });
  const project = await store.projects.get(invite.projectId);
  // Not yet, for someone whose encryption key is not set up: their first read shares it.
  if (project) await shareProjectKey(project, invite.invitedBy, subject).catch(() => false);

  if (!has(await store.roles.permissionsOf(subject), 'projects.use')) {
    const guest = await store.roles.builtin(GUEST);
    const given = (await store.roles.ofPerson(subject))
      .filter((held) => !held.fromIdp)
      .map((held) => held.roleId);
    if (guest) {
      await givePersonRoles({
        subject,
        roleIds: [...given, guest.id],
        by: invite.invitedBy,
        at: now,
      });
    }
  }
  return { ...joined, role: invite.role, already: false };
}

/**
 * The new person an account becomes when it arrives through an invite
 * and nobody has it as a login: marked external, with that account as
 * their one way in. Answers their subject — or the subject of whoever
 * took the account in the meantime.
 */
export async function personForInvitedAccount(
  account: LoginAccount,
  email: string | null,
  name: string | null,
  now: Date
): Promise<string> {
  const store = getDataStore();
  const subject = randomUUID();
  const login = await store.logins.createIfAbsent({ id: randomUUID(), subject, ...account, email });
  if (login.subject !== subject) return login.subject;
  await store.identities.upsert({
    subject,
    email: email ?? '',
    displayName: name ?? email ?? 'Guest',
    idpGroups: [],
  });
  await store.identities.setExternal(subject, true);
  await store.logins.touch(login.id, now, email);
  return subject;
}
