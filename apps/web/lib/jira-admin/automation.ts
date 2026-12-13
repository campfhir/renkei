/**
 * Automation rules as they are: summaries and one rule in full, read on the
 * person's Atlassian API token (lib/mcp-tools/jira-admin/automation-client.ts),
 * since Jira's Automation API refuses every OAuth app. Renkei only reads them.
 */

import {
  jiraAdminGet,
  jiraAdminSend,
  rec,
  records,
  str,
  type JiraAdminAccess,
} from '@/lib/mcp-tools/jira-admin/client';
import { projectIdOfAri } from '@/lib/mcp-tools/jira-admin/automation-client';

interface LogScope {
  subject?: string;
}

export type RuleState = 'ENABLED' | 'DISABLED';

const STATES: readonly RuleState[] = ['ENABLED', 'DISABLED'];

export function isRuleState(value: unknown): value is RuleState {
  return STATES.some((state) => state === value);
}

/** The trigger's type and the number of steps, from a rule's JSON, in words. */
export function summarizeRule(rule: Record<string, unknown>): string[] {
  const trigger = rec(rule.trigger);
  const components = records(rule.components);
  const lines: string[] = [];
  const triggerType = str(trigger.type) || str(rec(trigger.value).type);
  lines.push(
    `Trigger: ${triggerType || 'not set'}` +
      (components.length > 0
        ? `; ${components.length} step${components.length === 1 ? '' : 's'} (${[
            ...new Set(
              components.map((component) => str(component.type) || str(component.component))
            ),
          ]
            .filter(Boolean)
            .slice(0, 6)
            .join(', ')})`
        : '; no steps')
  );
  const labels = Array.isArray(rule.labels) ? rule.labels.map(str).filter(Boolean) : [];
  if (labels.length > 0) lines.push(`Labels: ${labels.join(', ')}`);
  if (str(rule.description)) lines.push(`Description: ${str(rule.description)}`);
  return lines;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

// ---- the rules as they are ---------------------------------------------------

export interface RuleSummary {
  uuid: string;
  name: string;
  state: RuleState | string;
  description: string;
  labels: string[];
  ruleScopeARIs: string[];
  /** Project ids the scope ARIs name; empty for a site-wide rule. */
  projectIds: string[];
  updated: number | null;
  authorAccountId: string;
}

function summaryOf(record: Record<string, unknown>): RuleSummary {
  const aris = strings(record.ruleScopeARIs);
  return {
    uuid: str(record.uuid),
    name: str(record.name),
    state: str(record.state),
    description: str(record.description),
    labels: strings(record.labels),
    ruleScopeARIs: aris,
    projectIds: aris.map(projectIdOfAri).filter((id): id is string => id !== null),
    updated: typeof record.updated === 'number' ? record.updated : null,
    authorAccountId: str(record.authorAccountId),
  };
}

const PAGE = 50;
const MAX_PAGES = 10;

/** The cursor the deprecated `links.next` carries, as query parameters. */
function nextCursor(body: Record<string, unknown>): string {
  const next = str(rec(body.links).next);
  if (!next) return '';
  try {
    return new URLSearchParams(next.startsWith('?') ? next.slice(1) : next).get('cursor') ?? '';
  } catch {
    return '';
  }
}

/**
 * Rule summaries, filtered when asked (the search needs at least one of
 * trigger, state, scope or limit), page after page up to a cap —
 * `truncated` when there were more.
 */
export async function readRuleSummaries(
  scope: LogScope,
  access: JiraAdminAccess,
  filter: { state?: RuleState; scopeAri?: string; trigger?: string } = {}
): Promise<{ ok: true; rules: RuleSummary[]; truncated: boolean } | { ok: false; error: string }> {
  const rules: RuleSummary[] = [];
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await jiraAdminSend(scope, access, 'POST', '/rest/v1/rule/summary', {
      limit: PAGE,
      ...(filter.state ? { state: filter.state } : {}),
      ...(filter.scopeAri ? { scope: filter.scopeAri } : {}),
      ...(filter.trigger ? { trigger: filter.trigger } : {}),
      ...(cursor ? { cursor } : {}),
    });
    if (!result.ok) return { ok: false, error: result.error };
    const body = rec(result.body);
    rules.push(...records(body.data).map(summaryOf));
    cursor = nextCursor(body);
    if (!cursor || records(body.data).length === 0) return { ok: true, rules, truncated: false };
  }
  return { ok: true, rules, truncated: true };
}

export interface RuleRead {
  summary: RuleSummary;
  /** The rule as the API gives it — the definition an update sends back. */
  rule: Record<string, unknown>;
  connections: Record<string, unknown>[];
}

/** One rule in full, or null when it is gone. */
export async function readRule(
  scope: LogScope,
  access: JiraAdminAccess,
  uuid: string
): Promise<{ ok: true; read: RuleRead | null } | { ok: false; error: string }> {
  const result = await jiraAdminGet(
    scope,
    access,
    `/rest/v1/rule/${encodeURIComponent(uuid)}?redactSensitiveFields=true`
  );
  if (!result.ok) {
    return result.status === 404 ? { ok: true, read: null } : { ok: false, error: result.error };
  }
  const body = rec(result.body);
  const rule = rec(body.rule);
  if (!str(rule.uuid) && !str(rule.name)) return { ok: true, read: null };
  return {
    ok: true,
    read: { summary: summaryOf(rule), rule, connections: records(body.connections) },
  };
}
