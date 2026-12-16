/**
 * why: the MCP layer resolves access from an MCPToolContext, which a route
 * handler has no reason to fabricate: it has a session subject, not a tool
 * call. This is the same sequence (grant by subject, site identity,
 * fetcher) reachable from an ordinary request.
 *
 * security: no token is read here. The delegate worker holds it
 * (docs/delegate-key-design.md), refreshes it when due and retries a 401
 * behind the fetcher.
 *
 * why: errors come back as a string the caller can show the user verbatim.
 * On the connectors page every failure here has a user action attached
 * (connect it, reconnect it, ask an admin), so a generic 500 would waste
 * the one thing the page is for.
 */

import { readAtlassianMetadata, ATLASSIAN, ATLASSIAN_CONFLUENCE } from '@renkei/provider-grants';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';

export interface AtlassianUserAccess {
  auth: AuthedFetch;
  cloudId: string;
  accountId: string;
}

export type AtlassianUserProvider = typeof ATLASSIAN | typeof ATLASSIAN_CONFLUENCE;

const LABELS: Record<string, string> = {
  [ATLASSIAN]: 'Jira',
  [ATLASSIAN_CONFLUENCE]: 'Confluence',
};

export async function resolveAtlassianUserAccess(
  subject: string,
  provider: AtlassianUserProvider
): Promise<AtlassianUserAccess | string> {
  const label = LABELS[provider] ?? provider;
  const ref = { provider, subject };

  const described = await delegateGrants().describe(ref);
  if (!described.ok) {
    switch (described.err.type) {
      case 'NO_GRANT':
        return `${label} is not connected. Connect it above, then try again.`;
      case 'DELEGATE_UNCONFIGURED':
      case 'DELEGATE_UNREACHABLE':
        return 'The credential service is unavailable; try again shortly.';
      default:
        return `Could not read the ${label} grant.`;
    }
  }

  const site = readAtlassianMetadata(described.val.metadata);
  if (!site.cloudId) return `The ${label} grant is missing its site id; reconnect it above.`;

  return { auth: grantFetch(ref), cloudId: site.cloudId, accountId: described.val.accountId };
}
