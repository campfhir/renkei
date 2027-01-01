/**
 * A password login and the second step it always asks for
 * (password_credentials, totp_secrets, passkeys, recovery_codes,
 * sign_in_attempts). What is a right password, a right code and a lock
 * is the caller's to say; this keeps what they are checked against.
 */

/** What a password login is checked against, with the person whose login it is. */
export interface PasswordCredentialRecord {
  loginId: string;
  subject: string;
  /** What the password is typed with, lower case. It need not be an address. */
  username: string;
  passwordHash: string;
  changedAt: Date;
  /** Wrong tries since the last right one. */
  failedCount: number;
  lockedUntil: Date | null;
}

/** A person's authenticator app: unconfirmed until a first code proved the app has the secret. */
export interface TotpSecretRecord {
  subject: string;
  /** Sealed by the caller; never the secret itself. */
  secret: string;
  confirmedAt: Date | null;
  /** The last time step a code was accepted for: none at or before it is accepted again. */
  lastStep: number;
}

export interface PasskeyRecord {
  id: string;
  subject: string;
  credentialId: string;
  /** The credential's public key, base64url. */
  publicKey: string;
  counter: number;
  transports: string[];
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export interface NewPasskey {
  id: string;
  subject: string;
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string[];
  name: string;
}

export type SignInStage = 'second-step' | 'enroll';

/** A password that was right, waiting for its second step. */
export interface SignInAttemptRecord {
  id: string;
  subject: string;
  loginId: string;
  /** `enroll` for a person with no second step yet: they set one up before they are in. */
  stage: SignInStage;
  /** The passkey challenge last handed out, if any. */
  challenge: string | null;
  /** Where the person was going. */
  returnPath: string | null;
  /** Wrong second steps so far. */
  failedCount: number;
  expiresAt: Date;
}

export interface NewSignInAttempt {
  id: string;
  /** A hash of the token the browser holds. */
  tokenHash: string;
  subject: string;
  loginId: string;
  stage: SignInStage;
  returnPath: string | null;
  expiresAt: Date;
}

/** A link's claim on one password login: good until it runs out or is used. */
export interface PasswordResetRecord {
  id: string;
  loginId: string;
  subject: string;
  /** What the password is typed with. */
  username: string;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface NewPasswordReset {
  id: string;
  /** A hash of the token the link carries. */
  tokenHash: string;
  loginId: string;
  /** Who made the link. */
  createdBy: string;
  expiresAt: Date;
}

/** An address waiting for the code mailed to it. */
export interface EmailCheckRecord {
  subject: string;
  email: string;
  codeHash: string;
  failedCount: number;
  createdAt: Date;
  expiresAt: Date;
}

export interface PasswordLoginStore {
  /** The credential typed with this username, whatever its case, or null. */
  credentialByUsername(username: string): Promise<PasswordCredentialRecord | null>;
  /** A person's password credential, or null when they have no password. */
  credentialOf(subject: string): Promise<PasswordCredentialRecord | null>;
  /** Everyone who has a password, in order. */
  subjectsWithPassword(): Promise<string[]>;
  /** Put a new hash in a credential's place; false when there is no such credential. */
  setPasswordHash(loginId: string, passwordHash: string, at: Date): Promise<boolean>;
  /** Give a login its password under a username (kept in lower case); false when the username is taken. */
  createCredential(credential: {
    loginId: string;
    username: string;
    passwordHash: string;
  }): Promise<boolean>;
  /**
   * Count a wrong try, and lock the credential until `lockUntil` once it
   * has seen `lockAfter` in a row. Answers the count.
   */
  noteFailure(loginId: string, lockAfter: number, lockUntil: Date): Promise<number>;
  /** A right password and second step: the count starts again and any lock ends. */
  noteSuccess(loginId: string): Promise<void>;

  totp(subject: string): Promise<TotpSecretRecord | null>;
  /** Start setting an authenticator app up; false when the person has a confirmed one, which stays. */
  startTotp(subject: string, secret: string): Promise<boolean>;
  /** The app showed a right first code, for time step `step`; false when there was nothing to confirm. */
  confirmTotp(subject: string, step: number, at: Date): Promise<boolean>;
  /** Spend time step `step`; false when it, or a later one, was already spent. */
  spendTotpStep(subject: string, step: number): Promise<boolean>;
  /** Take a person's authenticator app away, confirmed or not; false when they had none. */
  removeTotp(subject: string): Promise<boolean>;

  /** A person's passkeys, oldest first. */
  passkeys(subject: string): Promise<PasskeyRecord[]>;
  addPasskey(passkey: NewPasskey): Promise<void>;
  /** Take one of a person's passkeys away, by its row id; false when it is not theirs. */
  removePasskey(subject: string, id: string): Promise<boolean>;
  /** Note a passkey's use: its new counter and when. */
  touchPasskey(credentialId: string, counter: number, at: Date): Promise<void>;

  /** Replace a person's recovery codes with these hashes. */
  setRecoveryCodes(subject: string, codeHashes: string[]): Promise<void>;
  /** Spend a recovery code; false when the person has no such unspent code. */
  spendRecoveryCode(subject: string, codeHash: string, at: Date): Promise<boolean>;
  /** How many of a person's recovery codes are unspent. */
  recoveryCodesLeft(subject: string): Promise<number>;

  /**
   * Take everything a person's second step is made of: their app, their
   * passkeys and their recovery codes. They set one up again at their next
   * password sign-in.
   */
  clearSecondSteps(subject: string): Promise<void>;

  /** Make a reset link's record, in place of any earlier one for the same login. */
  createReset(reset: NewPasswordReset): Promise<void>;
  /** The reset a token's hash names, used or run out or not, or null. */
  reset(tokenHash: string): Promise<PasswordResetRecord | null>;
  /** Use a reset up; false when it was used already. */
  spendReset(id: string, at: Date): Promise<boolean>;

  /** Start checking an address for a person, in place of any check they had. */
  startEmailCheck(check: {
    subject: string;
    email: string;
    codeHash: string;
    at: Date;
    expiresAt: Date;
  }): Promise<void>;
  /** The check a person has waiting, run out or not, or null. */
  emailCheck(subject: string): Promise<EmailCheckRecord | null>;
  /** Count a wrong code; answers the count, 0 when there is no check. */
  noteEmailCheckFailure(subject: string): Promise<number>;
  endEmailCheck(subject: string): Promise<void>;

  /** Start an attempt, clearing away those that ran out before `now`. */
  createAttempt(attempt: NewSignInAttempt, now: Date): Promise<void>;
  /** The attempt a token's hash names, run out or not, or null. */
  attempt(tokenHash: string): Promise<SignInAttemptRecord | null>;
  setAttemptChallenge(id: string, challenge: string | null): Promise<void>;
  /** Count a wrong second step; answers the count. */
  noteAttemptFailure(id: string): Promise<number>;
  deleteAttempt(id: string): Promise<void>;
}
