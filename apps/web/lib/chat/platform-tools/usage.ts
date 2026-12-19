/**
 * renkei_my_usage and renkei_org_usage — the numbers the My usage and
 * Organization usage pages show, as text the model can answer from — and
 * renkei_my_tool_usage and renkei_org_tool_usage, the whole list of tools
 * called behind those pages' top ten, with who called each: people in
 * their chats, or bots.
 *
 * Whose numbers is never an input. renkei_my_usage reads the subject the
 * turn runs as and nothing else; renkei_org_usage is built only for a
 * turn whose session carries the operator role (index.ts), and checks the
 * role again when called — the same two gates the pages' own actions
 * have (app/(app)/utilization/actions.ts, app/(app)/admin/usage/actions.ts).
 * Both read the same ledgers through lib/usage, cut in the person's own
 * calendar days, and say where the full page is.
 */

import { formatTokens } from '@/lib/format-tokens';
import {
  getAgentUtilization,
  getFailureSignatures,
  getUtilizationTotals,
  type UsageSpan,
} from '@/lib/usage/user-utilization';
import {
  getOrgActivityTotals,
  getSurfaceTokenTotals,
  getTokensByModel,
  getToolsByCaller,
  getTopAgentsByTokens,
  getTopToolsOrg,
  getTopUsers,
  type ModelTokenRow,
  type OrgTokenTotals,
  type OrgToolRow,
  type ToolCaller,
  type ToolCallerRow,
  type TopAgentRow,
} from '@/lib/usage/org-usage';
import { errorResult, textResult, type LocalTool, type LocalToolContext } from '../local-tools';
import { timeZoneOf } from '../time-zone';
import { isOperator, markdownLink } from './shared';

export const MY_USAGE_TOOL = 'renkei_my_usage';
export const ORG_USAGE_TOOL = 'renkei_org_usage';
export const MY_TOOL_USAGE_TOOL = 'renkei_my_tool_usage';
export const ORG_TOOL_USAGE_TOOL = 'renkei_org_tool_usage';

/**
 * The windows the usage pages offer, by the same keys
 * (app/(app)/utilization/window.ts's UTILIZATION_PERIODS — usage.test.ts
 * holds the two lists equal).
 */
export const USAGE_PERIODS: readonly (UsageSpan & { key: string; label: string })[] = [
  { key: 'today', label: 'today', days: 1, endOffsetDays: 0 },
  { key: 'yesterday', label: 'yesterday', days: 1, endOffsetDays: 1 },
  { key: '1w', label: 'the last 7 days', days: 7, endOffsetDays: 0 },
  { key: '1m', label: 'the last 30 days', days: 30, endOffsetDays: 0 },
  { key: '1q', label: 'the last 90 days', days: 90, endOffsetDays: 0 },
  { key: '1y', label: 'the last year', days: 365, endOffsetDays: 0 },
];
const DEFAULT_PERIOD = '1m';

function periodOf(input: Record<string, unknown>) {
  return (
    USAGE_PERIODS.find((period) => period.key === input.period) ??
    USAGE_PERIODS.find((period) => period.key === DEFAULT_PERIOD)!
  );
}

const PERIOD_SCHEMA = {
  type: 'string',
  enum: USAGE_PERIODS.map((period) => period.key),
  description:
    'The window: today, yesterday, 1w (7 days), 1m (30 days, the default), 1q (90 days) or 1y.',
};

const SURFACES: readonly { key: keyof OrgTokenTotals; label: string }[] = [
  { key: 'chat', label: 'Chat' },
  { key: 'spaces', label: 'Chat spaces' },
  { key: 'codeSpaces', label: 'Code spaces' },
  { key: 'agents', label: 'Bots' },
  { key: 'images', label: 'Images' },
  { key: 'documents', label: 'Documents' },
];

const tokens = (input: number, output: number) =>
  `${formatTokens(input + output)} tokens (${formatTokens(input)} in, ${formatTokens(output)} out)`;

function surfaceLines(totals: OrgTokenTotals): string[] {
  const used = SURFACES.filter(({ key }) => totals[key].input + totals[key].output > 0);
  if (used.length === 0) return ['No tokens were spent.'];
  const all = SURFACES.reduce(
    (sum, { key }) => ({
      input: sum.input + totals[key].input,
      output: sum.output + totals[key].output,
    }),
    { input: 0, output: 0 }
  );
  return [
    `Total: ${tokens(all.input, all.output)}`,
    ...used.map(({ key, label }) => `- ${label}: ${tokens(totals[key].input, totals[key].output)}`),
  ];
}

function modelLines(rows: ModelTokenRow[]): string[] {
  return rows.map(
    (row) =>
      `- ${row.model ?? 'unrecorded model'}${row.provider ? ` (${row.provider})` : ''}: ${tokens(row.inputTokens, row.outputTokens)} over ${row.calls} call(s)`
  );
}

function agentLines(rows: TopAgentRow[]): string[] {
  return rows.map(
    (row) =>
      `- ${row.name}${row.enabled ? '' : ' (off)'}: ${tokens(row.inputTokens, row.outputTokens)} over ${row.runs} run(s)`
  );
}

