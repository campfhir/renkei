/**
 * Automation rules: two reads, on the person's Atlassian API token
 * (./automation-client.ts) — the Automation API refuses OAuth apps — and
 * offered only once a token is saved (index.ts). Nothing here writes.
 *
 * Spaces and issues are named by key and resolved to ids on the Jira
 * Administration grant (the ARIs a rule is scoped to and run on carry
 * ids); rules are named by uuid or exact name, and a name that matches
 * several rules is refused, not guessed.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { withPresentationHint } from '../common';
import type { MCPToolContext } from '../common';
import type { JiraAdminAuth } from './jira-admin-auth';
import { errText, jiraAdminGet, jiraAdminPages, rec, str, textResult } from './client';
import type { JiraAdminAccess } from './client';
import { projectAri, resolveAutomationAccess, type AutomationAccess } from './automation-client';
import {
  isRuleState,
  readRule,
  readRuleSummaries,
  summarizeRule,
  type RuleSummary,
} from '@/lib/jira-admin/automation';

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

const MAX_PROJECT_PAGES = 5;

type Resolved = { admin: JiraAdminAccess; automation: AutomationAccess };

/** Both grants, or the sentence that says which is missing. */
async function resolveBoth(
  context: MCPToolContext,
  auth: JiraAdminAuth
): Promise<Resolved | string> {
  const admin = await auth.resolve();
  if (typeof admin === 'string') return admin;
  const automation = await resolveAutomationAccess(context);
  if (typeof automation === 'string') return automation;
  if (automation.cloudId !== admin.cloudId) {
    return (
      'Your Atlassian API token was saved for a different Jira site than your Jira Administration ' +
      'connection is on now. Save it again on the Connectors page.'
    );
  }
  return { admin, automation };
}

/** Space keys by id, for naming the scopes rules carry; empty when Jira would not say. */
async function projectKeys(
  context: MCPToolContext,
  admin: JiraAdminAccess
): Promise<Map<string, string>> {
  const projects = await jiraAdminPages(
    context,
    admin,
    '/rest/api/3/project/search',
    MAX_PROJECT_PAGES
  );
  if (!projects.ok) return new Map();
  return new Map(projects.values.map((project) => [str(project.id), str(project.key)]));
}

/** A space by key, as `{ id, key }`. */
async function findProject(
  context: MCPToolContext,
  admin: JiraAdminAccess,
  key: string
): Promise<{ ok: true; project: { id: string; key: string } } | { ok: false; reason: string }> {
  const result = await jiraAdminGet(
    context,
    admin,
    `/rest/api/3/project/${encodeURIComponent(key)}`
  );
  if (!result.ok) return { ok: false, reason: `Space ${key}: ${result.error}` };
  const record = rec(result.body);
  return { ok: true, project: { id: str(record.id), key: str(record.key) || key } };
}

function scopeWords(summary: RuleSummary, keys: Map<string, string>): string {
  if (summary.projectIds.length === 0) {
    return summary.ruleScopeARIs.length === 0 ? 'site-wide' : 'site-wide (or another product)';
  }
  return summary.projectIds.map((id) => keys.get(id) ?? `space ${id}`).join(', ');
}

/** A rule by uuid or exact name, from the summaries; several of the name is refused. */
function pickRule(
  rules: RuleSummary[],
  reference: string
): { ok: true; rule: RuleSummary } | { ok: false; reason: string } {
  const wanted = reference.trim();
  const byId = rules.find((rule) => rule.uuid === wanted);
  if (byId) return { ok: true, rule: byId };
  const named = rules.filter((rule) => rule.name.trim().toLowerCase() === wanted.toLowerCase());
  if (named.length === 1 && named[0]) return { ok: true, rule: named[0] };
  if (named.length > 1) {
    return {
      ok: false,
      reason:
        `${named.length} automation rules are named “${wanted}” — pass the uuid of the one you ` +
        `mean: ${named.map((rule) => rule.uuid).join(', ')}`,
    };
  }
  const close = rules
    .filter((rule) => rule.name.toLowerCase().includes(wanted.toLowerCase()))
    .slice(0, 5)
    .map((rule) => `${rule.name} (${rule.uuid})`);
  return {
    ok: false,
    reason:
      `No automation rule is named “${wanted}”.` +
      (close.length > 0 ? ` Closest: ${close.join(', ')}.` : ''),
  };
}

function ruleLine(rule: RuleSummary, keys: Map<string, string>): string {
  const updated = rule.updated ? new Date(rule.updated).toISOString().slice(0, 10) : '';
  return (
    `${rule.name} — ${rule.uuid} — ${rule.state.toLowerCase() || 'unknown'} — ${scopeWords(rule, keys)}` +
    (rule.labels.length > 0 ? ` — labels: ${rule.labels.join(', ')}` : '') +
    (updated ? ` — updated ${updated}` : '')
  );
}

