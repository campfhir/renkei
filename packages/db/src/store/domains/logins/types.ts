/**
 * One way a person signs in (logins): the account a provider vouched for,
 * and the person it is. An account is named by its provider, the issuer
 * of its token and the id that issuer gave it, never by its email, which
 * is kept only to show the person which account a row is.
 */
export interface LoginRecord {
  id: string;
  /** The person, as every other table knows them. */
  subject: string;
  /** Which sign-in it came through: `organization`, or a provider the organization offers beside its own. */
  provider: string;
  issuer: string;
  externalId: string;
  email: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export interface LoginAccount {
  provider: string;
  issuer: string;
  externalId: string;
}

export interface LoginInput extends LoginAccount {
  id: string;
  subject: string;
  email: string | null;
}

export interface LoginStore {
  /** The login of this account, or null when nobody has it. */
  find(account: LoginAccount): Promise<LoginRecord | null>;
  /**
   * Give an account to a person unless somebody already has it. Answers
   * the row that stands afterwards: the new one, or the one that was
   * there, whoever's it is.
   */
  createIfAbsent(login: LoginInput): Promise<LoginRecord>;
  /** A person's logins, oldest first. */
  listForSubject(subject: string): Promise<LoginRecord[]>;
  /** Note a sign-in through this login, and the email the account has now. */
  touch(id: string, at: Date, email: string | null): Promise<void>;
  /** Take a login off a person; false when they have no such login. */
  remove(subject: string, id: string): Promise<boolean>;
}
