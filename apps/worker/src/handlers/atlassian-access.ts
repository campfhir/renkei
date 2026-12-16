/**
 * security: the worker holds no token (docs/delegate-key-design.md, "Phase 1
 * as built"). The fetcher rides the grant at the delegate, which attaches
 * the credential, refreshes it when due and retries a 401 once.
 *
 * why: the proactive refresh this file used to do is gone for that reason. A
 * sweep still has no user to retry for, but the delegate retries for it.
 *
 * why: throws with operator-readable reasons. A missing grant or an
 * unreachable delegate surfaces on the dead-lettered event's last_error,
 * which is where an operator will look.
 */

import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { readAtlassianMetadata } from '@renkei/provider-grants';

export interface AtlassianAccess {
  auth: AuthedFetch;
  accountId: string;
  /** vendor: every gateway path is /ex/{product}/{cloudId}/… */
  cloudId: string;
  /**
   * why: the site's own address (e.g. https://acme.atlassian.net) is carried so
   * indexed content can record a link a person can open. A cloudId is a
   * routing detail, not somewhere to click.
   */
  siteUrl: string;
}

/**
 * invariant: `provider` is ATLASSIAN for Jira, ATLASSIAN_CONFLUENCE for
 * Confluence. Each app has its own grant rows.
 */
export async function resolveAtlassianAccess(
  accountId: string,
  provider: string
): Promise<AtlassianAccess> {
  const grant = { provider, accountId };
  const described = await delegateGrants().describe(grant);
  if (!described.ok) {
    throw new Error(
      described.err.type === 'NO_GRANT'
        ? `no ${provider} grant for account ${accountId} (disconnected?)`
        : `could not read ${provider} grant for ${accountId}: ${described.err.type}`
    );
  }

  const site = readAtlassianMetadata(described.val.metadata);
  if (!site.cloudId) {
    throw new Error(`${provider} grant for ${accountId} carries no cloud id`);
  }

  return {
    auth: grantFetch(grant),
    accountId,
    cloudId: site.cloudId,
    siteUrl: site.siteUrl,
  };
}
