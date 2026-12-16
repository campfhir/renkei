/**
 * why: the web-side twin of the worker's resolver
 * (apps/worker/src/handlers/webex-linked-user.ts). The all-spaces opt-in
 * route registers webhooks as the USER: no bot reads anything, so every
 * WebEx capability stands on a personal grant.
 *
 * security: no token is read here (docs/delegate-key-design.md). The
 * delegate says whether the grant exists and what it recorded about the
 * person, and hands back a fetcher that attaches and refreshes the
 * credential itself.
 */

import { WEBEX_USER } from '@renkei/provider-grants';
import { delegateGrants, grantFetch, type AuthedFetch } from '@renkei/delegate-client';
import { getDataStore } from '@renkei/db';
import { logger } from '@/lib/logger';

export interface WebexUserAccess {
  accountId: string;
  /** invariant: `fetch` on this person's WebEx grant; the delegate supplies the credential. */
  auth: AuthedFetch;
  metadata: Record<string, unknown>;
}

export async function resolveWebexUserAccess(subject: string): Promise<WebexUserAccess | null> {
  const described = await delegateGrants().describe({ provider: WEBEX_USER, subject });
  if (!described.ok) return null;
  const accountId = described.val.accountId;
  return {
    accountId,
    auth: grantFetch({ provider: WEBEX_USER, accountId }),
    metadata: { ...described.val.metadata },
  };
}

/**
 * why: the knowledge gate identifies the acting user by their verified
 * email, not their subject; identities is the bridge.
 */
export async function resolveWebexUserAccessByEmail(
  email: string
): Promise<WebexUserAccess | null> {
  const identity = await getDataStore()
    .identities.findByEmail(email.toLowerCase())
    .catch((error: unknown) => {
      logger.error(
        'the identity behind {email} could not be looked up for WebEx access; no WebEx note goes to them: {error}',
        {
          component: 'webex/user-access',
          email,
          error: error instanceof Error ? error.message : String(error),
        }
      );
      return null;
    });
  const subject = identity?.subject ?? null;
  if (!subject) return null;
  return resolveWebexUserAccess(subject);
}
