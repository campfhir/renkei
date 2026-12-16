/**
 * security: an MCP bearer token carries the caller's renkei roles
 * (`context.roles`), captured from their browser session when the token
 * was issued, the same source `apps/web/app/api/logs/route.ts` reads. A
 * token with no roles (issued before roles were carried, or never through
 * the browser authorize step, e.g. an 'agent' token) is treated as holding
 * none, the fail-closed default `hasRole` (`lib/session.ts`) uses: no
 * ROLE_OPERATOR means the self-scoped branch, never organization-wide.
 *
 * security: `renkei-operator` gets the web page's operator branch: every
 * account's activity, with no Jira grant of their own required. Everyone
 * else gets the non-operator branch: their own Jira-linked account's
 * activity (`apps/web/app/(app)/logs/actions.ts`). That is the safer
 * default for a surface whose output can reach a third-party model: log
 * rows can carry secure()-marked request/response bodies (failed-call
 * payloads), and this tool never renders those back for either branch,
 * even when LOG_ENCRYPTION_KEY would let it decrypt them (ALLOWED_META).
 *
 * why: two optional ways to filter, ANDed when both are given. `filter` is
 * a structured condition tree for real AND/OR structure, validated by its
 * own Zod schema (recursive via z.lazy; the JSON Schema survives the SDK's
 * tools/list conversion), where the string grammar is something a model
 * has to get exactly right on the first try. `query` is the bored-logs
 * string grammar, parsed with the package's own `parseLogQueryExpr`, not
 * the wrapper in `@/lib/log-query`: that one silently drops a malformed
 * query, fine for a person editing a search box live, wrong for a model
 * that needs to know why zero rows came back.
 *
 * security: both compile to the same `FilterExpr` tree, and
 * `buildEnforcedLogQuery` scrubs the restricted keys
 * (tenantId/accountId/userId) from it whichever surface produced it. A
 * structured `filter: {key: "accountId", ...}` is stripped exactly like a
 * string `accountId:'x'`.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  parseLogQueryExpr,
  type FilterExpr,
  type LogQueryToken,
  type LogRow,
} from '@campfhir/bored-logs';
import { getDataStore } from '@renkei/db';
import { buildLogQueryOptions } from '@/lib/log-query';
import { resolveLogCipher } from '@/lib/log-encryption';
import { ROLE_OPERATOR } from '@/lib/access';
import type { MCPToolContext } from '../common';

export const LOGS_CONNECTOR = 'logs';

const LOG_LEVEL_VALUES = ['debug', 'info', 'warn', 'error', 'critical'] as const;
/**
 * invariant: the same default as the web Logs page
 * (apps/web/app/(app)/logs/window.ts).
 */
const DEFAULT_LEVELS = ['warn', 'error', 'critical'];
const DEFAULT_WINDOW_DAYS = 7;
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 20;

/**
 * security: an allowlist, not a blocklist, so an attribute some future call
 * site starts logging is excluded by default rather than surfacing until
 * someone notices. It leaves out `requestBody`/`responseBody`/`tokenClaims`
 * (the secure()-marked payloads the web viewer decrypts for a human
 * operator) and the scoping keys (`tenantId`/`accountId`/`subject`/
 * `displayName`), which "this is your own activity" already implies.
 */
const ALLOWED_META = ['component', 'tool', 'url', 'method', 'status', 'reason', 'action'];

/**
 * why: operator (organization-wide) branch only. A result there can span
 * every account in the organization, and without these an operator could
 * not tell whose activity a row was.
 */
const OPERATOR_EXTRA_META = ['subject', 'accountId', 'displayName'];

const FILTER_OPS = [
  'contains',
  'notContains',
  'eq',
  'notEq',
  'gt',
  'gte',
  'lt',
  'lte',
  'isNull',
  'isNotNull',
] as const;
type FilterOp = (typeof FILTER_OPS)[number];

const FILTER_OP_HELP =
  'contains/notContains: substring match. eq/notEq: exact match. gt/gte/lt/lte: numeric or ' +
  "chronological comparison (by the value's shape). isNull/isNotNull: the attribute is, or " +
  'is not, the null literal.';

