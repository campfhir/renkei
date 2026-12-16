/**
 * why: Power BI has its own connector and capability key, on the fourth Entra
 * app registration ("Renkei Power BI"), so an org admin can switch it off or
 * limit its audience without touching anyone's Microsoft 365 or Fabric.
 *
 * invariant: every tool here is read-only: nothing is indexed and nothing in
 * Power BI is changed. A tool whose delegated scope the grant lacks is never
 * registered (powerbiScopeFor in ./scopes.ts).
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
