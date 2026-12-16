/**
 * invariant: what a server lists is data, not code. Its tools come from the
 * person's cached `tools/list` (lib/mcp-servers/remote.ts keeps it fresh), so
 * registration performs no I/O, like every other tool module.
 *
 * why: each tool is named `<slug>__<tool>` and registered under the
 * capability key `mcp-<slug>`, so the org's off switch, a restricted
 * audience and the person's own hide choices all apply per server.
 *
 * security: the handler forwards the call through the delegate as that
 * person. The server's own authorization is the only authorization: Renkei
 * adds none and removes none.
 *
 * why: arguments are not validated here. The server's published JSON
 * Schema is advertised as given and the server validates the call; a
 * schema Renkei could not compile would otherwise hide a tool that works.
 *
 * invariant: a tool is an act unless the server marked it
 * `readOnlyHint: true`, the same conservative reading every connector
 * gets. So a read-only org removes the rest, and a chat asks before
 * running one.
 */

import type { McpServer, StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import {
  McpAuthRequired,
  namespacedToolName,
  type McpAuthMode,
  type McpListedTool,
} from '@renkei/connector-mcp';
import { getServer } from '@renkei/connector-mcp';
import type { MCPToolContext } from '../common';
import { callerFields } from '../common';
import { callRemoteTool, refreshInBackground } from '@/lib/mcp-servers/remote';
import { logger } from '@/lib/logger';
import { isRecord } from '@renkei/guards';

export interface McpServerRegistration {
  id: string;
  slug: string;
  name: string;
  url: string;
  transport: 'streamable_http' | 'sse';
  /**
   * invariant: whose credential a call carries. The delegate decides; here it
   * only words the refusals.
   */
  authMode?: McpAuthMode;
  tools: McpListedTool[];
}

/** invariant: the longest text a single result block may carry back to a model. */
const MAX_TEXT_CHARS = 100_000;

type Args = Record<string, unknown>;

/** why: accepts any object, because the remote server validates. */
export function passthroughSchema(
  jsonSchema: Record<string, unknown>
): StandardSchemaWithJSON<Args> {
  const schema = jsonSchema.type === 'object' ? jsonSchema : { type: 'object' };
  return {
    '~standard': {
      version: 1,
      vendor: 'renkei-remote-mcp',
      validate: (value: unknown) =>
        isRecord(value) ? { value } : { issues: [{ message: 'Arguments must be a JSON object.' }] },
      jsonSchema: { input: () => schema, output: () => schema },
    },
  };
}

function clip(text: string): string {
  return text.length > MAX_TEXT_CHARS
    ? `${text.slice(0, MAX_TEXT_CHARS)}\n… (truncated by Renkei at ${MAX_TEXT_CHARS} characters)`
    : text;
}

export function registeredNames(slug: string, tools: McpListedTool[]): Map<string, McpListedTool> {
  const names = new Map<string, McpListedTool>();
  for (const tool of tools) {
    let name = namespacedToolName(slug, tool.name);
    for (let n = 2; names.has(name); n += 1) {
      const suffix = `_${n}`;
      name = `${namespacedToolName(slug, tool.name).slice(0, 64 - suffix.length)}${suffix}`;
    }
    names.set(name, tool);
  }
  return names;
}

const MAX_RESULT_BLOCKS = 50;

export function registerMcpServerTools(
  server: McpServer,
  context: MCPToolContext,
  entry: McpServerRegistration
): void {
  for (const [name, tool] of registeredNames(entry.slug, entry.tools)) {
    const kind = tool.readOnly ? 'Read' : 'Act';
    server.registerTool(
      name,
      {
        title: `${entry.name} · ${kind} — ${tool.name}`,
        description: `[${entry.name}] ${tool.description || tool.name}`,
        annotations: { readOnlyHint: tool.readOnly },
        inputSchema: passthroughSchema(tool.inputSchema),
      },
      async (args: Args) => {
        const subject = context.subject;
        if (!subject) {
          return {
            content: [{ type: 'text' as const, text: `${entry.name} is not available here.` }],
            isError: true as const,
          };
        }
        try {
          const result = await callRemoteTool(entry, subject, tool.name, args);
          // security: text only, and a bounded number of blocks. An image or audio
          // block from a remote server is unbounded bytes nothing here can read or
          // filter, so it is replaced by a note rather than relayed.
          const content = result.content.slice(0, MAX_RESULT_BLOCKS).map((block) =>
            block.type === 'text' && typeof block.text === 'string'
              ? { type: 'text' as const, text: clip(block.text) }
              : block.type === 'image' || block.type === 'audio'
                ? { type: 'text' as const, text: `[${block.type} content omitted]` }
                : {
                    type: 'text' as const,
                    text: clip(JSON.stringify(block)),
                  }
          );
          return {
            // why: the cast is to the SDK's content union.
            // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
            content: content as { type: 'text'; text: string }[],
            ...(result.isError ? { isError: true as const } : {}),
          };
        } catch (error) {
          if (error instanceof McpAuthRequired) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `Your connection to ${entry.name} has expired or was removed. Reconnect it on the Connectors page in Renkei, then try again.`,
                },
              ],
              isError: true as const,
            };
          }
          // why: a tool the server no longer lists is the usual reason a call fails
          // outright. Refresh so the next turn sees the real list.
          const read = await getServer(entry.id);
          if (read.ok && read.val) refreshInBackground(read.val, subject);
          logger.warn(
            '{caller} called {tool} on the MCP server "{server}", but the call failed; the tool list is being refreshed and the error was returned: {error}',
            {
              component: 'mcp-servers',
              ...callerFields(context),
              server: entry.slug,
              tool: tool.name,
              error: error instanceof Error ? error.message : String(error),
            }
          );
          return {
            content: [
              {
                type: 'text' as const,
                text: `${entry.name} could not run ${tool.name}: ${
                  error instanceof Error ? error.message : 'unknown error'
                }`,
              },
            ],
            isError: true as const,
          };
        }
      }
    );
  }
}
