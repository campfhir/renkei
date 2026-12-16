/**
 * vendor: Zoom silently drops a scope missing from the organization's
 * Marketplace app, and the only other symptom is tools quietly not registering.
 *
 * why: the fix is the admin's (add the scope to the app), so the admin's
 * connector page says so. The person who connected is not shown it.
 */

import { getDataStore } from '@renkei/db';

/** invariant: a grant with no recorded granted scopes claims no drift. */
export interface ScopedGrant {
  subject: string | null;
  requestedScopes: readonly string[] | null;
  grantedScopes: readonly string[] | null;
}

export interface MissingScopes {
  /** invariant: the scopes asked for and not granted, across everyone, sorted. */
  scopes: string[];
  /** invariant: how many people hold a grant missing one. */
  people: number;
}

/** invariant: null when nothing is missing. */
export function missingScopesAcross(grants: readonly ScopedGrant[]): MissingScopes | null {
  const scopes = new Set<string>();
  const people = new Set<string>();
  for (const grant of grants) {
    const granted = grant.grantedScopes;
    if (!granted) continue;
    const missing = (grant.requestedScopes ?? []).filter((scope) => !granted.includes(scope));
    if (missing.length === 0) continue;
    for (const scope of missing) scopes.add(scope);
    people.add(grant.subject ?? '');
  }
  return scopes.size === 0 ? null : { scopes: [...scopes].sort(), people: people.size };
}

/** why: enough for any organization's Zoom. */
const GRANT_LIMIT = 5000;

export async function missingScopesFor(provider: string): Promise<MissingScopes | null> {
  const grants = await getDataStore().providerGrants.listWithMetadata(
    provider,
    {},
    { limit: GRANT_LIMIT }
  );
  return missingScopesAcross(grants);
}