function toolLines(rows: OrgToolRow[]): string[] {
  return rows.map(
    (row) => `- ${row.tool}: ${row.calls} call(s)${row.errors > 0 ? `, ${row.errors} failed` : ''}`
  );
}

function section(title: string, lines: string[]): string {
  return lines.length > 0 ? `\n\n${title}\n${lines.join('\n')}` : '';
}

const TOP = 5;

async function myUsage(input: Record<string, unknown>, context: LocalToolContext) {
  const period = periodOf(input);
  const timeZone = timeZoneOf(context.timeZone) ?? 'UTC';
  const window = { span: period, timeZone, now: new Date() };
  const subject = context.subject;
  const [totals, surfaces, byModel, topTools, agents, attention] = await Promise.all([
    getUtilizationTotals(subject, window),
    getSurfaceTokenTotals(window, subject),
    getTokensByModel(window, subject, TOP),
    getTopToolsOrg(window, subject, TOP),
    getAgentUtilization(subject, window),
    getFailureSignatures(subject, window),
  ]);
  const ranAgents = agents.filter((agent) => agent.runs > 0).slice(0, TOP);
  return textResult(
    `This person's own usage over ${period.label} (days cut in ${timeZone}):\n` +
      surfaceLines(surfaces).join('\n') +
      `\n\nAgent runs: ${totals.runs}${totals.failures > 0 ? `, ${totals.failures} failed` : ''}` +
      `\nTool calls: ${totals.toolCalls}${totals.toolErrors > 0 ? `, ${totals.toolErrors} failed` : ''}` +
      section('By model:', modelLines(byModel)) +
      section('Most-used tools:', toolLines(topTools)) +
      section(
        'Their bots:',
        ranAgents.map(
          (agent) =>
            `- ${agent.name}: ${agent.runs} run(s)${agent.failures > 0 ? `, ${agent.failures} failed` : ''}, ${tokens(agent.inputTokens, agent.outputTokens)}`
        )
      ) +
      section(
        'Recurring failures:',
        attention.map(
          (failure) =>
            `- ${failure.agentName} stopped at "${failure.stepName ?? 'a step'}" ${failure.count} time(s)${failure.lastError ? `: ${failure.lastError}` : ''}`
        )
      ) +
      `\n\nThe full report, with charts: ${markdownLink(context, 'My usage', '/utilization')}`
  );
}

async function orgUsage(input: Record<string, unknown>, context: LocalToolContext) {
  // Built for operators only; asked again here, behind the tool.
  if (!isOperator(context)) {
    return errorResult("Organization usage is for the organization's operators.");
  }
  const period = periodOf(input);
  const timeZone = timeZoneOf(context.timeZone) ?? 'UTC';
  const window = { span: period, timeZone, now: new Date() };
  const [surfaces, activity, users, topAgents, topTools, byModel] = await Promise.all([
    getSurfaceTokenTotals(window),
    getOrgActivityTotals(window),
    getTopUsers(window, true, TOP),
    getTopAgentsByTokens(window, null, TOP),
    getTopToolsOrg(window, null, TOP),
    getTokensByModel(window, null, TOP),
  ]);
  return textResult(
    `The organization's usage over ${period.label} (days cut in ${timeZone}):\n` +
      surfaceLines(surfaces).join('\n') +
      `\n\nActive people: ${activity.activeUsers} of ${activity.totalUsers} who have signed in` +
      `\nAgent runs: ${activity.runs}${activity.failures > 0 ? `, ${activity.failures} failed` : ''}` +
      `\nTool calls: ${activity.toolCalls}${activity.toolErrors > 0 ? `, ${activity.toolErrors} failed` : ''}` +
      section(
        'Who spent the most (chats and their bots):',
        users.map(
          (row) =>
            `- ${row.label}: ${formatTokens(row.totalTokens)} tokens (${formatTokens(row.chatTokens)} chat, ${formatTokens(row.agentTokens)} bots)`
        )
      ) +
      section('By model:', modelLines(byModel)) +
      section('Bots by spend:', agentLines(topAgents)) +
      section('Most-used tools:', toolLines(topTools)) +
      `\n\nThe full report, with charts and a person picker: ${markdownLink(context, 'Organization usage', '/admin/usage')}`
  );
}

const TOOL_ROWS_DEFAULT = 50;
export const TOOL_ROWS_MAX = 500;
const CALLERS: readonly ToolCaller[] = ['all', 'people', 'bots'];

function callerOf(input: Record<string, unknown>): ToolCaller {
  return CALLERS.find((caller) => caller === input.caller) ?? 'all';
}

function rowsOf(input: Record<string, unknown>): number {
  const asked = typeof input.limit === 'number' ? Math.floor(input.limit) : TOOL_ROWS_DEFAULT;
  return Math.min(Math.max(asked, 1), TOOL_ROWS_MAX);
}

const failed = (count: number) => (count > 0 ? `, ${count} failed` : '');

