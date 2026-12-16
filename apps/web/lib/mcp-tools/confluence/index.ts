/**
 * why: split by resource area, as the Jira tool directory is, since the tool
 * count here is comparably large.
 *
 * invariant: a tool whose required scope(s) the caller's grant does not carry
 * is not registered at all. The org may have narrowed the checkboxes, or the
 * user narrowed their own connect. See confluenceScopeFor in ./scopes.ts.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import { withScopeGate } from '../capability-gate';
import type { MCPToolContext } from '../common';
import { confluenceScopeFor } from './scopes';
import type { ConfluenceAuth } from './confluence-auth';
import { registerSpaceTools } from './spaces';
import { registerSearchTools } from './search';
import { registerPageTools } from './pages';
import { registerBlogpostTools } from './blogposts';
import { registerLabelTools } from './labels';
import { registerCommentTools } from './comments';
import { registerTaskTools } from './tasks';
import { registerAttachmentTools } from './attachments';
import { registerDatabaseTools } from './databases';
import { registerWhiteboardTools } from './whiteboards';
import { registerAnalyticsTools } from './analytics';
import { registerWatchTools } from './watches';
import { registerConfluencePreviewLookups } from './preview-lookups';

export const CONFLUENCE_MCP_CONNECTOR = 'atlassian-confluence';

export async function registerConfluenceTools(
  rawServer: McpServer,
  context: MCPToolContext,
  auth: ConfluenceAuth
): Promise<void> {
  const server = withScopeGate(rawServer, context.confluenceScopes, (name) =>
    confluenceScopeFor(name)
  );

  registerConfluencePreviewLookups(context, auth);

  await registerSpaceTools(server, context, auth);
  await registerSearchTools(server, context, auth);
  await registerPageTools(server, context, auth);
  await registerBlogpostTools(server, context, auth);
  await registerLabelTools(server, context, auth);
  await registerCommentTools(server, context, auth);
  await registerTaskTools(server, context, auth);
  await registerAttachmentTools(server, context, auth);
  await registerDatabaseTools(server, context, auth);
  await registerWhiteboardTools(server, context, auth);
  await registerAnalyticsTools(server, context, auth);
  await registerWatchTools(server, context, auth);
}
