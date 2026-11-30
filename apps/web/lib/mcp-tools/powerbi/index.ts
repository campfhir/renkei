/**
 * Power BI MCP tools (powerbi_*), over the caller's own grant on the
 * FOURTH Entra app registration ("Renkei Power BI"). Its own connector and
 * capability key, so an org admin can switch it off or limit its audience
 * without touching anyone's Microsoft 365 or Fabric, and a tool whose
 * delegated scope the grant lacks is never registered (powerbiScopeFor in
 * ./scopes.ts).
 *
 * What it covers, all of it read-only: workspaces, reports and their
 * pages, a report's visuals and filters (read out of the report's own
 * file), dashboards and their tiles, installed apps (./content.ts), and
 * semantic models — what one is made of, and DAX queries against it
 * (./models.ts). Nothing is indexed and nothing in Power BI is changed.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { withScopeGate } from '../capability-gate';
import type { MCPToolContext } from '../common';
import { powerbiScopeFor } from './scopes';
import type { PowerBiAuth } from './powerbi-auth';
import { registerContentTools } from './content';
import { registerModelTools } from './models';

export const POWERBI_MCP_CONNECTOR = 'powerbi';

export async function registerPowerBiTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: PowerBiAuth
): Promise<void> {
  const server = withScopeGate(rawServer, context.powerbiScopes, (name) => powerbiScopeFor(name));
  await registerContentTools(server, context, auth);
  await registerModelTools(server, context, auth);
}
