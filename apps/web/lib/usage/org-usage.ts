/**
 * invariant: a `UsageWindow` is whole calendar days in the viewer's zone,
 * possibly ending before today, read at the `now` the request was made at. A
 * null `ownerSubject` always widens a read to the whole tenant, matching
 * `getAgentUsageSummaries`'s convention; a subject narrows the same query to
 * that person's own chats, agents and tool calls.
 *
 * why: `llm_calls` (085) carries no chat id, only a subject, so it cannot say
 * which chat a `purpose = 'chat'` row belongs to. The chat/space/code-space
 * split is read from `chat_turns` (092) instead, which has tokens per turn and
 * links through `chats.space_id` to a `spaces.kind`. Both ledgers are written
 * from the same accumulated totals at the end of a turn (`turn-runner.ts`), so
 * they agree; only the grouping differs.
 */

import { getDataStore } from '@renkei/db';
import type {
  ModelTokenRow,
  OrgActivityTotals,
  OrgDay,
  OrgTokenTotals,
  OrgToolRow,
  SurfaceTokens,
  TopAgentRow,
  UsageSpan,
  UsageWindow,
} from '@renkei/db';

/**
 * invariant: in OrgTokenTotals, images count only for models that report tokens
 * (gpt-image does, FLUX does not), and documents are summaries and picture
 * descriptions; OCR bills pages, counted on the Documents card instead. In
 * OrgActivityTotals, the count of people who spent anything against those who
 * have ever signed in is org-wide only.
 */
export type {
  ModelTokenRow,
  OrgActivityTotals,
  OrgDay,
  OrgTokenTotals,
  OrgToolRow,
  SurfaceTokens,
  TopAgentRow,
  UsageSpan,
  UsageWindow,
};

export async function getSurfaceTokenTotals(
  window: UsageWindow,
  ownerSubject: string | null = null
): Promise<OrgTokenTotals> {
  return getDataStore().usage.surfaceTokens(window, ownerSubject);
}

/**
 * invariant: scoped to one person, the two user counts are meaningless and come
 * back as 0; the page shows that person's active days instead.
 */
export async function getOrgActivityTotals(
  window: UsageWindow,
  ownerSubject: string | null = null
): Promise<OrgActivityTotals> {
  return getDataStore().usage.activityTotals(window, ownerSubject);
}

/**
 * why: active-user counts are not part of this series. Summing a day's distinct
 * subjects across a multi-day bucket would count the same person once per day
 * they were active, not the period's actual reach. That number comes from
 * `getOrgActivityTotals`, computed once over the whole window.
 */
export async function getOrgDailySeries(
  window: UsageWindow,
  ownerSubject: string | null = null,
  granularity: 'day' | 'hour' = 'day'
): Promise<OrgDay[]> {
  return getDataStore().usage.dailySeries(window, ownerSubject, granularity);
}

export interface TopUserRow {
  subject: string;
  label: string;
  /** invariant: the person's own chats, chat spaces and code spaces. */
  chatTokens: number;
  /** invariant: the agents this person owns. */
  agentTokens: number;
  /**
   * invariant: `chatTokens`, plus `agentTokens` when the caller asked to
   * include them.
   */
  totalTokens: number;
}

export async function labelsBySubject(): Promise<Map<string, string>> {
  const identities = await getDataStore().identities.list();
  return new Map(
    identities.map((identity) => [
      identity.subject,
      identity.displayName || identity.email || identity.subject,
    ])
  );
}

export function labelOf(labels: Map<string, string>, subject: string): string {
  return labels.get(subject) ?? subject;
}

/**
 * why: both figures are always returned, so a UI can show the split even while
 * ranking on the combined total. With no `limit` every spender comes back, so a
 * caller can find where one person stands without a second query.
 */
