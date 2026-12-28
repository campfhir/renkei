/**
 * find_tools — the model's way to reach the connectors a chat has enabled
 * beyond the core set (tool-surface.ts's `discoverable`), without every one
 * of them being declared on every turn. A keyword search over name,
 * connector and description; matches ride back as ordinary text AND as
 * `_meta.discoveredTools`, which turn-runner.ts reads to add them to the
 * turn's active tool set — callable from the very next model reply, no
 * different from a tool that was offered from the start. A discovery
 * outlives its turn: recallDiscoveredTools reads the chat's history for
 * what earlier turns surfaced and start-turn.ts offers those again, so a
 * tool the model found while planning is still callable, schema and all,
 * when the person answers its follow-up question a turn later.
 *
 * On a model that takes deferred tools (ResolvedLlm.deferTools) the tool
 * list is never grown: every discoverable tool is declared up front,
 * deferred, and a find_tools result surfaces its matches as
 * `tool_reference` blocks (referenceDiscoveries) — a thinking block is
 * signed against the tool list it was made under, so a list that grew
 * between two requests of a chat fails the check on the models that run it.
 *
 * Deliberately not an MCP tool and not backed by embeddings: the catalog is
 * small enough (per chat, at most a few hundred entries) that a plain
 * substring score is fast and legible, and it costs nothing to keep in the
 * request-scoped closure below.
 */

import { z } from 'zod';
import type { LlmMessage, LlmToolDef } from '@renkei/agent-llm';
import type { DiscoverableTool } from './tool-surface';
import { errorResult, textResult, type LocalTool } from './local-tools';

export const FIND_TOOLS_NAME = 'find_tools';

/** Enough to cover a real need without dumping the whole catalog back. */
const MAX_MATCHES = 12;

/**
 * One matched tool as find_tools lists it, and the line's inverse. The
 * result is text on the transcript, so a later turn recovers the names
 * from that text (recallDiscoveredTools); keeping the two together is
 * what makes that recovery reliable.
 */
function matchLine(tool: LlmToolDef): string {
  return `- ${tool.name}: ${tool.description}`;
}
const MATCH_LINE = /^- ([^\s:]+):/gm;

function connectorSummaryOf(discoverable: DiscoverableTool[]): string {
  const counts = new Map<string, number>();
  for (const entry of discoverable) {
    const label =
      entry.label ?? (entry.server ? `${entry.server.name} (MCP server)` : entry.connector);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([connector, count]) => `${connector} (${count})`)
    .join(', ');
}

function scoreOf(haystack: string, terms: string[]): number {
  let score = 0;
  for (const term of terms) {
    if (term.length > 0 && haystack.includes(term)) score += 1;
  }
  return score;
}

const jsonObjectSchema = z.record(z.string(), z.unknown());

/** A plain object view of an unknown value, or null — validated by zod, no type assertion needed. */
function rec(value: unknown): Record<string, unknown> | null {
  const result = jsonObjectSchema.safeParse(value);
  return result.success ? result.data : null;
}

/** A JSON Schema node's type(s) as a short label — "number|string", "array", "any". */
function jsonSchemaTypeLabel(schema: Record<string, unknown>): string {
  if (Array.isArray(schema.type)) {
    return schema.type.filter((entry): entry is string => typeof entry === 'string').join('|');
  }
  if (typeof schema.type === 'string') return schema.type;
  const variants = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(variants)) {
    const labels = variants
      .map(rec)
      .filter((entry): entry is Record<string, unknown> => entry !== null)
      .map(jsonSchemaTypeLabel)
      .filter(Boolean);
    return [...new Set(labels)].join('|') || 'any';
  }
  if (Array.isArray(schema.enum)) return 'enum';
  return 'any';
}

function summarizeProperty(
  name: string,
  schema: Record<string, unknown>,
  required: boolean
): string {
  const type = jsonSchemaTypeLabel(schema);
  const items = type === 'array' ? rec(schema.items) : null;
  const typeLabel = items ? `${jsonSchemaTypeLabel(items)}[]` : type;
  const description = typeof schema.description === 'string' ? schema.description : '';
  return (
    `${name} (${typeLabel}${required ? '' : ', optional'})` +
    (description ? `: ${description}` : '')
  );
}

