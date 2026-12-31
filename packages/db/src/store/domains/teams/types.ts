export type TeamRole = 'leader' | 'member';
/** Where a person stands with a team: asked, in, said no, or gone. */
export type TeamMemberStatus = 'invited' | 'active' | 'declined' | 'left';

export interface TeamRecord {
  id: string;
  name: string;
  createdBy: string;
  /** The team's context, sealed; null when none is written. */
  context: string | null;
  /** Counts every change to the context, from 0. */
  contextVersion: number;
  contextUpdatedBy: string | null;
  /** The shorter version, sealed, and the context version it was written from. */
  condensed: string | null;
  condensedVersion: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeamMemberRecord {
  teamId: string;
  subject: string;
  role: TeamRole;
  status: TeamMemberStatus;
  invitedBy: string;
  invitedAt: Date;
  respondedAt: Date | null;
}

/** A team as one person has it: their place in it and how many are in. */
export interface TeamOfPerson {
  id: string;
  name: string;
  role: TeamRole;
  /** `invited` or `active`: a team they declined or left is not theirs. */
  status: 'invited' | 'active';
  invitedBy: string;
  /** Active members. */
  members: number;
}

export interface TeamSummary {
  id: string;
  name: string;
  /** Active members. */
  members: number;
}

/** A team's context as a member's prompt reads it. */
export interface TeamContextRecord {
  teamId: string;
  name: string;
  context: string;
  contextVersion: number;
  condensed: string | null;
  condensedVersion: number | null;
}

/** What can be shared with a team: a bot, or one of the things `resource_access_grants` covers. */
export type TeamShareKind = 'agent' | 'chat' | 'space' | 'prompt_library' | 'artifact';

/** One thing shared with one team (migration 272). */
export interface TeamShare {
  teamId: string;
  kind: TeamShareKind;
  resourceId: string;
  ownerSubject: string;
  /** A role (`viewer`, `editor`), or for a bot what they may do with it (`ask`, `manage`). */
  access: string;
  /** A bot's only: what their asking may lead to. */
  changes: string | null;
}

/** A team a thing is shared with, as its owner's list shows it. */
export interface TeamShareOfResource {
  teamId: string;
  teamName: string;
  /** Active members. */
  members: number;
  access: string;
  changes: string | null;
}

/**
 * Teams of people (migration 271). Who may do what is the caller's: the
 * store keeps the rows and the two rules no caller may break, that a name
 * belongs to one team and that a team with members keeps a leader.
 */
export interface TeamStore {
  /**
   * A new team with its maker as its first leader. Null when a team of
   * that name, however capitalized, is already there.
   */
  create(input: { id: string; name: string; createdBy: string }): Promise<TeamRecord | null>;
  get(teamId: string): Promise<TeamRecord | null>;
  /** `taken`: another team has the name. `missing`: no such team. */
  rename(teamId: string, name: string): Promise<'renamed' | 'taken' | 'missing'>;
  /** The team and everyone's place in it, gone. True when there was one. */
  delete(teamId: string): Promise<boolean>;
  /** The teams a person is in or is asked into, by name. */
  listForSubject(subject: string): Promise<TeamOfPerson[]>;
  /** Every team, by name. */
  listAll(): Promise<TeamSummary[]>;
  /** A team's members and those asked, leaders first, then by subject. */
  members(teamId: string): Promise<TeamMemberRecord[]>;
  /** One person's row with a team, whatever its status. */
  membership(teamId: string, subject: string): Promise<TeamMemberRecord | null>;
  /**
   * Ask a person in, as a member. `already`: they are in, or already
   * asked. Someone who declined or left is asked again.
   */
  invite(teamId: string, subject: string, invitedBy: string): Promise<'invited' | 'already'>;
  /** A person's answer to being asked. False when they were not asked. */
  respond(teamId: string, subject: string, accept: boolean): Promise<boolean>;
  /**
   * Take a person off, or let them leave: active or asked, they are `left`.
   * `last_leader`: they are the only leader, and a team keeps one.
   */
  removeMember(teamId: string, subject: string): Promise<'removed' | 'last_leader' | 'missing'>;
  /** Make an active member a leader, or a leader a member. */
  setRole(
    teamId: string,
    subject: string,
    role: TeamRole
  ): Promise<'changed' | 'last_leader' | 'missing'>;
  /** Replace the context (null clears it); the new version, or null for no such team. */
  saveContext(teamId: string, sealed: string | null, by: string): Promise<number | null>;
  /** Keep the shorter version if the context is still at `version`. */
  saveCondensed(teamId: string, version: number, sealed: string): Promise<boolean>;
  /** The written contexts of the teams a person is active in, by team name. */
  contextsFor(subject: string): Promise<TeamContextRecord[]>;
  /** The active members' subjects, in order. */
  activeSubjects(teamId: string): Promise<string[]>;
  /**
   * Share a thing with a team (again: on new terms), and give each active
   * member but its owner a grant that carries the team. Someone who
   * already has a grant on it keeps theirs. Answers who was newly granted,
   * in order.
   */
  shareWith(share: TeamShare): Promise<string[]>;
  /** Stop sharing: the share and every grant it made go. True when it was shared. */
  unshare(teamId: string, kind: TeamShareKind, resourceId: string): Promise<boolean>;
  /** The teams a thing is shared with, by team name. */
  sharesOf(kind: TeamShareKind, resourceId: string): Promise<TeamShareOfResource[]>;
  /**
   * Give a person the grants of everything shared with a team, as when
   * they join: all but what they own or already have. How many were made.
   */
  grantSharesTo(teamId: string, subject: string): Promise<number>;
  /** Take from a person every grant a team gave them, as when they leave. How many went. */
  revokeSharesFrom(teamId: string, subject: string): Promise<number>;
}