interface FilterLeaf {
  key: string;
  op: FilterOp;
  value?: string | number | boolean;
}

type FilterNode = FilterLeaf | { and: FilterNode[] } | { or: FilterNode[] };

const filterLeafSchema = z
  .object({
    key: z
      .string()
      .min(1)
      .describe(
        'Attribute name: a plain key like "status" or "component", or a dotted/bracketed ' +
          'path like "session.id" or "items[*].sku".'
      ),
    op: z.enum(FILTER_OPS).describe(FILTER_OP_HELP),
    value: z
      .union([z.string(), z.number(), z.boolean()])
      .optional()
      .describe('Required for every op except isNull/isNotNull, which must omit it.'),
  })
  .refine(
    (leaf) =>
      leaf.op === 'isNull' || leaf.op === 'isNotNull'
        ? leaf.value === undefined
        : leaf.value !== undefined,
    { message: 'value is required for every op except isNull/isNotNull, which must omit it.' }
  );

const filterNodeSchema: z.ZodType<FilterNode> = z.lazy(() =>
  z.union([
    filterLeafSchema,
    z.object({ and: z.array(filterNodeSchema).min(1) }).describe('Every one of these must match.'),
    z
      .object({ or: z.array(filterNodeSchema).min(1) })
      .describe('At least one of these must match.'),
  ])
);

const QUERY_SYNTAX_HELP =
  'Filter-string grammar (for one or two quick conditions — prefer "filter" once there is real ' +
  'AND/OR structure to get right):\n' +
  '  key:\'value\'    substring match (key:"value" also works)\n' +
  "  key:='value'   exact match          key:!='value'   not equal\n" +
  "  key:>'value'   greater than         key:>='value'   greater or equal\n" +
  "  key:<'value'   less than            key:<='value'   less or equal\n" +
  "  key:!'value'   does NOT contain\n" +
  "  bare text      matches the message, same as message:'text'\n" +
  '  combine with a space or && (AND), || (OR — binds tighter than AND), and ( ) grouping\n' +
  "  there is no NOT/AND/OR keyword: negate a condition with key:!'value' or key:!='value'\n" +
  "  level and message are the entry's own columns; component, tool, status, … are attributes\n" +
  '  e.g. "status:>=\'500\' && component:\'jira/fetch\'", "level:error || level:critical", or\n' +
  '  "component:!\'approval-sweep\'" to leave out one noisy component';

/**
 * why: plain names a caller reaches for, mapped to the column keys the
 * query engine reads. Without this, `level:error` looks for a `level`
 * attribute, which no row carries, and matches nothing.
 */
const COLUMN_KEYS: Record<string, string> = {
  level: '$level',
  message: '$message',
  msg: '$message',
  timestamp: '$timestamp',
};

function withColumnKeys(node: FilterExpr): FilterExpr {
  if (node.type !== 'filter') return { type: node.type, nodes: node.nodes.map(withColumnKeys) };
  const column = COLUMN_KEYS[node.filter.key];
  return column ? { type: 'filter', filter: { ...node.filter, key: column } } : node;
}

/**
 * vendor: a bare NOT/AND/OR in a query string parses as message text to
 * match, so "NOT approval-sweep" silently asks for messages containing
 * "NOT".
 *
 * why: found so the caller is told rather than handed an empty result.
 */
function strayKeyword(node: FilterExpr): string | null {
  if (node.type === 'filter') {
    const { key, value } = node.filter;
    return key === '$message' && /^(NOT|AND|OR)$/.test(value) ? value : null;
  }
  for (const child of node.nodes) {
    const found = strayKeyword(child);
    if (found) return found;
  }
  return null;
}

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] };
}

function errText(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true as const };
}

function defaultStart(): string {
  const d = new Date();
  d.setDate(d.getDate() - DEFAULT_WINDOW_DAYS);
  return d.toISOString();
}

