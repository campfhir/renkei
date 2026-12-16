/**
 * why: the bot's ambient webhook only carries personEmail. The identities
 * table (keyed by tenant+email, see apps/web/lib/identity.ts) says whether the
 * person has a Renkei account at all; a further hop to provider_grants says
 * whether Renkei can act as them against WebEx. The two fail differently. No
 * identity means nudge them to sign in (ambientHandler's job). An identity
 * with no webex-user grant is an account that has not connected WebEx yet:
 * ambient capture still runs, just without the cross-space forwarded-message
 * search.
 *
 * security: the worker holds no token (docs/delegate-key-design.md, "Phase 1
 * as built"). Each resolver hands back the grant's fetcher, and the delegate
 * behind it attaches the credential and refreshes it when due.
 */

import { getDataStore } from '@renkei/db';
import {
  delegateGrants,
  grantFetch,
  type AuthedFetch,
  type GrantRef,
} from '@renkei/delegate-client';
import { WEBEX_USER } from '@renkei/provider-grants';
import { logger } from '../logger';

/**
 * invariant: a DB error is thrown, so the event's retry budget applies; "no
 * row" is the ordinary unregistered case.
 */
export async function hasLinkedIdentity(email: string): Promise<boolean> {
  const identity = await getDataStore().identities.findByEmail(email.toLowerCase());
  return identity !== null;
}

export interface LinkedWebexUserAccess {
  auth: AuthedFetch;
}

/**
 * invariant: null when they have not connected WebEx or their grant cannot be
 * read. Always best-effort: the cross-space search this feeds is an
 * enrichment, never a reason to fail the event.
 */
export async function resolveLinkedWebexUserAccess(
  email: string
): Promise<LinkedWebexUserAccess | null> {
  // why: the same identities to provider_grants hop the knowledge gate uses
  // for Atlassian (apps/web/lib/mcp-tools/knowledge/index.ts). The gates
  // verify by email, grants are keyed by subject, and identities is the
  // bridge.
  let row: { accountId: string } | null;
  try {
    row = await getDataStore().providerGrants.findByHolderEmail(WEBEX_USER, email.toLowerCase());
  } catch (error) {
    logger.warn(
      'the WebEx grant of {email} could not be looked up (database unavailable); the cross-space search was skipped: {error}',
      {
        component: 'webex/forward-context',
        email,
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return null;
  }
  if (!row) {
    logger.debug('{email} has not connected WebEx; the cross-space search was skipped', {
      component: 'webex/forward-context',
      email,
    });
    return null;
  }

  const grant: GrantRef = { provider: WEBEX_USER, accountId: row.accountId };
  const described = await delegateGrants().describe(grant);
  if (!described.ok) {
    logger.warn(
      '{email} has a WebEx grant on file, but it could not be read; the cross-space search was skipped: {error}',
      {
        component: 'webex/forward-context',
        email,
        error: described.err.type,
      }
    );
    return null;
  }

  return { auth: grantFetch(grant) };
}

export interface WebexUserGrantAccess {
  auth: AuthedFetch;
  subject: string;
  /**
   * invariant: the WebEx address the grant recorded, which is how the org bot
   * addresses this person.
   */
  personEmail: string | null;
}

/** invariant: null when the grant has no subject or cannot be read. */
async function resolveWebexUserAccess(ref: GrantRef): Promise<WebexUserGrantAccess | null> {
  const described = await delegateGrants().describe(ref);
  if (!described.ok) return null;
  const grant = described.val;
  if (!grant.subject) return null;
  return {
    auth: grantFetch({ provider: WEBEX_USER, accountId: grant.accountId }),
    subject: grant.subject,
    personEmail: typeof grant.metadata.personEmail === 'string' ? grant.metadata.personEmail : null,
  };
}

/**
 * why: by account id, because the all-spaces webhook handler has to turn a
 * delivery back into whose webhook it is and whose grant to act with.
 */
export function resolveWebexUserAccessByAccount(
  accountId: string
): Promise<WebexUserGrantAccess | null> {
  return resolveWebexUserAccess({ provider: WEBEX_USER, accountId });
}

/**
 * why: by subject, because the reply handler knows the run's owner, not their
 * account id.
 */
export function resolveWebexUserAccessBySubject(
  subject: string
): Promise<WebexUserGrantAccess | null> {
  return resolveWebexUserAccess({ provider: WEBEX_USER, subject });
}
