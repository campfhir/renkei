export interface CliSignInRecord {
  id: string;
  /** invariant: SHA-256, hex, of the token the asking machine was given; it claims with it. */
  machineTokenHash: string;
  /** invariant: X25519, raw, base64. */
  publicKey: string;
  label: string;
  /**
   * invariant: the loopback port the machine listens on for the browser to
   * come back to; null for a machine the browser cannot reach, whose grant is
   * a code the person types.
   */
  callbackPort: number | null;
  /** invariant: null until somebody has accepted. */
  subject: string | null;
  /** invariant: null until accepted, and again once handed over. */
  sessionId: string | null;
  /** invariant: sealed to `publicKey`; null like `sessionId`. */
  sealedKey: string | null;
  /**
   * invariant: SHA-256, hex, of the one-time grant, which the browser carries
   * to the machine or the person types; null like `sessionId`.
   */
  grantHash: string | null;
  /** invariant: counts the wrong grants shown so far. */
  claimAttempts: number;
  deniedAt: Date | null;
  consumedAt: Date | null;
  createdAt: Date;
  expiresAt: Date;
}

/**
 * security: a row is made by a machine nobody has signed in on, so nothing
 * here is keyed by a person. The routes decide who may do what (the token and
 * grant to claim, a session to accept). Ids arrive from URLs; the routes
 * check their shape before asking.
 */
export interface CliSignInStore {
  create(input: {
    machineTokenHash: string;
    publicKey: string;
    label: string;
    callbackPort: number | null;
    expiresAt: Date;
  }): Promise<CliSignInRecord>;
  get(id: string): Promise<CliSignInRecord | null>;
  /** invariant: open means not accepted, denied or expired at `now`. */
  countOpen(now: Date): Promise<number>;
  /** invariant: goes by when a sign-in expired; returns how many went. */
  purgeBefore(before: Date): Promise<number>;
  /** invariant: only a sign-in still waiting at `now`. Returns how many rows changed. */
  accept(
    id: string,
    input: { subject: string; sessionId: string; sealedKey: string; grantHash: string },
    now: Date
  ): Promise<number>;
  /** invariant: only a sign-in nobody has answered; returns how many rows changed. */
  deny(id: string, at: Date): Promise<number>;
  /**
   * invariant: when `deniedAt` is given the sign-in is closed, and the
   * session and key are taken off it.
   */
  recordMiss(id: string, attempts: number, deniedAt: Date | null): Promise<void>;
  /** invariant: clears the session, the key and the grant, and marks the hand-over at `at`. */
  consume(id: string, at: Date): Promise<void>;
}