export async function getTopUsers(
  window: UsageWindow,
  includeAgents: boolean,
  limit?: number
): Promise<TopUserRow[]> {
  const [spend, labels] = await Promise.all([
    getDataStore().usage.spendBySubject(window),
    labelsBySubject(),
  ]);
  const rows: TopUserRow[] = spend.map((row) => ({
    subject: row.subject,
    label: labelOf(labels, row.subject),
    chatTokens: row.chatTokens,
    agentTokens: row.agentTokens,
    totalTokens: row.chatTokens + (includeAgents ? row.agentTokens : 0),
  }));
  const ranked = rows.sort(
    (left, right) => right.totalTokens - left.totalTokens || left.label.localeCompare(right.label)
  );
  return limit === undefined ? ranked : ranked.slice(0, limit);
}

export interface PersonOption {
  subject: string;
  label: string;
}

export async function listPeople(): Promise<PersonOption[]> {
  const identities = await getDataStore().identities.list();
  return identities
    .map((row) => ({ subject: row.subject, label: row.displayName || row.email || row.subject }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

/**
 * invariant: `llm_calls.subject` is the run's owner, so a scoped read shows an
 * agent under whoever pays for it.
 */
export async function getTopAgentsByTokens(
  window: UsageWindow,
  ownerSubject: string | null = null,
  limit = 10
): Promise<TopAgentRow[]> {
  return getDataStore().usage.topAgentsByTokens(window, ownerSubject, limit);
}

export interface EfficientAgentRow {
  agentId: string;
  name: string;
  succeededRuns: number;
  tokens: number;
  toolCalls: number;
  tokensPerRun: number;
  toolCallsPerRun: number;
  /**
   * invariant: tool calls per 1,000 tokens spent; higher means more work done
   * per token.
   */
  efficiency: number;
}

/**
 * why: only succeeded runs count, since a cheap run that fails proves nothing.
 * The rank is tool calls per token rather than tokens per run, because an agent
 * that runs cheaply but never calls a tool is idle, not efficient: it separates
 * an agent that gets real work done cheaply from one that is merely cheap.
 *
 * why: `minSucceededRuns` keeps a single lucky run from topping the list. Three
 * is low enough for a new agent to qualify within a normal reporting window.
 */
export async function getMostEfficientAgents(
  window: UsageWindow,
  limit = 10,
  minSucceededRuns = 3,
  ownerSubject: string | null = null
): Promise<EfficientAgentRow[]> {
  const rows = await getDataStore().usage.succeededAgentRuns(
    window,
    ownerSubject,
    minSucceededRuns
  );
  const scored: EfficientAgentRow[] = rows.map((row) => {
    const tokens = row.inputTokens + row.outputTokens;
    return {
      agentId: row.agentId,
      name: row.name,
      succeededRuns: row.succeededRuns,
      tokens,
      toolCalls: row.toolCalls,
      tokensPerRun: row.succeededRuns > 0 ? Math.round(tokens / row.succeededRuns) : 0,
      toolCallsPerRun: row.succeededRuns > 0 ? row.toolCalls / row.succeededRuns : 0,
      efficiency: tokens > 0 ? (row.toolCalls / tokens) * 1000 : 0,
    };
  });
  return scored.sort((left, right) => right.efficiency - left.efficiency).slice(0, limit);
}

/**
 * invariant: scoped to one person, this is everything done as them: their own
 * calls from a chat client and their agents' calls, which run under a token
 * bound to the owner.
 */
export async function getTopToolsOrg(
  window: UsageWindow,
  ownerSubject: string | null = null,
  limit = 10
): Promise<OrgToolRow[]> {
  return getDataStore().usage.topTools(window, ownerSubject, limit);
}

/**
 * why: a token count only means a cost per model; a million tokens on a
 * frontier model and a million on a small one are not the same bill.
 *
 * invariant: reads every `llm_calls` row (chat, agents and optimizer passes
 * alike), so the total is the whole ledger, not just the surfaces the chat
 * split can name. Rows written before the model was recorded come back as one
 * null-model row.
 */
export async function getTokensByModel(
  window: UsageWindow,
  ownerSubject: string | null = null,
  limit = 10
): Promise<ModelTokenRow[]> {
  return getDataStore().usage.tokensByModel(window, ownerSubject, limit);
}
