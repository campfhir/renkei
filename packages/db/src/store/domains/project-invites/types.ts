/**
 * An invite onto a project (project_invites): a link that puts whoever
 * opens it and signs in on the project, once, in the role it names.
 * Open while it is neither accepted nor revoked; an open invite past
 * `expiresAt` is still listed, so it can be renewed, and is not accepted.
 */
export interface ProjectInviteRecord {
  id: string;
  projectId: string;
  /** Who it was meant for: shown and delivered to, never matched against who accepts. */
  email: string;
  role: string;
  /** The organization's roles whoever takes it up is given; none leaves them their sign-in's default. */
  roleIds: string[];
  invitedBy: string;
  createdAt: Date;
  expiresAt: Date;
  acceptedBy: string | null;
  acceptedAt: Date | null;
  revokedBy: string | null;
  revokedAt: Date | null;
}

export interface OpenInviteRecord extends ProjectInviteRecord {
  projectName: string;
}

export interface NewProjectInvite {
  id: string;
  projectId: string;
  email: string;
  role: string;
  roleIds: string[];
  /** A hash of the link's token: the token itself is never stored. */
  tokenHash: string;
  invitedBy: string;
  expiresAt: Date;
}

export interface ProjectInviteStore {
  create(invite: NewProjectInvite): Promise<ProjectInviteRecord>;
  get(id: string): Promise<ProjectInviteRecord | null>;
  /** The invite a link's token opens, whatever became of it, or null. */
  findByTokenHash(tokenHash: string): Promise<ProjectInviteRecord | null>;
  /** A project's open invites, newest first. */
  listOpenForProject(projectId: string): Promise<ProjectInviteRecord[]>;
  /** Every project's open invites, newest first, each with its project's name. */
  listOpen(): Promise<OpenInviteRecord[]>;
  /**
   * Take the invite for this person: false when it was already accepted
   * or revoked, or `at` is past its expiry. Of two at once, one wins.
   */
  accept(id: string, subject: string, at: Date): Promise<boolean>;
  /** End an open invite; false when it was not open. */
  revoke(id: string, by: string, at: Date): Promise<boolean>;
  /** Give an open invite a new link and a new expiry, ending the old link; false when it was not open. */
  renew(id: string, tokenHash: string, expiresAt: Date): Promise<boolean>;
}
