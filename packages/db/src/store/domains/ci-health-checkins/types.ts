/**
 * invariant: the store keeps a token only as its hash. The caller hashes
 * tokens, validates a check-in and says when things happened; lateness is the
 * caller's to read from the last check-in and the clock.
 */

export interface CiHealthRecord {
  spaceId: string;
  environment: string;
  /** invariant: the last characters of the token, to tell one from another. */
  tokenHint: string;
  issuedBy: string;
  issuedAt: Date;
  /** invariant: null until the first check-in. */
  status: string | null;
  message: string | null;
  version: string | null;
  /** invariant: when the application says it sent it; `receivedAt` is when it arrived. */
  sentAt: Date | null;

  receivedAt: Date | null;
  /** invariant: as the application asked; null for the default. */
  intervalSeconds: number | null;
  checkins: number;
  /** invariant: the state people and agents were last told of; null before any was. */
  announcedState: string | null;
}

export interface CiHealthCheckin {
  status: string;
  message: string | null;
  version: string | null;
  sentAt: Date;
  receivedAt: Date;
  intervalSeconds: number | null;
}

export interface CiHealthStore {
  /** invariant: only the environments that have a token, by environment. */
  listForSpace(spaceId: string): Promise<CiHealthRecord[]>;
  /**
   * invariant: replaces any token the environment had: the old one stops
   * working, and the last check-in is kept.
   */
  issueToken(
    spaceId: string,
    environment: string,
    token: { hash: string; hint: string; issuedBy: string; at: Date }
  ): Promise<void>;
  /** invariant: the last check-in goes with the token. False when it had none. */
  revoke(spaceId: string, environment: string): Promise<boolean>;
  /** invariant: null when no environment has a token of that hash. */
  checkIn(tokenHash: string, checkin: CiHealthCheckin): Promise<CiHealthRecord | null>;
  /**
   * invariant: only environments that have checked in at least once, by space
   * then environment. A sweep reads this.
   */
  listCheckedIn(): Promise<CiHealthRecord[]>;
  /**
   * invariant: moves the announced state only when it still is `from`. True
   * for the one caller that moved it: that caller announces the change.
   */
  announce(spaceId: string, environment: string, from: string | null, to: string): Promise<boolean>;
}