function formatRow(row: LogRow, isOperator: boolean): string {
  const at = row.timestamp ? new Date(row.timestamp).toISOString() : 'unknown time';
  const allowedKeys = isOperator ? [...ALLOWED_META, ...OPERATOR_EXTRA_META] : ALLOWED_META;
  const extras = allowedKeys
    .map((key) => {
      const value = row.meta ? row.meta[key] : undefined;
      return value === undefined ? null : `${key}=${String(value)}`;
    })
    .filter((entry): entry is string => entry !== null)
    .join(' ');
  return `[${row.level}] ${at} — ${row.message}${extras ? `\n  ${extras}` : ''}`;
}

function tokenForLeaf(leaf: FilterLeaf): LogQueryToken {
  const value = leaf.value === undefined ? '' : String(leaf.value);
  switch (leaf.op) {
    case 'contains':
      return { key: leaf.key, operator: 'contains', value };
    case 'notContains':
      return { key: leaf.key, operator: 'contains', value, negated: true };
    case 'eq':
      return { key: leaf.key, operator: '=', value };
    case 'notEq':
      return { key: leaf.key, operator: '=', value, negated: true };
    case 'gt':
      return { key: leaf.key, operator: '>', value };
    case 'gte':
      return { key: leaf.key, operator: '>=', value };
    case 'lt':
      return { key: leaf.key, operator: '<', value };
    case 'lte':
      return { key: leaf.key, operator: '<=', value };
    case 'isNull':
      return { key: leaf.key, operator: '=', value: 'null', nullValue: true };
    case 'isNotNull':
      return { key: leaf.key, operator: '=', value: 'null', nullValue: true, negated: true };
  }
}

function toFilterExpr(node: FilterNode): FilterExpr {
  if ('and' in node) return { type: 'and', nodes: node.and.map(toFilterExpr) };
  if ('or' in node) return { type: 'or', nodes: node.or.map(toFilterExpr) };
  return { type: 'filter', filter: tokenForLeaf(node) };
}

function withColumnKeysOrNull(node: FilterExpr | null): FilterExpr | null {
  return node ? withColumnKeys(node) : null;
}

function combineExprs(...exprs: Array<FilterExpr | null>): FilterExpr | null {
  const present = exprs.filter((expr): expr is FilterExpr => expr !== null);
  if (present.length === 0) return null;
  if (present.length === 1) return present[0];
  return { type: 'and', nodes: present };
}

