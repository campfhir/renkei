/**
 * invariant: one sandbox per scope (migration 180). The orchestrator
 * (packages/sandbox-orchestrator) is the only writer.
 *
 * why: every change of state is a compare-and-set, so two orchestrators
 * acting on one sandbox agree on who did it.
 */
export type SandboxKind = 'user' | 'agent' | 'space' | 'system';

export type SandboxState =
  | 'provisioning'
  | 'running'
  | 'suspending'
  | 'suspended'
  | 'resuming'
  | 'archiving'
  | 'deleting'
  | 'deleted';

export interface SandboxRecord {
  id: string;
  /** invariant: the scope, as callers name it: a subject, `agent:<id>`, `code-space:<id>`, … */
  routeKey: string;
  kind: SandboxKind;
  /** invariant: which provider made it: `docker`, `azure`, … */
  provider: string;
  /** invariant: the provider's own name for the machine; null until it has made one. */
  providerId: string | null;
  state: SandboxState;
  /** invariant: where its worker answers while it runs. */
  address: string | null;
  /** invariant: why it was removed or could not be made, when that was a failure. */
  error: string | null;
  createdAt: Date;
  /** invariant: the time of the last call made for the scope. */
  lastActiveAt: Date;
  stateChangedAt: Date;
  /** invariant: when the provider was last asked and agreed with `state`. */
  verifiedAt: Date;
  /** invariant: the subjects its data store calls are scoped to, in the order they were added. */
  subjects: string[];
  /**
   * invariant: the orchestrator's commit when it made this sandbox (migration
   * 202); null for one made before that was recorded, or by an orchestrator
   * that does not know its own.
   */
  build: string | null;
}

export interface SandboxStore {
  /**
   * invariant: null when the scope already has a sandbox that is not deleted;
   * the caller reads that one instead.
   */
  claim(input: {
    id: string;
    routeKey: string;
    kind: SandboxKind;
    provider: string;
    /** invariant: omitted or null when the orchestrator does not know its own build. */
    build?: string | null;
    at: Date;
  }): Promise<SandboxRecord | null>;
  /** invariant: live means not deleted. */
  live(routeKey: string): Promise<SandboxRecord | null>;
  get(id: string): Promise<SandboxRecord | null>;
  /**
   * invariant: true only when this call moved it. `state_changed_at` and
   * `verified_at` become `at`; `providerId`, `address` and `error` change
   * only where given (null clears).
   */
  transition(input: {
    id: string;
    from: SandboxState[];
    to: SandboxState;
    at: Date;
    providerId?: string | null;
    address?: string | null;
    error?: string | null;
  }): Promise<boolean>;
  /** invariant: `last_active_at` moves forward to `at`, never back. */
  touch(id: string, at: Date): Promise<void>;
  /**
   * invariant: added unless it is there already, or the list is at `limit`.
   * True when it is on the list afterwards.
   */
  allowSubject(id: string, subject: string, limit: number): Promise<boolean>;
  /** invariant: called once the provider was asked and agrees with the row. */
  verified(id: string, at: Date): Promise<void>;
  /**
   * invariant: both time bounds are strict, and a sandbox with no build
   * recorded counts as made by another build. Least recently active first,
   * then by id.
   */
  list(input: {
    states: SandboxState[];
    lastActiveBefore?: Date;
    stateChangedBefore?: Date;
    buildOtherThan?: string;
    limit: number;
  }): Promise<SandboxRecord[]>;
  /** invariant: only rows whose state last changed strictly before `before` go. */
  purgeDeleted(before: Date): Promise<number>;
}
