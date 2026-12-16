/**
 * why: the app sends a caller's sandbox calls to the one instance that
 * holds their kernels, servers and checkouts. Migration 179 says why;
 * packages/sandbox-client's routing uses it.
 */
export interface SandboxInstanceRecord {
  /** invariant: stable across a restart where the deployment names the instance. */
  id: string;
  /** invariant: where the app reaches it directly, e.g. `http://172.18.0.7:8092`. */
  address: string;
  /** invariant: when this run of the instance began. */
  startedAt: Date;
  lastSeenAt: Date;
}

export interface SandboxLiveInstance extends SandboxInstanceRecord {
  assigned: number;
}

export interface SandboxAssignmentRecord {
  subject: string;
  instanceId: string;
  assignedAt: Date;
  /** invariant: null when the instance has no row of its own. */
  instance: SandboxInstanceRecord | null;
}

export interface SandboxInstanceStore {
  heartbeat(instance: { id: string; address: string; startedAt: Date; at: Date }): Promise<void>;

  removeUnseenSince(before: Date): Promise<number>;
  /** invariant: seen at or after `since`; fewest assigned callers first, then by id. */
  listLive(since: Date): Promise<SandboxLiveInstance[]>;

  assignment(subject: string): Promise<SandboxAssignmentRecord | null>;
  /**
   * invariant: with `replacing` null only a caller with no assignment is
   * assigned, and otherwise only one still assigned to `replacing`. Answers
   * the instance the caller is assigned to afterwards, which is another's
   * choice when one got there first.
   */
  assign(input: {
    subject: string;
    instanceId: string;
    replacing: string | null;
    at: Date;
  }): Promise<string>;
}