export function registerLogTools(server: McpServer, context: MCPToolContext): void {
  server.registerTool(
    'log_search',
    {
      title: 'Logs · Read — Search your activity log',
      description:
        "Search Renkei's own activity log for entries about API calls, request failures, and " +
        'the like. Self-scoped to YOUR OWN Jira-linked account by default, the same view a ' +
        'non-admin gets on the web Logs page. Callers holding the renkei-operator role get ' +
        "the web page's operator view instead — every account's activity across the organization, " +
        'no Jira grant of your own required.\n\n' +
        'Filter with "filter" (structured, recommended for AND/OR), "query" (a short string ' +
        'grammar), or both — they combine with AND. ' +
        QUERY_SYNTAX_HELP,
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        filter: filterNodeSchema
          .optional()
          .describe(
            'A structured condition tree. Example: {"and":[{"key":"status","op":"gte",' +
              '"value":500},{"key":"component","op":"eq","value":"jira/fetch"}]}'
          ),
        query: z
          .string()
          .optional()
          .describe('A filter-string expression — see the tool description for the grammar.'),
        levels: z
          .array(z.enum(LOG_LEVEL_VALUES))
          .optional()
          .describe('Only these levels (default: warn, error, critical)'),
        start: z
          .string()
          .optional()
          .describe(`ISO-8601 lower bound (default: last ${DEFAULT_WINDOW_DAYS} days)`),
        end: z.string().optional().describe('ISO-8601 upper bound (default: now)'),
        sort: z.enum(['asc', 'desc']).optional().describe('Default desc (newest first)'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(`Max rows (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT})`),
      }),
    },
    async (args: Record<string, unknown>) => {
      if (!context.subject) {
        return errText('This caller has no recorded identity, so it has no activity to look up.');
      }

      // security: undefined or empty roles fail closed to the non-operator
      // branch. The module comment says what can leave roles unset.
      const isOperator = (context.roles ?? []).includes(ROLE_OPERATOR);

      // security: operators search the whole organization. Everyone else stays
      // scoped to the account backing their own Jira grant and to the lines
      // tagged with their own subject, same as the web page's non-admin branch.
      let owner: { accountId?: string; subject?: string } | undefined;
      if (!isOperator) {
        owner = { accountId: context.accountId, subject: context.subject };
        if (!owner.accountId && !owner.subject) {
          return errText(
            'No signed-in identity on this request — MCP log access is scoped to your own ' +
              'activity, the same as a non-admin sees on the Logs page.'
          );
        }
      }

      // why: re-validated with the schema the SDK already ran, rather than
      // asserted. That gives a typed FilterNode with no `as` cast, and stays
      // correct if a caller of registerLogTools skips SDK validation (the test
      // suite does exactly that).
      let filterExpr: FilterExpr | null = null;
      if (args.filter !== undefined) {
        const parsedFilter = filterNodeSchema.safeParse(args.filter);
        if (!parsedFilter.success) {
          return errText(
            `Invalid "filter": ${parsedFilter.error.issues[0]?.message ?? 'malformed filter tree'}`
          );
        }
        filterExpr = toFilterExpr(parsedFilter.data);
      }

      let queryExpr: FilterExpr | null = null;
      if (typeof args.query === 'string' && args.query.trim()) {
        const parsedQuery = parseLogQueryExpr(args.query);
        if (!parsedQuery.ok) {
          return errText(
            `Could not parse "query": ${parsedQuery.err.toString()}\n\n${QUERY_SYNTAX_HELP}`
          );
        }
        const keyword = parsedQuery.val ? strayKeyword(parsedQuery.val) : null;
        if (keyword) {
          return errText(
            `"${keyword}" is not an operator in "query" — it would be matched as message text. ` +
              `Negate a condition with key:!'value' instead (e.g. component:!'approval-sweep').` +
              `\n\n${QUERY_SYNTAX_HELP}`
          );
        }
        queryExpr = parsedQuery.val;
      }

      const cipherResult = resolveLogCipher();
      const cipher = cipherResult.state === 'on' ? cipherResult.cipher : undefined;

      const requestedLevels = Array.isArray(args.levels)
        ? args.levels.filter((level): level is string => typeof level === 'string')
        : [];
      const levels = requestedLevels.length > 0 ? requestedLevels : DEFAULT_LEVELS;
      const limit =
        typeof args.limit === 'number'
          ? Math.min(Math.max(Math.trunc(args.limit), 1), MAX_LIMIT)
          : DEFAULT_LIMIT;
      const sort = args.sort === 'asc' ? 'asc' : 'desc';
      const start = typeof args.start === 'string' ? args.start : defaultStart();
      const end = typeof args.end === 'string' ? args.end : undefined;

      let rows: LogRow[];
      try {
        rows = await getDataStore().activityLogs.search(
          buildLogQueryOptions(withColumnKeysOrNull(combineExprs(filterExpr, queryExpr)), owner, {
            levels,
            start,
            end,
            sort,
            limit,
          }),
          cipher ? { encrypt: cipher.encrypt, decrypt: cipher.decrypt } : undefined
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        return errText(`Failed to query logs: ${message || 'unknown error'}`);
      }

      const scopeLabel = isOperator ? 'organization-wide' : 'your own activity only';
      if (rows.length === 0) {
        return textResult(`No log entries match (${scopeLabel}).`);
      }

      const order = sort === 'asc' ? 'oldest first' : 'newest first';
      const lines = [
        `${rows.length} log entr${rows.length === 1 ? 'y' : 'ies'} (${scopeLabel}), ${order}:`,
      ];
      for (const row of rows) lines.push('', formatRow(row, isOperator));
      if (rows.length === limit) {
        const last = rows[rows.length - 1]?.timestamp;
        const edge = last ? new Date(last).toISOString() : null;
        lines.push(
          '',
          `Showing the first ${limit}; there may be more in this window.` +
            (edge
              ? ` For the next page, repeat the call with ${sort === 'asc' ? 'start' : 'end'} ` +
                `set to ${edge}.`
              : '') +
            " To drop a noisy source, add e.g. component:!'<name>' to the query."
        );
      }
      return textResult(lines.join('\n'));
    }
  );
}