/** One tool's line: its calls, and for the two together how they split. */
export function toolCallerLine(row: ToolCallerRow, caller: ToolCaller): string {
  const head = `- ${row.tool}${row.connector ? ` (${row.connector})` : ''}: ${row.calls} call(s)${failed(row.errors)}`;
  if (caller !== 'all') return head;
  const people = row.calls - row.botCalls;
  return (
    `${head}; ${people} by people${failed(row.errors - row.botErrors)}, ` +
    `${row.botCalls} by bots${failed(row.botErrors)}`
  );
}

const CALLER_WORDS: Record<ToolCaller, string> = {
  all: 'people and bots together',
  people: 'people in their chats only',
  bots: 'bots only',
};

async function toolUsage(
  input: Record<string, unknown>,
  context: LocalToolContext,
  scope: 'mine' | 'organization'
) {
  // Built for operators only; asked again here, behind the tool.
  if (scope === 'organization' && !isOperator(context)) {
    return errorResult("Organization usage is for the organization's operators.");
  }
  const period = periodOf(input);
  const caller = callerOf(input);
  const limit = rowsOf(input);
  const timeZone = timeZoneOf(context.timeZone) ?? 'UTC';
  const window = { span: period, timeZone, now: new Date() };
  // One more than asked for says whether the list went on.
  const rows = await getToolsByCaller(
    window,
    scope === 'mine' ? context.subject : null,
    limit + 1,
    caller
  );
  const shown = rows.slice(0, limit);
  const whose =
    scope === 'mine'
      ? "This person's own tool calls, and their bots',"
      : "The organization's tool calls";
  if (shown.length === 0) {
    return textResult(`${whose} over ${period.label}: none (${CALLER_WORDS[caller]}).`);
  }
  return textResult(
    `${whose} over ${period.label} (days cut in ${timeZone}), ${CALLER_WORDS[caller]}, most called first:\n` +
      shown.map((row) => toolCallerLine(row, caller)).join('\n') +
      (rows.length > limit
        ? `\n\nThere are more tools than these ${limit}; ask again with a higher limit (up to ${TOOL_ROWS_MAX}).`
        : `\n\nThat is every tool called in the period: ${shown.length}.`) +
      '\nOnly tools reached through a connector are counted; a call a person approved or refused is not told apart here.'
  );
}

const TOOL_USAGE_SCHEMA = {
  type: 'object',
  properties: {
    period: PERIOD_SCHEMA,
    caller: {
      type: 'string',
      enum: [...CALLERS],
      description:
        'Whose calls to count: all (the default: both, each line saying how they split), people (calls made in chats), or bots (calls bots made on their tasks). people and bots rank by their own counts.',
    },
    limit: {
      type: 'integer',
      minimum: 1,
      maximum: TOOL_ROWS_MAX,
      description: `How many tools to list, most called first. ${TOOL_ROWS_DEFAULT} when left out.`,
    },
  },
};

export function myToolUsageTool(): LocalTool {
  return {
    readOnly: true,
    deferred: true,
    def: {
      name: MY_TOOL_USAGE_TOOL,
      description:
        "Every tool this person and their bots called, most called first, past the top ten their My usage page shows: each tool's calls and failures, split into calls made in their chats and calls their bots made, or either alone. It reads only the person in this chat.",
      inputSchema: TOOL_USAGE_SCHEMA,
    },
    execute: (input, context) => toolUsage(input, context, 'mine'),
  };
}

/** For operators (index.ts builds it only for them); found through find_tools. */
export function orgToolUsageTool(): LocalTool {
  return {
    readOnly: true,
    deferred: true,
    def: {
      name: ORG_TOOL_USAGE_TOOL,
      description:
        "Every tool called across the organization, most called first, past the top ten the Organization usage page shows: each tool's calls and failures, split into calls people made in chats and calls bots made, or either alone. Counts only, never what a call contained.",
      inputSchema: TOOL_USAGE_SCHEMA,
    },
    execute: (input, context) => toolUsage(input, context, 'organization'),
  };
}

export function myUsageTool(): LocalTool {
  return {
    readOnly: true,
    def: {
      name: MY_USAGE_TOOL,
      description:
        "This person's own usage of Renkei, the numbers their My usage page shows: tokens by where they were spent (chat, spaces, code, bots, images, documents) and by model, bot runs and failures, tool calls and the tools used most. Use it when they ask how much they have used or what their bots cost. It reads only the person in this chat; nobody else's numbers can be asked for here.",
      inputSchema: { type: 'object', properties: { period: PERIOD_SCHEMA } },
    },
    execute: myUsage,
  };
}

/** For operators (index.ts builds it only for them); found through find_tools. */
export function orgUsageTool(): LocalTool {
  return {
    readOnly: true,
    deferred: true,
    def: {
      name: ORG_USAGE_TOOL,
      description:
        "The whole organization's usage of Renkei, the numbers the Organization usage page shows to operators: tokens by surface and by model, how many people were active, who spent the most, the costliest bots and the tools used most. Counts only — never what any chat or call contained.",
      inputSchema: { type: 'object', properties: { period: PERIOD_SCHEMA } },
    },
    execute: orgUsage,
  };
}
