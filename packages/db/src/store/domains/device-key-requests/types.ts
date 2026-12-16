/**
 * invariant: a request is one "send my key to this device" ask
 * (docs/delegate-key-design.md, "Another device").
 */
export interface DeviceKeyRequestRecord {
  id: string;
  subject: string;
  publicKey: string;
  code: string;
  sealedKey: string | null;
  askingSessionId: string | null;
  userAgent: string | null;
  attempts: number;
  consumedAt: Date | null;
  deniedAt: Date | null;
  createdAt: Date;
  expiresAt: Date;
}

/**
 * security: every read and write is keyed by the person's subject or by a
 * request id the route already resolved for that subject. Ids arrive from
 * URLs and a malformed one is refused (22P02).
 */
export interface DeviceKeyRequestStore {
  /**
   * invariant: open means unsealed, unconsumed, undenied and not expired at
   * `now`; oldest first (ties by id).
   */
  listPending(subject: string, now: Date): Promise<DeviceKeyRequestRecord[]>;
  /** invariant: goes by when an ask was made; returns how many went. */
  purgeBefore(subject: string, before: Date): Promise<number>;
  /** invariant: counts the asks made at or after `since`, whatever became of them. */
  countSince(subject: string, since: Date): Promise<number>;
  create(input: {
    subject: string;
    publicKey: string;
    code: string;
    askingSessionId: string;
    userAgent: string | null;
    expiresAt: Date;
  }): Promise<DeviceKeyRequestRecord>;

  get(subject: string, id: string): Promise<DeviceKeyRequestRecord | null>;
  /** invariant: denies the ask (at `deniedAt`) when given. */
  recordMiss(id: string, attempts: number, deniedAt: Date | null): Promise<void>;
  /** invariant: clears the sealed key and marks the ask consumed at `at`. */
  consume(id: string, at: Date): Promise<void>;
  /**
   * invariant: only an ask still unsealed, undenied and unexpired at `now`;
   * returns how many rows changed.
   */
  seal(id: string, sealedKey: string, approvedBySessionId: string, now: Date): Promise<number>;
  /** invariant: only an ask not denied yet; returns how many rows changed. */
  deny(subject: string, id: string, at: Date): Promise<number>;
}
