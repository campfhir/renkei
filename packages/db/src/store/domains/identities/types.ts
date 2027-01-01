/** Who a subject is, as recorded at their latest sign-in. */
export interface IdentityRecord {
  subject: string;
  email: string;
  displayName: string | null;
  idpGroups: string[];
}

export interface IdentityStore {
  get(subject: string): Promise<IdentityRecord | null>;
  /** The identity recorded with this email (exact match), or null; null as well when several subjects share it. */
  findByEmail(email: string): Promise<IdentityRecord | null>;
  /**
   * Insert, or replace email, name and groups of an existing subject. A
   * newcomer's address is unverified; an address that changes (its case
   * aside) is unverified again.
   */
  upsert(identity: IdentityRecord): Promise<void>;
  /** Empty a subject's groups; a subject with no row is left alone. */
  clearGroups(subject: string): Promise<void>;
  /** Everyone, by display name then email, ascending; a missing name sorts last. */
  list(): Promise<IdentityRecord[]>;
  /** The recorded ones among these subjects, by subject. Unknown subjects are left out. */
  listBySubjects(subjects: string[]): Promise<IdentityRecord[]>;
  /** Mark a person as from outside the organization, or not; false when nobody has the subject. */
  setExternal(subject: string, external: boolean): Promise<boolean>;
  /** The subjects marked as from outside the organization, ascending. */
  externalSubjects(): Promise<string[]>;
  /** When the person proved their address is theirs; null when they have not, or there is no such person. */
  emailVerifiedAt(subject: string): Promise<Date | null>;
  /** Record an address as the person's and proven; false when nobody has the subject. */
  setEmailVerified(subject: string, email: string, at: Date): Promise<boolean>;
  /** Who has proven this address is theirs (its case aside), first by subject; null when nobody has. */
  verifiedEmailHolder(email: string): Promise<string | null>;
  /** Everyone whose address is not proven, ascending. */
  unverifiedSubjects(): Promise<string[]>;
  /** Every distinct group value anyone carried at sign-in, ascending. */
  distinctGroups(): Promise<string[]>;
}
