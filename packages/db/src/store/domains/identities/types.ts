/** invariant: as recorded at the subject's latest sign-in. */
export interface IdentityRecord {
  subject: string;
  email: string;
  displayName: string | null;
  idpGroups: string[];
}

export interface IdentityStore {
  get(subject: string): Promise<IdentityRecord | null>;
  /** invariant: exact match on the email; null also when several subjects share it. */
  findByEmail(email: string): Promise<IdentityRecord | null>;
  /** invariant: an existing subject's email, name and groups are replaced. */
  upsert(identity: IdentityRecord): Promise<void>;
  /** invariant: a subject with no row is left alone. */
  clearGroups(subject: string): Promise<void>;
  /** invariant: by display name then email, ascending; a missing name sorts last. */
  list(): Promise<IdentityRecord[]>;
  /** invariant: by subject; unknown subjects are left out. */
  listBySubjects(subjects: string[]): Promise<IdentityRecord[]>;
  /** invariant: every distinct group value anyone carried at sign-in, ascending. */
  distinctGroups(): Promise<string[]>;
}
