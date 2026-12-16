/**
 * invariant: a half-open range of instants: `since` inclusive, `until`
 * exclusive, open-ended when `until` is null or absent. The caller works out
 * the instants (the viewer's local midnights); the store only compares.
 */
export interface ToolUsageWindow {
  since: Date;
  until?: Date | null;
}

/**
 * invariant: a row's bucket is its local calendar day (`YYYY-MM-DD`) or hour
 * (`YYYY-MM-DDTHH`) in an IANA zone.
 */
export interface ToolUsageBucketing {
  timeZone: string;
  granularity: 'day' | 'hour';
}

/**
 * invariant: a null or absent subject is the whole tenant; the caller decides
 * who may ask for that.
 */
export interface ToolCallFilter {
  window: ToolUsageWindow;
  subject?: string | null;
  tool?: string;
  agentIds?: string[];
}

export interface ToolCallCounts {
  calls: number;
  /** invariant: calls whose status is not 'ok'. */
  errors: number;
}

export interface ToolLatency {
  /**
   * invariant: percentile_disc(0.5 / 0.95) of duration_ms; null without calls
   * or when not asked for.
   */
  medianMs: number | null;
  p95Ms: number | null;
}

export interface ToolCallsByTool extends ToolCallCounts, ToolLatency {
  tool: string;
  connector: string | null;
}

export interface ToolCallsByPerson extends ToolCallCounts {
  subject: string | null;
  displayName: string | null;
  email: string | null;
}

export interface ToolFailure {
  startedAt: Date;
  durationMs: number;
  subject: string | null;
  errorSummary: string | null;
  displayName: string | null;
  email: string | null;
}

/**
 * security: the `tool_calls` ledger (migration 032) is content-free by
 * construction: counts, latency and who, never what a call carried.
 */
export interface ToolUsageStore {
  /**
   * invariant: most calls first (ties by tool, then connector, nulls last).
   *
   * why: latency is computed only when asked for, because it costs a sort.
   */
  byTool(
    filter: ToolCallFilter,
    options: { latency: boolean; limit?: number }
  ): Promise<ToolCallsByTool[]>;

  totals(
    filter: ToolCallFilter,
    options: { latency: boolean }
  ): Promise<ToolCallCounts & ToolLatency>;
  /** invariant: only buckets with calls, oldest first. */
  series(
    filter: ToolCallFilter,
    bucketing: ToolUsageBucketing
  ): Promise<(ToolCallCounts & { bucket: string })[]>;
  /** invariant: most calls first (ties by subject). */
  byPerson(filter: ToolCallFilter, limit: number): Promise<ToolCallsByPerson[]>;
  /** invariant: only calls stamped with an agent, ordered by agent id. */
  byAgent(filter: ToolCallFilter): Promise<{ agentId: string; calls: number }[]>;
  /** invariant: newest first (ties by id). */
  recentFailures(filter: ToolCallFilter, limit: number): Promise<ToolFailure[]>;

  recordCall(call: ToolCallEntry): Promise<void>;
}

export interface ToolCallEntry {
  id: string;
  subject: string | null;
  agentId: string | null;
  tool: string;
  connector: string | null;
  status: string;
  startedAt: Date;
  endedAt: Date;
  durationMs: number;
  errorSummary: string | null;
}
