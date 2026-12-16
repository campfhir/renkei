/**
 * security: every read here is keyed on a subject, and the action pins it to
 * the caller's own from the session before calling in.
 *
 * invariant: an `llm_calls` row (migration 085) belongs to the person whose
 * spend it was: a run's owner, whoever asked for an optimization pass, or the
 * person chatting (purpose 'chat'). An `agent_run_log` row (083) is a run of an
 * agent this person owns. "Tool calls" (`tool_calls`, 032, agent stamped by
 * 086) means everything done as them: their own calls from a chat client and
 * their agents' calls, which execute under a run token bound to the owner
 * (RENKEI.md Decision #21). All three tables are content-free by construction.
 *
 * why: all three carry a real timestamp, which is what lets a day mean the
 * viewer's day: rows are bucketed in that zone and the window starts at the
 * viewer's midnight. Nothing here reads the per-day counters (049/072); those
 * are keyed on the database's calendar and cannot be re-cut per viewer, which
 * is why the ledgers exist.
 */

import { getDataStore } from '@renkei/db';
import type {
  AgentUtilizationRow,
  FailureSignature,
  UsageSpan,
  UsageWindow,
  UtilizationDay,
  UtilizationTotals,
} from '@renkei/db';

/**
 * invariant: a UtilizationDay's key is in the viewer's zone, YYYY-MM-DD, or
 * YYYY-MM-DDTHH for an hourly series. A UsageSpan is `days` whole calendar days
 * in that zone, the last one `endOffsetDays` before today; a UsageWindow is a
 * span read at the `now` the request was made at. The chat share of
 * UtilizationTotals is llm_calls.purpose = 'chat'.
 *
 * why: a FailureSignature groups the same agent stopping at the same step for
 * the same kind of reason, because "stops at 'Find the ticket' with a tool
 * error, 12 times" is something a person can fix.
 */
export type {
  AgentUtilizationRow,
  FailureSignature,
  UsageSpan,
  UsageWindow,
  UtilizationDay,
  UtilizationTotals,
};

export async function getUtilizationTotals(
  subject: string,
  window: UsageWindow
): Promise<UtilizationTotals> {
  return getDataStore().usage.personTotals(subject, window);
}

/**
 * invariant: only days with activity come back; the window helper zero-fills
 * and buckets.
 */
export async function getUtilizationSeries(
  subject: string,
  window: UsageWindow,
  granularity: 'day' | 'hour' = 'day'
): Promise<UtilizationDay[]> {
  return getDataStore().usage.personSeries(subject, window, granularity);
}

export async function getAgentUtilization(
  subject: string,
  window: UsageWindow
): Promise<AgentUtilizationRow[]> {
  const agents = await getDataStore().usage.personAgents(subject, window);
  return agents.sort(
    (left, right) =>
      right.failures - left.failures ||
      right.inputTokens + right.outputTokens - (left.inputTokens + left.outputTokens) ||
      left.name.localeCompare(right.name)
  );
}

/**
 * why: `limit` keeps the attention list a list rather than a log. Disabled
 * agents are excluded: an agent that is off is not something to fix right now,
 * and its old failures would just be noise.
 */
export async function getFailureSignatures(
  subject: string,
  window: UsageWindow,
  limit = 5
): Promise<FailureSignature[]> {
  return getDataStore().usage.failureSignatures(subject, window, limit);
}
