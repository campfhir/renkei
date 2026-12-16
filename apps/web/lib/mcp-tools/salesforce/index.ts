/**
 * invariant: nothing here knows any particular org. The tools know the
 * platform and read everything specific to an org from that org at call
 * time (the describe), so the same tools work on standard and custom
 * objects in any org. An organization's own procedures belong in prompt
 * libraries and agents built on these.
 *
 * security: Salesforce's own permissions decide every call; Renkei's
 * capabilities (lib/salesforce-scopes.ts) decide which tools register.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { withScopeGate } from '../capability-gate';
import type { MCPToolContext } from '../common';
import { salesforceScopeFor } from './scopes';
import type { SalesforceAuth } from './salesforce-auth';
import { registerRecordReadTools } from './records';
import { registerApexReadTools } from './apex';
import { registerWriteTools } from './writes';
import { registerBulkTools } from './bulk';
import { registerReportTools } from './reports';
import { registerFileTools } from './files';
import { registerOrgTools } from './orgs';
import { orgField, withOrgSelection } from './org-choice';
import { registerSalesforcePreviewLookups } from './preview-lookups';

export const SALESFORCE_MCP_CONNECTOR = 'salesforce';

export function registerSalesforceTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: SalesforceAuth
): void {
  // security: fail closed. No recorded capabilities means no tools, never
  // every tool (withScopeGate passes everything through for `undefined`).
  const server = withOrgSelection(
    withScopeGate(rawServer, context.salesforceScopes ?? [], (name) => salesforceScopeFor(name)),
    'salesforce_list_orgs',
    orgField
  );

  registerSalesforcePreviewLookups(context, auth);
  registerOrgTools(server, context);
  registerRecordReadTools(server, context, auth);
  registerApexReadTools(server, context, auth);
  registerWriteTools(server, context, auth);
  registerBulkTools(server, context, auth);
  registerReportTools(server, context, auth);
  registerFileTools(server, context, auth);
}
