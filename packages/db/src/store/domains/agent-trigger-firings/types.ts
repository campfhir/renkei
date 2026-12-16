/**
 * why: one row per (trigger, source event), so the same event delivered twice
 * (a queue redelivery, a duplicate webhook registration) starts one run, across
 * every worker process (packages/agents event-fanout). Rows only need to
 * outlive the duplicate horizon; the worker's hourly sweep prunes them.
 */
export interface AgentTriggerFiringRecord {
  triggerId: string;
  dedupeKey: string;
  runId: string | null;
  createdAt: Date;
}

export interface AgentTriggerFiringStore {
  /**
   * invariant: the firing lock: true for the one caller that inserted (trigger,
   * key), with no run yet; false when it was already there.
   */
  claim(triggerId: string, dedupeKey: string): Promise<boolean>;
  setRun(triggerId: string, dedupeKey: string, runId: string): Promise<void>;
  /** why: a refused run gives its claim back, so a redelivery may retry. */
  release(triggerId: string, dedupeKey: string): Promise<void>;
  find(triggerId: string, dedupeKey: string): Promise<AgentTriggerFiringRecord | null>;
  /** invariant: age is by the database's clock; oldest first (ties by trigger id, then key). */
  pruneOlderThan(days: number, limit: number): Promise<number>;
}