/**
 * A one-line parameter listing for a tool's JSON Schema — so a model that
 * just discovered a tool through find_tools sees its shape (name, type,
 * required-ness, description) right in the search result text, not only
 * through whatever native tool-calling schema the provider surfaces once
 * the tool joins the active set. Empty for a tool with no properties.
 */
function summarizeInputSchema(schema: Record<string, unknown>): string {
  const properties = rec(schema.properties);
  if (!properties) return '';
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((entry): entry is string => typeof entry === 'string')
      : []
  );
  return Object.entries(properties)
    .map(([name, propertySchema]) => [name, rec(propertySchema)] as const)
    .filter((entry): entry is [string, Record<string, unknown>] => entry[1] !== null)
    .map(([name, propertySchema]) => summarizeProperty(name, propertySchema, required.has(name)))
    .join('; ');
}

/** What find_tools says when the chat has no connectors beyond its core tools. */
const NOTHING_TO_FIND =
  'No connectors beyond the tools already offered are enabled on this chat. Call ' +
  'chat_unavailable_tools for what the person has connected and this chat has switched off, ' +
  'and what they could connect; chat_offer_connectors then offers it to them in a card.';

/** What find_tools says when the tool service did not answer this turn. */
const UNAVAILABLE =
  'The connector tools could not be loaded for this turn (the tool service did not respond), so nothing can be found right now. Tell the person this is a temporary fault, not that the connectors are missing, and suggest sending the message again.';

/**
 * `find_tools`, or null when the chat has nothing beyond its core tools —
 * offering a search over an empty catalog would otherwise be a dead end.
 * `alwaysOffer` keeps it on regardless: a model asked about its tools should
 * find the tool and be told what is enabled, not report it missing (an
 * ordinary chat starts with only the core connectors, all offered up front).
 */
export function findToolsTool(
  discoverable: DiscoverableTool[],
  options: { alwaysOffer?: boolean; unavailable?: boolean } = {}
): LocalTool | null {
  if (discoverable.length === 0 && !options.alwaysOffer) return null;
  const summary = connectorSummaryOf(discoverable);

  return {
    readOnly: true,
    def: {
      name: FIND_TOOLS_NAME,
      description: summary
        ? 'Search for tools that exist for this chat but are not offered up front — ' +
          `${summary}. Call with a short query describing what you need to do (e.g. "create a ` +
          'jira issue", "search sharepoint files", or just a connector name), and matching tools ' +
          'become callable for the rest of this chat.'
        : 'Search for tools from connectors enabled on this chat but not offered up front. ' +
          `Right now there are none: ${NOTHING_TO_FIND}`,
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What you need to do, or a connector name.' },
        },
        required: ['query'],
      },
    },
    async execute(input) {
      const query = typeof input.query === 'string' ? input.query.trim() : '';
      if (!query) return errorResult('Give a query describing what you need, or a connector name.');
      if (options.unavailable) return errorResult(UNAVAILABLE);
      if (discoverable.length === 0) return errorResult(NOTHING_TO_FIND);
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      const all = discoverable
        .map((entry) => ({
          entry,
          score: scoreOf(
            // A remote MCP server is found by its name and by what its admin
            // said it is for, as well as by its tools' own words.
            (
              `${entry.connector} ${entry.label ?? ''} ${entry.def.name} ${entry.def.description} ` +
              `${entry.server?.name ?? ''} ${entry.server?.context ?? ''}`
            ).toLowerCase(),
            terms
          ),
        }))
        .filter((row) => row.score > 0)
        .sort((a, b) => b.score - a.score || a.entry.def.name.localeCompare(b.entry.def.name));
      // Past the cap, the rest are NAMED, not dropped. A broad query
      // ("sharepoint list") can match more tools than fit, and a cut that
      // fell silently left the model sure a tool did not exist — it offered
      // to delete and re-add 26 list rows because the update tool sorted
      // past the cut. Names alone are cheap; a search by one makes it callable.
      const overflow = all.slice(MAX_MATCHES).map((row) => row.entry.def.name);
      const scored = all.slice(0, MAX_MATCHES);
      if (scored.length === 0) {
        return errorResult(
          `No tools matched "${query}". Enabled connectors: ${summary}. Try different words, or search by connector name; chat_unavailable_tools lists connectors that are switched off here or not connected.`
        );
      }
      const matches: LlmToolDef[] = scored.map((row) => row.entry.def);
      // What an admin wrote about each matched server, once per server, so
      // the model knows what the server is for before it picks a tool.
      const aboutServers = [
        ...new Map(
          scored.flatMap((row) =>
            row.entry.server?.context ? [[row.entry.connector, row.entry.server] as const] : []
          )
        ).values(),
      ]
        .map((server) => `About ${server.name}: ${server.context}`)
        .join('\n');
      return textResult(
        (aboutServers ? `${aboutServers}\n\n` : '') +
          `Found ${matches.length} tool(s), now callable:\n` +
          matches
            .map((tool) => {
              const params = summarizeInputSchema(tool.inputSchema);
              return matchLine(tool) + (params ? `\n  Parameters: ${params}` : '');
            })
            .join('\n') +
          (overflow.length > 0
            ? `\n\n${overflow.length} more tool(s) matched but are not callable yet — search for ` +
              `one by its exact name to use it: ${overflow.join(', ')}.`
            : ''),
        { discoveredTools: matches }
      );
    },
  };
}

