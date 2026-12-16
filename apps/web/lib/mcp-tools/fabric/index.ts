/**
 * why: the fabric_ tools have their own connector and capability key, so an
 * org admin can switch them off or limit their audience to the data team
 * without touching anyone's Microsoft 365.
 *
 * security: they run over the caller's own grant on the third Entra app
 * registration ("Renkei Microsoft Fabric"), and a tool whose delegated scope
 * the grant lacks is never registered (fabricScopeFor in ./scopes.ts).
 *
 * invariant: nothing here writes to Fabric. Changes are pull requests on a
 * code space (./proposals.ts): items in Fabric's git format, and each
 * environment's workspace in the space's pipeline, deployed when merged by the
 * "Fabric: deploy items" block. Reading a definition is a long-running
 * operation in Fabric, kept as a Fabric operation row that the worker finishes
 * (./definitions.ts).
 *
 * todo: querying data and OneLake files.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { withScopeGate } from '../capability-gate';
import type { MCPToolContext } from '../common';
import { fabricScopeFor } from './scopes';
import type { FabricAuth } from './fabric-auth';
import { registerReadTools } from './reads';
import { registerDefinitionTools } from './definitions';
import { registerProposalTools } from './proposals';

export const FABRIC_MCP_CONNECTOR = 'fabric';

export async function registerFabricTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: FabricAuth
): Promise<void> {
  const server = withScopeGate(rawServer, context.fabricScopes, (name) => fabricScopeFor(name));
  await registerReadTools(server, context, auth);
  await registerDefinitionTools(server, context, auth);
  await registerProposalTools(server, context, auth);
}
