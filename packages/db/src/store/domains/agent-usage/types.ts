/**
 * invariant: the week starts on Monday. Buckets are cut on the UTC calendar,
 * today being the UTC date of the `now` the caller passes.
 */
export interface UsageBucketsRecord {
  today: number;
  yesterday: number;
  week: number;
  month: number;
  quarter: number;
  year: number;
  allTime: number;
}

export interface TokenBucketsRecord {
  input: UsageBucketsRecord;
  output: UsageBucketsRecord;
  cacheRead: UsageBucketsRecord;
  cacheWrite: UsageBucketsRecord;
}

export interface ModelTokenBucketsRecord extends TokenBucketsRecord {
  provider: string | null;
  model: string | null;
}

export interface ToolUsageRecord {
  tool: string;
  calls: number;
  /** invariant: calls whose status is not 'ok'. */
  errors: number;
  /** invariant: percentile_disc(0.5) and (0.95) of duration_ms. */
  medianMs: number;
  p95Ms: number;
}

export interface AgentUsageSummaryRecord {
  agentId: string;
  name: string;
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
}

export interface RunTokenTotalsRecord {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** invariant: ledger rows, one per model turn. */
  calls: number;
}

export interface RunLogBucketsRecord {
  runs: UsageBucketsRecord;
  failures: UsageBucketsRecord;
}

export interface AgentUsageStore {
  /**
   * invariant: null reads every row in the deployment (chat and optimizer spend
   * included); an empty list reads as zero.
   */
  tokenBuckets(agentIds: readonly string[] | null, now: Date): Promise<TokenBucketsRecord>;
  /** invariant: only agents with ledger rows; by agent id. */
  tokenBucketsByAgent(now: Date): Promise<{ agentId: string; usage: TokenBucketsRecord }[]>;
  /**
   * invariant: null reads every row. Largest input+output first, ties by
   * provider then model (nulls last).
   */
  tokenBucketsByModel(
    agentIds: readonly string[] | null,
    now: Date
  ): Promise<ModelTokenBucketsRecord[]>;
  /**
   * invariant: the window is the `days` before `now`, from that instant on.
   * Most calls first, ties by tool.
   */
  toolUsage(agentIds: readonly string[], days: number, now: Date): Promise<ToolUsageRecord[]>;
  /**
   * invariant: the window is the `days` before `now`, from that instant on. A
   * null owner reads every agent. In agent-name order (ties by id); agents
   * without usage read as zero.
   */
  usageSummaries(
    ownerSubject: string | null,
    days: number,
    now: Date
  ): Promise<AgentUsageSummaryRecord[]>;
  /**
   * invariant: the day is the calendar date in `timeZone`, from `days - 1` days
   * before the date `now` falls on there; by day.
   */
  tokenTrend(
    agentIds: readonly string[],
    days: number,
    timeZone: string,
    now: Date
  ): Promise<{ day: string; inputTokens: number; outputTokens: number }[]>;
  /** invariant: only runs that have ledger rows; by run id. */
  tokensByRun(
    runIds: readonly string[]
  ): Promise<{ runId: string; totals: RunTokenTotalsRecord }[]>;
  /** invariant: largest input+output first, ties by provider then model (nulls last). */
  runTokensByModel(
    runId: string
  ): Promise<{ provider: string | null; model: string | null; totals: RunTokenTotalsRecord }[]>;
  /** invariant: `orgToday` counts every agent's runs started today, not only this agent's. */
  invocationCounts(
    agentId: string,
    now: Date
  ): Promise<{ agent: RunLogBucketsRecord; orgToday: number }>;
  /** invariant: `byAgent` is by agent id. */
  runLogBuckets(now: Date): Promise<{
    totals: RunLogBucketsRecord;
    byAgent: { agentId: string; buckets: RunLogBucketsRecord }[];
  }>;
  /**
   * invariant: up to `limit` rows from each ledger (the run log, the token
   * ledger, and the voice, image and document ledgers), created before
   * `before`, oldest first (ties by key).
   */
  pruneLedgersBefore(before: Date, limit: number): Promise<AgentUsagePrunedRecord>;
}

export interface AgentUsagePrunedRecord {
  runLog: number;
  llmCalls: number;
  voice: number;
  images: number;
  documents: number;
}
