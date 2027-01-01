/** What one person may do, whichever way they sign in. */
export interface PersonAccessRecord {
  subject: string;
  /** The roles an administrator gave them in Renkei. */
  roles: string[];
  /** The roles the organization's identity provider gave them at their last sign-in through it. */
  idpRoles: string[];
  /** The parts of the app they may use; null is all of them. */
  areas: string[] | null;
  /** Who last gave or took a role or an area, or null when nobody has. */
  updatedBy: string | null;
  updatedAt: Date;
}

export interface PersonAccessStore {
  get(subject: string): Promise<PersonAccessRecord | null>;
  /** Everyone with a row, by subject. */
  list(): Promise<PersonAccessRecord[]>;
  /** Set the roles and areas an administrator gives a person; what the identity provider said stays. */
  give(access: {
    subject: string;
    roles: string[];
    areas: string[] | null;
    by: string;
    at: Date;
  }): Promise<void>;
  /** Record what the identity provider said at a sign-in; what an administrator gave stays. */
  recordIdpRoles(subject: string, roles: string[], at: Date): Promise<void>;
}