export async function registerAutomationTools(
  server: McpServer,
  context: MCPToolContext,
  auth: JiraAdminAuth
): Promise<void> {
  server.registerTool(
    'jira_admin_list_automation_rules',
    {
      title: 'Jira Admin · Read — List automation rules',
      description:
        'The site’s automation rules, on the user’s Atlassian API token: each one’s name, uuid, ' +
        'whether it is enabled, the spaces it is scoped to (or site-wide), labels and when it ' +
        'last changed. Filter by space (key), state or trigger type. jira_admin_get_automation_rule ' +
        'shows one rule’s definition.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        space: z.string().min(1).describe('Only rules scoped to this space (key)').optional(),
        state: z.enum(['enabled', 'disabled']).describe('Only rules in this state').optional(),
        trigger: z
          .string()
          .max(100)
          .describe('Only rules with this trigger type, e.g. jira.issue.event.trigger:created')
          .optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const resolved = await resolveBoth(context, auth);
      if (typeof resolved === 'string') return errText(resolved);
      const { admin, automation } = resolved;
      const spaceRef = text(args.space).toUpperCase();
      let scopeAri: string | undefined;
      if (spaceRef) {
        const found = await findProject(context, admin, spaceRef);
        if (!found.ok) return errText(found.reason);
        scopeAri = projectAri(automation.cloudId, found.project.id);
      }
      const stateRef = text(args.state).toUpperCase();
      const read = await readRuleSummaries(context, automation, {
        ...(scopeAri ? { scopeAri } : {}),
        ...(isRuleState(stateRef) ? { state: stateRef } : {}),
        ...(text(args.trigger) ? { trigger: text(args.trigger) } : {}),
      });
      if (!read.ok) return errText(`Reading the automation rules: ${read.error}`);
      if (read.rules.length === 0) return textResult('No automation rules match.');
      const keys = await projectKeys(context, admin);
      const lines = [
        `${read.rules.length} automation rule${read.rules.length === 1 ? '' : 's'}${read.truncated ? ' (and more)' : ''}, as ${automation.email}:`,
        ...read.rules.map((rule) => ruleLine(rule, keys)),
      ];
      return textResult(
        withPresentationHint(
          lines.join('\n'),
          'a table (Name, Uuid, State, Spaces, Labels, Updated) scans faster than this list'
        )
      );
    }
  );

  server.registerTool(
    'jira_admin_get_automation_rule',
    {
      title: 'Jira Admin · Read — An automation rule',
      description:
        'One automation rule in full, by uuid or exact name: its state, scope, trigger and ' +
        'steps in words, and the definition JSON the Automation API holds (trigger and ' +
        'components) — the shape jira_admin_propose_automation_rule takes to create or change ' +
        'a rule.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        rule: z.string().min(1).describe('The rule’s uuid or exact name'),
      }),
    },
    async (args: Record<string, unknown>) => {
      const resolved = await resolveBoth(context, auth);
      if (typeof resolved === 'string') return errText(resolved);
      const { admin, automation } = resolved;
      const ruleRef = text(args.rule);
      if (!ruleRef) return errText('rule is required');
      const summaries = await readRuleSummaries(context, automation);
      if (!summaries.ok) return errText(`Reading the automation rules: ${summaries.error}`);
      const picked = pickRule(summaries.rules, ruleRef);
      if (!picked.ok) return errText(picked.reason);
      const read = await readRule(context, automation, picked.rule.uuid);
      if (!read.ok) return errText(`Reading the rule: ${read.error}`);
      if (!read.read) return errText(`The rule ${picked.rule.uuid} no longer exists.`);
      const keys = await projectKeys(context, admin);
      const { summary, rule } = read.read;
      const lines = [
        ruleLine(summary, keys),
        ...summarizeRule(rule),
        `Author: ${summary.authorAccountId || 'unknown'}` +
          (str(rec(rule.actor).actor) ? `; runs as ${str(rec(rule.actor).actor)}` : ''),
        '',
        'Definition:',
        JSON.stringify(
          {
            name: rule.name,
            description: rule.description,
            state: rule.state,
            ruleScopeARIs: rule.ruleScopeARIs,
            labels: rule.labels,
            canOtherRuleTrigger: rule.canOtherRuleTrigger,
            notifyOnError: rule.notifyOnError,
            trigger: rule.trigger,
            components: rule.components,
          },
          null,
          2
        ),
      ];
      return textResult(lines.join('\n'));
    }
  );
}
