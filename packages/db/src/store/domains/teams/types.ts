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
  /** Sealed; null when the team has written none. */
  context: string | null;
  contextVersion: number;
  /** Who is in, leaders first, then by name. */
  members: { subject: string; name: string; role: TeamRole }[];
}

/** What a person's chats carry of all their teams together (migration 273). */
export interface TeamSummaryRecord {
  /** Sealed; null when none of their teams has a context, or none is written yet. */
  summary: string | null;
  /** When it was last written; null before the first time. */
  builtAt: Date | null;
  /** Since when it is due a rewrite; null when it is current. */
  staleSince: Date | null;
  /** The person's own notes on it, sealed; null when they have none. */
  notes: string | null;
}

/** A thing a team is shared, as a grant names it. */
export interface TeamShareRef {
  kind: TeamShareKind;
  resourceId: string;
  ownerSubject: string;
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
   * Ask a person in, as a member unless as a leader. `already`: they are
   * in, or already asked. Someone who declined or left is asked again.
   */
  invite(
    teamId: string,
    subject: string,
    invitedBy: string,
    role?: TeamRole
  ): Promise<'invited' | 'already'>;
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
  /** The teams a person is active in, by team name: each one's context and who is in it. */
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
  /**
   * Stop sharing: the share and every grant it made go. Who lost theirs,
   * in order; null when it was not shared.
   */
  unshare(teamId: string, kind: TeamShareKind, resourceId: string): Promise<string[] | null>;
  /** Everything a team is shared, by kind and id. */
  sharesWith(teamId: string): Promise<TeamShare[]>;
  /** The teams a thing is shared with, by team name. */
  sharesOf(kind: TeamShareKind, resourceId: string): Promise<TeamShareOfResource[]>;
  /**
   * Give a person the grants of everything shared with a team, as when
   * they join: all but what they own or already have. What they were newly
   * granted, by kind and id.
   */
  grantSharesTo(teamId: string, subject: string): Promise<TeamShareRef[]>;
  /** Take from a person every grant a team gave them, as when they leave. What went, by kind and id. */
  revokeSharesFrom(teamId: string, subject: string): Promise<TeamShareRef[]>;
  /**
   * Mark the summary of every active member of a team as due a rewrite.
   * `drop` also takes the summary they have, when it may say what is no
   * longer theirs to carry (the team is going). How many.
   */
  summariesStaleForTeam(teamId: string, now: Date, drop?: boolean): Promise<number>;
  /** Mark one person's summary as due a rewrite; `drop` as above (they left a team). */
  summaryStaleFor(subject: string, now: Date, drop?: boolean): Promise<void>;
  /** Whose summaries have been due since before `before`, longest first. */
  staleSummaries(before: Date, limit: number): Promise<{ subject: string; staleSince: Date }[]>;
  /**
   * Keep a person's summary (null: their teams say nothing). It is current
   * again only if nothing marked it after `staleSince`; true when it is.
   */
  saveSummary(
    subject: string,
    sealed: string | null,
    staleSince: Date,
    now: Date
  ): Promise<boolean>;
  summaryOf(subject: string): Promise<TeamSummaryRecord | null>;
  /** Keep a person's own notes on their summary (null clears them); the summary is due a rewrite. */
  saveSummaryNotes(subject: string, sealed: string | null, now: Date): Promise<void>;
}
