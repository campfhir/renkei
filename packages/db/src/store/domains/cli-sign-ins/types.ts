/** One machine's sign-in through the CLI (migration 221; docs/cli.md, "Signing in"). */
export interface CliSignInRecord {
  id: string;
  /** SHA-256, hex, of the token the asking machine was given; it claims with it. */
  machineTokenHash: string;
  /** The machine's X25519 public key, raw, base64. */
  publicKey: string;
  label: string;
  /** The loopback port the machine listens on for the browser to come back to. */
  callbackPort: number;
  /** Who accepted; null until somebody has. */
  subject: string | null;
  /** The session made for the machine; null until accepted and once handed over. */
  sessionId: string | null;
  /** The person's user key sealed to `publicKey`; null like `sessionId`. */
  sealedKey: string | null;
  /** SHA-256, hex, of the one-time grant the browser carries to the machine; null like `sessionId`. */
  grantHash: string | null;
  deniedAt: Date | null;
  consumedAt: Date | null;
  createdAt: Date;
  expiresAt: Date;
}

/**
 * The CLI's sign-in relay. A row is made by a machine nobody has signed
 * in on, so nothing here is keyed by a person: the routes decide who may
 * do what (the token and grant to claim, a session to accept). Ids arrive from URLs;
 * the routes check their shape before asking.
 */
export interface CliSignInStore {
  create(input: {
    machineTokenHash: string;
    publicKey: string;
    label: string;
    callbackPort: number;
    expiresAt: Date;
  }): Promise<CliSignInRecord>;
  get(id: string): Promise<CliSignInRecord | null>;
  /** How many sign-ins wait for an answer at `now`: not accepted, denied or expired. */
  countOpen(now: Date): Promise<number>;
  /** Drop the sign-ins that expired before `before`; returns how many went. */
  purgeBefore(before: Date): Promise<number>;
  /**
   * Accept a sign-in still waiting at `now`: who accepted, the session
   * made for the machine, the sealed key and the grant's hash. Returns how
   * many rows changed.
   */
  accept(
    id: string,
    input: { subject: string; sessionId: string; sealedKey: string; grantHash: string },
    now: Date
  ): Promise<number>;
  /** Deny a sign-in nobody has answered; returns how many rows changed. */
  deny(id: string, at: Date): Promise<number>;
  /** The session and key were handed to the machine: clear them and the grant, and mark it at `at`. */
  consume(id: string, at: Date): Promise<void>;
}
