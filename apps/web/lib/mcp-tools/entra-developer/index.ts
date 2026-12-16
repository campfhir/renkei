/**
 * why: the entra_ tools have their own connector and capability key (the
 * jira-admin/onbase-admin arrangement), so an org admin can switch them off or
 * limit their audience (developers, app owners) without touching anyone's
 * Microsoft 365.
 *
 * security: they run over the caller's own grant on the second Entra app
 * registration ("Renkei Entra Developer"), and a tool whose delegated scope
 * the grant lacks is never registered (entraScopeFor in ./scopes.ts). Secrets
 * and admin consent stay on the portal, one deep link away (./portal.ts).
 * Entra remains the authority: who may create applications and who owns one
 * are checked by Graph on every call.
 *
 * invariant: every write is preview + confirm on the directory_action_preview
 * card.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { withScopeGate } from '../capability-gate';
import type { MCPToolContext } from '../common';
import { entraScopeFor } from './scopes';
import type { EntraAuth } from './entra-auth';
import { registerReadTools } from './applications';
import { registerProvisionTools } from './provision';
import { registerAssignmentTools } from './assignments';
import { registerPermissionTools } from './permissions';

export const ENTRA_DEVELOPER_MCP_CONNECTOR = 'entra-developer';

export async function registerEntraDeveloperTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: EntraAuth
): Promise<void> {
  const server = withScopeGate(rawServer, context.entraDeveloperScopes, (name) =>
    entraScopeFor(name)
  );

  await registerReadTools(server, context, auth);
  await registerProvisionTools(server, context, auth);
  await registerAssignmentTools(server, context, auth);
  await registerPermissionTools(server, context, auth);
}