/**
 * The messages with each find_tools result marked with the tools it listed
 * (`toolReferences`), for a request to a model that takes deferred tools.
 * Derived from the result's text each time a request is built, so a chat
 * stored before references existed replays the same way as one made today,
 * and nothing about it is stored. Only names in `discoverable` count — the
 * text is never taken on trust. Messages without a find_tools result come
 * back as they are.
 */
export function referenceDiscoveries(
  messages: readonly LlmMessage[],
  discoverable: readonly LlmToolDef[]
): LlmMessage[] {
  const known = new Set(discoverable.map((tool) => tool.name));
  const searches = new Set<string>();
  return messages.map((message) => {
    let changed = false;
    const content = message.content.map((block) => {
      if (block.type === 'tool_use' && block.name === FIND_TOOLS_NAME) {
        searches.add(block.id);
        return block;
      }
      if (block.type !== 'tool_result' || !searches.has(block.toolUseId)) return block;
      const names = [
        ...new Set(
          [...block.content.matchAll(MATCH_LINE)]
            .map((match) => match[1])
            .filter((name) => known.has(name))
        ),
      ];
      if (names.length === 0) return block;
      changed = true;
      return { ...block, toolReferences: names };
    });
    return changed ? { ...message, content } : message;
  });
}

/**
 * The discoverable tools this chat already surfaced on an earlier turn:
 * every one the model has called by name, and every one a find_tools
 * result listed — read back from the transcript, so nothing is stored
 * for it. Offered again from the start of the next turn.
 *
 * Without this a discovery lasted one turn. The model, remembering the
 * tool from the turn before, would still call it — and with its schema
 * gone from the request it guessed the argument types, sending an array
 * as its JSON text, a number as a numeric string. Names are matched
 * against `discoverable`, never taken on trust from the text.
 */
export function recallDiscoveredTools(
  history: LlmMessage[],
  discoverable: DiscoverableTool[]
): LlmToolDef[] {
  if (discoverable.length === 0) return [];
  const known = new Set(discoverable.map((entry) => entry.def.name));
  const searches = new Set<string>();
  const recalled = new Set<string>();
  for (const message of history) {
    for (const block of message.content) {
      if (block.type === 'tool_use') {
        if (block.name === FIND_TOOLS_NAME) searches.add(block.id);
        else if (known.has(block.name)) recalled.add(block.name);
      } else if (block.type === 'tool_result' && searches.has(block.toolUseId)) {
        for (const match of block.content.matchAll(MATCH_LINE)) {
          if (known.has(match[1])) recalled.add(match[1]);
        }
      }
    }
  }
  return discoverable.filter((entry) => recalled.has(entry.def.name)).map((entry) => entry.def);
}
