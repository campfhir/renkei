import type { McpServer } from '@modelcontextprotocol/server';
import type { MCPToolContext } from './common';
import { registerJiraTools } from './jira';
import { granularJiraScopes, oauthJiraAuth } from './jira/jira-auth';
import { registerJiraServiceManagementTools } from './jira-service-management';
import { JIRA_ADMIN_API_BASE } from './jira-admin/client';
import { withScopeGate } from './capability-gate';

export type { MCPToolContext };
export { ok, okWithLink, toolError, cacheUserDisplayName } from './common';

/**
 * invariant: two connectors, each behind its own gate: the Jira tools on
 * `server`, the Jira Service Management tools on `jsmServer`.
 */
export async function registerAllTools(
  server: McpServer,
  jsmServer: McpServer,
  context: MCPToolContext
): Promise<void> {
  await registerJiraTools(
    withScopeGate(server, context.grantedScopes, granularJiraScopes),
    context,
    oauthJiraAuth(context)
  );
  // why: JSM/Ops tools run on the second Atlassian app's grant when the caller
  // has connected it, with its own grant, cloud id and scope gates. Without
  // one, they fall back to the main grant (the pre-split single-app shape).
  const jsmContext: MCPToolContext = context.jsmGrant
    ? {
        ...context,
        jiraAuth: context.jsmGrant.auth,
        accountId: context.jsmGrant.accountId,
        cloudId: context.jsmGrant.cloudId,
        // why: the gateway may be pointed at a stand-in (JIRA_ADMIN_API_BASE_URL),
        // as jira-admin/client.ts does, for the browser suite.
        apiBaseUrl: `${JIRA_ADMIN_API_BASE}/${context.jsmGrant.cloudId}`,
        grantedScopes: context.jsmGrant.scopes,
      }
    : context;
  await registerJiraServiceManagementTools(jsmServer, jsmContext);
}
