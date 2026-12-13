/**
 * Salesforce admin MCP tools (salesforce_admin_*), over the caller's own
 * grant on the organization's admin connector for the org a call acts in
 * (docs/salesforce-connectors-design.md, "The admin connector").
 *
 * Reads describe how the org is built. Nothing here changes an org: changes
 * go through a code space and its CI pipeline (docs/salesforce-ci-design.md).
 * Every tool takes `org` (salesforce_admin_list_orgs names them), and with
 * several orgs connected it must be given.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { withScopeGate } from '../capability-gate';
import type { MCPToolContext } from '../common';
import type { SalesforceAuth } from '../salesforce/salesforce-auth';
import { registerOrgTools } from '../salesforce/orgs';
import { adminOrgField, withOrgSelection } from '../salesforce/org-choice';
import { SALESFORCE_ADMIN_KIND } from '@/lib/salesforce-kinds';
import { salesforceAdminScopeFor } from './scopes';
import { registerAdminReadTools } from './reads';
import { registerAdminLayoutTools } from './layout-tools';
import { registerAdminPermissionTools } from './permissions';
import { registerAdminPicklistTools } from './picklist-tools';
import { registerAdminRecordTypeTools } from './record-type-tools';
import { registerAdminReportTools } from './report-tools';
import { registerAdminGroupTools } from './group-tools';

export const SALESFORCE_ADMIN_MCP_CONNECTOR = SALESFORCE_ADMIN_KIND.key;

export function registerSalesforceAdminTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: SalesforceAuth
): void {
  // Fail closed: no recorded capabilities means no tools, never every tool.
  const server = withOrgSelection(
    withScopeGate(rawServer, context.salesforceAdminScopes ?? [], (name) =>
      salesforceAdminScopeFor(name)
    ),
    'salesforce_admin_list_orgs',
    adminOrgField
  );

  registerOrgTools(server, context, SALESFORCE_ADMIN_KIND, {
    name: 'salesforce_admin_list_orgs',
    prefix: 'salesforce_admin_',
    describe: () => 'read only',
  });

  registerAdminReadTools(server, context, auth);
  registerAdminPicklistTools(server, context, auth);
  registerAdminRecordTypeTools(server, context, auth);
  registerAdminReportTools(server, context, auth);
  registerAdminLayoutTools(server, context, auth);
  registerAdminPermissionTools(server, context, auth);
  registerAdminGroupTools(server, context, auth);
}
