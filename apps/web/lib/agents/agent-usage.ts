/**
 * security: token spend comes from the `llm_calls` ledger and tool calls from
 * `tool_calls`. Both are content-free by construction, so the owner and an
 * admin get the same numbers: there is no per-audience redaction here, because
 * nothing here can leak. (The earlier version read tool calls out of
 * `agent_run_steps.detail`, which is content, and so had to show an admin only
 * failed attempts' calls.)
 *
 * invariant: both ledgers outlive run retention under the org's
 * `agentUsageRetentionDays`, so a year-long window is safe to ask for.
 *
 * invariant: calendar buckets (today, this week, …) are cut on the UTC calendar
 * at the `now` the page or tool was asked at, which is what these
 * server-rendered panels have always shown. The trend series takes the viewer's
 * zone, because its chart is refetched from the browser.
 */

import { getDataStore, type RunLogBucketsRecord } from '@renkei/db';
import { connectorKeyForTool } from '@renkei/tool-outcomes';

export interface UsageBuckets {
  today: number;
  yesterday: number;
  week: number;
  month: number;
  quarter: number;
  year: number;
  allTime: number;
}

/** why: the person page passes its whole roster, to be summed. */
function idsOf(agentId: string | readonly string[]): string[] {
  return typeof agentId === 'string' ? [agentId] : [...agentId];
}

const ZERO_BUCKETS: UsageBuckets = {
  today: 0,
  yesterday: 0,
  week: 0,
  month: 0,
  quarter: 0,
  year: 0,
  allTime: 0,
};

/**
 * why: calendar-shaped like the run buckets on the oversight page. The point of
 * a ledger that outlives run retention is reading "this quarter" without caring
 * where retention's cutoff currently sits.
 */
export interface TokenUsage {
  /** invariant: uncached prompt tokens. */
  input: UsageBuckets;
  output: UsageBuckets;
  /**
   * invariant: prompt tokens served from the provider's cache, additive to
   * `input`.
   */
  cacheRead: UsageBuckets;
  /** invariant: prompt tokens written to the cache. */
  cacheWrite: UsageBuckets;
}

/** invariant: what an agent with no ledger rows reads as. */
export const ZERO_TOKEN_USAGE: TokenUsage = {
  input: ZERO_BUCKETS,
  output: ZERO_BUCKETS,
  cacheRead: ZERO_BUCKETS,
  cacheWrite: ZERO_BUCKETS,
};

export async function getAgentTokenUsage(
  agentId: string | readonly string[],
  now: Date
): Promise<TokenUsage> {
  const ids = idsOf(agentId);
  if (ids.length === 0) return ZERO_TOKEN_USAGE;
  return getDataStore().agentUsage.tokenBuckets(ids, now);
}

export interface AgentToolUsageRow {
  tool: string;
  connector: string | null;
  calls: number;
  errors: number;
  /**
   * invariant: median and tail latency, in ms: the same pair the tools page
   * shows.
   */
  medianMs: number;
  p95Ms: number;
}

/**
 * invariant: read from `tool_calls`, where the MCP gateway records every call
 * an agent run makes with the agent's id. Free in-process calls (resolve_time,
 * finish_step, ask_person) never reach the gateway and so are never counted,
 * matching what `tool_call_count` already excludes.
 *
 * security: complete for every audience: the ledger holds names and timings
 * only.
 */
export async function getAgentToolUsage(
  agentId: string | readonly string[],
  days: number,
  now: Date
): Promise<AgentToolUsageRow[]> {
  const ids = idsOf(agentId);
  if (ids.length === 0) return [];
  const rows = await getDataStore().agentUsage.toolUsage(ids, days, now);
  return rows.map((row) => ({ ...row, connector: connectorKeyForTool(row.tool) }));
}

export interface AgentUsageSummary {
  agentId: string;
  name: string;
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
}

/**
 * security: `ownerSubject: null` means every agent in the tenant (an operator
 * looking tenant-wide); otherwise just that owner's own agents. Null is the
 * only way to widen, so a forgotten argument narrows rather than leaks.
 */
export async function getAgentUsageSummaries(
  ownerSubject: string | null,
  days: number,
  now: Date
): Promise<AgentUsageSummary[]> {
  const rows = await getDataStore().agentUsage.usageSummaries(ownerSubject, days, now);
  return [...rows].sort(
    (left, right) =>
      right.calls - left.calls ||
      right.inputTokens + right.outputTokens - (left.inputTokens + left.outputTokens)
  );
}

