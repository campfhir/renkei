/**
 * Every powerbi_ tool with what it does, for the org's setup page — read
 * off the registration itself, so the page cannot drift from the tools:
 * registration does no I/O (lib/mcp-tools/registry.ts), and here it runs
 * with every scope granted against a server that only writes names down.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from '@/lib/mcp-tools/common';
import { registerPowerBiTools } from '@/lib/mcp-tools/powerbi';
import type { PowerBiAuth } from '@/lib/mcp-tools/powerbi/powerbi-auth';
import { POWERBI_SCOPE_OPTIONS } from '@/lib/powerbi-scopes';
import { powerbiToolGroup, powerbiToolScopes, shortPowerBiScope } from '@/lib/powerbi-tools';

export interface PowerBiToolListing {
  name: string;
  description: string;
  group: string;
  /** The scopes it asks Microsoft for, by the short names Entra's picker shows. */
  scopes: string[];
}

const NEVER_CALLED: PowerBiAuth = {
  kind: 'oauth',
  resolve: () => Promise.reject(new Error('The tool listing never calls Power BI.')),
};

export async function listPowerBiTools(): Promise<PowerBiToolListing[]> {
  const tools: PowerBiToolListing[] = [];
  const collector = {
    registerTool: (name: string, config: { description?: unknown }) => {
      tools.push({
        name,
        description: typeof config?.description === 'string' ? config.description : '',
        group: powerbiToolGroup(name),
        scopes: powerbiToolScopes(name).map(shortPowerBiScope),
      });
    },
  };
  const everyScope = [
    ...new Set(POWERBI_SCOPE_OPTIONS.flatMap((option) => option.scopes).map(shortPowerBiScope)),
  ];
  // The collector has the one method registration uses, and the context the
  // two fields registration reads; both assertions stay on these lines.
  /* eslint-disable @typescript-eslint/consistent-type-assertions */
  await registerPowerBiTools(
    collector as unknown as McpServer,
    { subject: '', powerbiScopes: everyScope } as MCPToolContext,
    NEVER_CALLED
  );
  /* eslint-enable @typescript-eslint/consistent-type-assertions */
  return tools;
}
