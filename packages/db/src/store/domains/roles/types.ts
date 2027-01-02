/** A role: a name and the permissions whoever holds it has. */
export interface RoleRecord {
  id: string;
  name: string;
  /** Permission ids from the web app's catalogue; `*` is every one. */
  permissions: string[];
  /** `administrator` on the one role the app knows by name, which holds everything; else null. */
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

/** One role a person holds. */
export interface PersonRoleRecord {
  subject: string;
  roleId: string;
}

/** One permission a person holds of their own, beside their roles'. */
export interface PersonPermissionRecord {
  subject: string;
  permission: string;
}

export interface RoleStore {
  /** Every role: Administrator first, then by name. */
  list(): Promise<RoleRecord[]>;
  get(id: string): Promise<RoleRecord | null>;
  /** The role that holds everything. */
  administrator(): Promise<RoleRecord | null>;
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
   * opened to it. Administrator stays: false.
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

  /** Everyone's roles, by subject, then role. */
  listPeople(): Promise<PersonRoleRecord[]>;
  /** One person's roles, by role. */
  ofPerson(subject: string): Promise<PersonRoleRecord[]>;
  /** Who holds a role, by subject. */
  holders(roleId: string): Promise<string[]>;
  /**
   * What a person may do: the permissions their roles add up to and the
   * ones they hold of their own, each once, ascending.
   */
  permissionsOf(subject: string): Promise<string[]>;
  /** Replace the roles a person holds. */
  give(given: { subject: string; roleIds: string[]; by: string | null; at: Date }): Promise<void>;
  /** Give a person these roles beside the ones they hold; one held already stays as it was. */
  add(given: { subject: string; roleIds: string[]; by: string | null; at: Date }): Promise<void>;

  /** Everyone's own permissions, by subject, then permission. */
  listPersonPermissions(): Promise<PersonPermissionRecord[]>;
  /** The permissions a person holds of their own, ascending. */
  personPermissions(subject: string): Promise<string[]>;
  /** Replace the permissions a person holds of their own; one kept keeps who gave it and when. */
  setPersonPermissions(given: {
    subject: string;
    permissions: string[];
    by: string | null;
    at: Date;
  }): Promise<void>;
}
