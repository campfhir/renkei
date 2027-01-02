/** A role: a name and the permissions whoever holds it has. */
export interface RoleRecord {
  id: string;
  name: string;
  /** Permission ids from the web app's catalogue; `*` is every one. */
  permissions: string[];
  /** `administrator` or `user` for the two roles every deployment has, else null. */
  builtin: string | null;
  /** The most tokens its holders may spend in a week and in a month; null sets none. */
  tokenLimitWeekly: number | null;
  tokenLimitMonthly: number | null;
  updatedBy: string | null;
  updatedAt: Date;
}

/** A week's and a month's token limit; null is none. */
export interface RoleTokenLimits {
  weekly: number | null;
  monthly: number | null;
}

/** One role a person holds, and where it came from. */
export interface PersonRoleRecord {
  subject: string;
  roleId: string;
  /** The identity provider's claim gave it at the person's last sign-in through it. */
  fromIdp: boolean;
}

export interface RoleStore {
  /** Every role: the built-in ones first, then by name. */
  list(): Promise<RoleRecord[]>;
  get(id: string): Promise<RoleRecord | null>;
  /** One of the two roles every deployment has, by its `builtin` name. */
  builtin(name: string): Promise<RoleRecord | null>;
  /** False when another role has the name. */
  create(role: {
    id: string;
    name: string;
    permissions: string[];
    by: string;
    at: Date;
  }): Promise<boolean>;
  /** False when there is no such role, or another has the name. */
  update(role: {
    id: string;
    name: string;
    permissions: string[];
    by: string;
    at: Date;
  }): Promise<boolean>;
  /**
   * Removes a role, takes it from everyone who held it and from the bots
   * opened to it. A built-in role stays: false.
   */
  remove(id: string): Promise<boolean>;

  /** Say a role's token limits; false when there is no such role. */
  setTokenLimits(role: {
    id: string;
    limits: RoleTokenLimits;
    by: string;
    at: Date;
  }): Promise<boolean>;
  /**
   * The highest weekly and the highest monthly limit any of a person's
   * roles sets, each null when none of them sets one.
   */
  tokenLimitsOf(subject: string): Promise<RoleTokenLimits>;

  /** Everyone's roles, by subject, then role, a given one before the identity provider's. */
  listPeople(): Promise<PersonRoleRecord[]>;
  /** One person's roles, by role, a given one before the identity provider's. */
  ofPerson(subject: string): Promise<PersonRoleRecord[]>;
  /** Who holds a role, by either source, by subject, each once. */
  holders(roleId: string): Promise<string[]>;
  /** The permissions a person's roles add up to, each once, ascending. */
  permissionsOf(subject: string): Promise<string[]>;
  /** Replace the roles an administrator gave a person; the identity provider's stay. */
  give(given: { subject: string; roleIds: string[]; by: string; at: Date }): Promise<void>;
  /** Replace the roles the identity provider gives a person; an administrator's stay. */
  setFromIdp(subject: string, roleIds: string[], at: Date): Promise<void>;
}
