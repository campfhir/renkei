/**
 * why: Jira Administration is its own connector and capability key (the
 * onbase-admin arrangement), over the caller's own grant on the fifth
 * Atlassian app ("Renkei Jira Admin"), so an org admin can switch it off or
 * limit its audience without touching anyone's everyday Jira.
 *
 * invariant: a tool whose classic scope the grant lacks is never registered
 * (jiraAdminScopeFor in ./scopes.ts). Everything here reads: Renkei makes no
 * Jira configuration change itself.
 *
 * vendor: Atlassian's Automation API refuses OAuth apps, so the person saves
 * an API token beside this grant (./automation-client.ts), and the
 * automation tools register only once one is there.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { withScopeGate } from '../capability-gate';
import type { MCPToolContext } from '../common';
import { jiraAdminScopeFor } from './scopes';
import type { JiraAdminAuth } from './jira-admin-auth';
import { registerAccessTools } from './access';
import { registerFieldTools } from './fields';
import { registerSpaceTools } from './spaces';
import { registerPlanTools } from './plans';
import { registerTemplateTools } from './templates';
import { registerScreenTools } from './screens';
import { registerAutomationTools } from './automation-tools';

export const JIRA_ADMIN_MCP_CONNECTOR = 'jira-admin';

export async function registerJiraAdminTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: JiraAdminAuth
): Promise<void> {
  const server = withScopeGate(rawServer, context.jiraAdminScopes, (name) =>
    jiraAdminScopeFor(name)
  );

  await registerAccessTools(server, context, auth);
  await registerFieldTools(server, context, auth);
  await registerSpaceTools(server, context, auth);
  await registerPlanTools(server, context, auth);
  await registerTemplateTools(server, context, auth);
  await registerScreenTools(server, context, auth);
  // vendor: the Automation API refuses OAuth apps, so automation rules take
  // the person's own Atlassian API token, offered once one is saved beside
  // this grant.
  if (context.jiraAdminTokenAvailable === true) {
    await registerAutomationTools(server, context, auth);
  }
}
