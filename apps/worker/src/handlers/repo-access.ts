/**
 * invariant: throws on a delegate problem (it surfaces on the dead-lettered
 * event's last_error) and returns null on no grant, which is a skip, not a
 * failure: a retry cannot conjure one. The same shape as zoom-access.ts and
 * atlassian-access.ts.
 *
 * security: the fetcher's credential lives at the delegate, which refreshes
 * it; the worker never sees a token.
 */

import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import {
  readGitHubMetadata,
  readBitbucketMetadata,
  GITHUB,
  ATLASSIAN_BITBUCKET,
} from '@renkei/provider-grants';

export interface RepoSubjectAccess {
  auth: AuthedFetch;
  login: string;
}

async function resolveSubjectAccess(
  subject: string,
  provider: typeof GITHUB | typeof ATLASSIAN_BITBUCKET
): Promise<RepoSubjectAccess | null> {
  const described = await delegateGrants().describe({ provider, subject });
  if (!described.ok) {
    if (described.err.type === 'NO_GRANT') return null;
    throw new Error(
      `could not read ${provider} grant for subject ${subject}: ${described.err.type}`
    );
  }
  const grant = described.val;

  const login =
    provider === GITHUB
      ? readGitHubMetadata(grant.metadata).login
      : readBitbucketMetadata(grant.metadata).username;

  return { auth: grantFetch({ provider, accountId: grant.accountId }), login };
}

export function resolveGitHubSubjectAccess(subject: string): Promise<RepoSubjectAccess | null> {
  return resolveSubjectAccess(subject, GITHUB);
}

export function resolveBitbucketSubjectAccess(subject: string): Promise<RepoSubjectAccess | null> {
  return resolveSubjectAccess(subject, ATLASSIAN_BITBUCKET);
}
