/**
 * why: the full Jira/JSM/Confluence MCP tool surfaces deliberately stay in
 * `apps/web/lib/mcp-tools/`. Only what BOTH processes need (the worker's
 * content polling, the web app's ACL verification) lives here, because the
 * worker cannot import from the Next app.
 */

export {
  atlassianFetch,
  listOf,
  rec,
  str,
  ATLASSIAN_API_BASE_URL,
  ATLASSIAN_GATEWAY,
  type AtlassianCall,
  type AtlassianProduct,
  type AtlassianResponse,
} from './client';

export {
  createJiraAccessVerifier,
  createConfluenceAccessVerifier,
  jiraRefId,
  confluenceRefId,
  type AtlassianCredentialLookup,
} from './verifier';

/** invariant: the knowledge_chunks.provider values these verifiers answer for. */
export const JIRA_KNOWLEDGE_PROVIDER = 'jira';
export const CONFLUENCE_KNOWLEDGE_PROVIDER = 'confluence';

export { adfToMarkdown, isEmptyAdf, demoteHeadings, type AdfNode } from './adf';
export { wikiToMarkdown, looksLikeWikiMarkup } from './wiki';
export {
  fieldScreenFor,
  createScreenFor,
  fieldByReference,
  clearFieldScreenCache,
  type EditableField,
  type FieldScreen,
} from './field-screen';
