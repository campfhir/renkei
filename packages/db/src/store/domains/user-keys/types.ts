/**
 * security: nothing here opens anything; @renkei/user-keys does, with the
 * delegate's own keypair. The rows behind a person's keys
 * (docs/delegate-key-design.md) are read as stored: their key row (public key,
 * wrapped keys), the delegations their browser sealed to delegate instances,
 * and the instances alive to seal to.
 */

/** security: the wrapped keys stay wrapped. */
export interface UserKeyRowRecord {
  version: number;
  mode: string;
  publicKey: string | null;
  wrappedPrivateKey: string | null;
  wrappedAutomationKey: string | null;
  enrolledAt: Date | null;
  verifier: string | null;
}

export interface UserKeyDelegationRecord {
  scope: string;
  sessionId: string | null;
  sealedKey: string;
}

/** security: carries no sealed key. It is what the status view counts. */
export interface UserKeyDelegationSummaryRecord {
  instanceId: string;
  scope: string;
  sessionId: string | null;
  expiresAt: Date;
}

export interface UserKeyInstanceRecord {
  id: string;
  /** invariant: raw X25519 public key, base64. */
  publicKey: string;
}

export interface UserKeyStore {
  findKeyRow(subject: string): Promise<UserKeyRowRecord | null>;
  /** invariant: only delegations that expire after `now`, newest first (ties by id, descending). */
  liveDelegations(
    subject: string,
    instanceId: string,
    now: Date
  ): Promise<UserKeyDelegationRecord[]>;
  /** invariant: only delegations expiring after `now`, oldest first (ties by id). */
  delegationsOf(subject: string, now: Date): Promise<UserKeyDelegationSummaryRecord[]>;
  /** invariant: instances whose heartbeat is after `since`, by start time (ties by id). */
  liveInstances(since: Date): Promise<UserKeyInstanceRecord[]>;

  /**
   * invariant: one row per instance. A new one is inserted with start and
   * heartbeat now. A persistent instance registering again after a restart, or
   * from another replica, has its heartbeat moved to now and its public key
   * set; the row and the delegations sealed to it are kept.
   */
  registerInstance(id: string, publicKey: string): Promise<void>;

  heartbeatInstance(id: string, at: Date): Promise<void>;
  /** invariant: delegations cascade; returns how many went. */
  deleteStaleInstances(before: Date): Promise<number>;
  /** invariant: its delegations cascade; returns how many went. */
  deleteInstance(id: string): Promise<number>;

  /**
   * invariant: one transaction. This session's session rows replace its earlier
   * ones; when any automation rows survive, they replace the person's earlier
   * automation rows. Entries for an instance that is not registered are
   * dropped.
   */
  writeDelegations(subject: string, write: UserKeyDelegationWrite): Promise<void>;

  revokeAutomation(subject: string): Promise<number>;
  /**
   * invariant: one transaction: every user, automation and public wrapping held
   * by the person is deleted, then their key row (delegations cascade). True
   * when there was a key row.
   */
  shred(subject: string): Promise<boolean>;
  /** invariant: ordered by mode. */
  countByMode(): Promise<{ mode: string; count: number }[]>;
  /**
   * invariant: a managed row with `salt` is created only when the person has
   * none. Returns the row's salt, mode and version as stored.
   */
  ensureLegacyRow(
    subject: string,
    salt: string
  ): Promise<{ salt: string; mode: string; version: number }>;
  /**
   * invariant: atomic. The person's key row is locked and handed (null when
   * there is none) to `plan` with a reader of everything sealed for them (read
   * and locked on demand). When the plan says commit, the re-sealed rows, the
   * key row and the delegations are written in the same transaction; a plan
   * that does not commit writes nothing. `plan` decides and does no I/O of its
   * own beyond the reader it is given.
   */
  changeKeys<A>(
    subject: string,
    plan: (
      current: UserKeyCurrentRecord | null,
      readSealed: () => Promise<UserKeySealedRows>
    ) => Promise<UserKeyChangePlan<A>>
  ): Promise<A>;
}

export interface UserKeyDelegationWrite {
  /** invariant: the browser session the session rows live and die with. */
  sessionId: string;
  session: { instanceId: string; sealedKey: string }[];
  sessionExpiresAt: Date;
  automation: { instanceId: string; sealedKey: string }[];
  automationExpiresAt: Date;
}

export interface UserKeyCurrentRecord {
  salt: string;
  mode: string;
  version: number;
  verifier: string | null;
  sealedKek: string | null;
  unlockedUntil: Date | null;
}

/** invariant: the tables holding values sealed directly under one person's own keys. */
export type UserKeySealedTable =
  | 'provider_grants'
  | 'mirth_instance_connections'
  | 'admanager_instance_connections'
  | 'file_share_connections'
  | 'chat_user_memories';

/** invariant: `id` is the table's id columns, in order; `values` its sealed columns. */
export interface UserKeySealedValueRecord {
  table: UserKeySealedTable;
  id: string[];
  values: Record<string, string | null>;
}

export interface UserKeySealedRows {
  /**
   * invariant: only their `user` and `automation` wrappings of resource keys,
   * by key id then kind.
   */
  wrappings: { resourceKeyId: string; holderKind: string; wrappedKey: string }[];
  /** invariant: table by table, by id. */
  values: UserKeySealedValueRecord[];
}

export type UserKeyRowChange =
  /**
   * invariant: enrollment inserts the held row, or turns the legacy row into it
   * (salt kept, rotated_at = enrolledAt).
   */
  | {
      kind: 'enroll';
      salt: string;
      version: number;
      publicKey: string;
      wrappedPrivateKey: string;
      wrappedAutomationKey: string;
      enrolledAt: Date;
      verifier: string;
      rotatedAt: Date | null;
    }
  | {
      kind: 'rotate';
      version: number;
      wrappedPrivateKey: string;
      wrappedAutomationKey: string;
      rotatedAt: Date;
    };

export type UserKeyChangePlan<A> =
  | { commit: false; answer: A }
  | {
      commit: true;
      answer: A;
      /**
       * invariant: wrappings are matched by key and kind, values by table and
       * id; only the columns given change.
       */
      rewrite: {
        wrappings: {
          resourceKeyId: string;
          holderKind: string;
          wrappedKey: string;
          kekVersion: number;
        }[];
        values: { table: UserKeySealedTable; id: string[]; values: Record<string, string> }[];
      };
      keyRow: UserKeyRowChange;
      /**
       * invariant: when true, every delegation of the person is deleted before
       * the new ones are written (a rotation).
       */
      dropDelegations: boolean;
      delegations: UserKeyDelegationWrite;
    };