export interface DailyTokenPoint {
  /** invariant: calendar date, YYYY-MM-DD, in the zone the series was asked for. */
  day: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * invariant: bucketed by day in `timeZone`, the viewer's, since the person
 * page's trend chart refetches from the browser. The chart buckets this raw
 * series into day, week or month and filters it down to a single id for its
 * per-agent breakdown.
 */
export async function getAgentTokenTrend(
  agentId: string | readonly string[],
  days: number,
  timeZone: string,
  now: Date
): Promise<DailyTokenPoint[]> {
  const ids = idsOf(agentId);
  if (ids.length === 0) return [];
  return getDataStore().agentUsage.tokenTrend(ids, days, timeZone, now);
}

/**
 * invariant: every ledger row in the org: runs, optimizer passes and chat
 * alike.
 */
export async function getTenantTokenUsage(now: Date): Promise<TokenUsage> {
  return getDataStore().agentUsage.tokenBuckets(null, now);
}

/**
 * invariant: every purpose stamped with the agent counts (its runs and the
 * optimizer's passes over it), matching the agent's own page; chat spend has no
 * agent and only reaches the org total.
 *
 * why: one query for all of the oversight page's cards.
 */
export async function getTokenUsageByAgent(now: Date): Promise<Record<string, TokenUsage>> {
  const rows = await getDataStore().agentUsage.tokenBucketsByAgent(now);
  return Object.fromEntries(rows.map((row) => [row.agentId, row.usage]));
}

export interface ModelTokenUsage extends TokenUsage {
  /** invariant: null on rows written before the ledger recorded the model. */
  provider: string | null;
  model: string | null;
}

/**
 * why: the split by model is what makes a token count mean something as a cost,
 * since a million tokens on a frontier model and a million on a small one are
 * not the same bill.
 *
 * security: `agentId: null` means every row in the tenant, including chat and
 * optimizer spend with no agent (the oversight page's org-wide view); an id or
 * a set narrows to those agents. Null is the only way to widen.
 *
 * invariant: ordered by total spend, largest first; rows written before the
 * model was recorded surface as one null-model row.
 */
export async function getTokenUsageByModel(
  agentId: string | readonly string[] | null,
  now: Date
): Promise<ModelTokenUsage[]> {
  const ids = agentId === null ? null : idsOf(agentId);
  if (ids !== null && ids.length === 0) return [];
  return getDataStore().agentUsage.tokenBucketsByModel(ids, now);
}

/**
 * why: plain totals, no calendar buckets. A run is a point in time, so "this
 * week" is a question about the agent, not the run.
 */
export interface RunTokenTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** invariant: model turns, one ledger row each. */
  calls: number;
}

export const ZERO_RUN_TOTALS: RunTokenTotals = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  calls: 0,
};

/**
 * invariant: a run with no ledger rows (queued, or one that never reached the
 * model) is absent from the result.
 *
 * security: content-free like everything here: the ledger holds counts and ids
 * only, so a grantee reads the same numbers as the owner.
 */
export async function getTokenUsageByRun(
  runIds: readonly string[]
): Promise<Record<string, RunTokenTotals>> {
  if (runIds.length === 0) return {};
  const rows = await getDataStore().agentUsage.tokensByRun(runIds);
  return Object.fromEntries(rows.map((row) => [row.runId, row.totals]));
}

export interface RunModelTokenUsage extends RunTokenTotals {
  provider: string | null;
  model: string | null;
}

/** invariant: ordered by spend. */
export async function getRunTokenUsage(runId: string): Promise<RunModelTokenUsage[]> {
  const rows = await getDataStore().agentUsage.runTokensByModel(runId);
  return rows.map((row) => ({ provider: row.provider, model: row.model, ...row.totals }));
}

/** why: pure, so the tools' text is unit-testable. */
export function sumRunTotals(rows: readonly RunTokenTotals[]): RunTokenTotals {
  return rows.reduce(
    (sum, row) => ({
      input: sum.input + row.input,
      output: sum.output + row.output,
      cacheRead: sum.cacheRead + row.cacheRead,
      cacheWrite: sum.cacheWrite + row.cacheWrite,
      calls: sum.calls + row.calls,
    }),
    ZERO_RUN_TOTALS
  );
}

/** invariant: read from the durable run log. */
export interface RunTallies {
  runs: UsageBuckets;
  failures: UsageBuckets;
}

function talliesOf(record: RunLogBucketsRecord): RunTallies {
  return { runs: record.runs, failures: record.failures };
}

/**
 * why: the durable run log survives the run-retention prune, which is what
 * makes the quarterly, yearly and all-time numbers real. The runs started
 * org-wide today are added for reading against the daily cap.
 */
export async function getAgentInvocationCounts(
  agentId: string,
  now: Date
): Promise<{ agent: RunTallies; orgToday: number }> {
  const counts = await getDataStore().agentUsage.invocationCounts(agentId, now);
  return { agent: talliesOf(counts.agent), orgToday: counts.orgToday };
}

export async function getRunTallies(now: Date): Promise<{
  totals: RunTallies;
  byAgent: Record<string, RunTallies>;
}> {
  const buckets = await getDataStore().agentUsage.runLogBuckets(now);
  return {
    totals: talliesOf(buckets.totals),
    byAgent: Object.fromEntries(
      buckets.byAgent.map((row) => [row.agentId, talliesOf(row.buckets)])
    ),
  };
}
