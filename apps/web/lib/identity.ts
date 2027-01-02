/**
 * The identity spine: OIDC subject → email, and the IdP groups
 * the person carried at their last sign-in.
 *
 * Renkei's own credentials are subject-bound, but every provider gate
 * verifies access by email — WebEx asks "is this email in the room". The
 * spine records that mapping at the only moment it is trustworthy: OIDC
 * sign-in, from the id_token's claims. It is recorded identity, never
 * authorization — gates still verify live with the provider.
 *
 * Groups are the same kind of fact: what the IdP said, when it said it.
 * Connector audience rules (lib/connectors/audience.ts) read them; nothing
 * here decides what a group may see. They are replaced wholesale on every
 * sign-in, so a group the IdP took away is gone with the next session.
 * Nobody is in a group by default: with no groups claim configured, or a
 * token that does not carry it, the person is in none — and a sign-in whose
 * claims could not be read forgets the groups it recorded before.
 *
 * A subject with no recorded email fails closed downstream: the knowledge
 * gate discloses nothing it cannot verify, and verification needs the email.
 */

import { getDataStore, forgetActor } from '@renkei/db';
import { ok, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';

export interface IdentityClaims {
  email: string;
  displayName: string | null;
  /** Raw values of the configured groups claim; empty when there is no claim or the token carried none. */
  idpGroups: string[];
}

/** Bounds on what a token may put in the spine — a claim is not a bulk upload. */
const MAX_GROUPS = 500;
const MAX_GROUP_CHARS = 255;

/**
 * The group values a decoded id_token carries under `claimName`: an array
 * of strings, or one string, deduplicated and bounded. Anything else — a
 * missing claim, an object, numbers — reads as no groups, and the caller
 * decides what that means (fail closed, for audiences).
 */
export function groupValuesFromIdToken(
  decoded: Record<string, unknown>,
  claimName: string
): string[] {
  const raw = decoded[claimName];
  const values = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const seen = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_GROUP_CHARS) continue;
    seen.add(trimmed);
    if (seen.size >= MAX_GROUPS) break;
  }
  return [...seen];
}

/**
 * Entra's groups overage: when a person is in more groups than fit in a
 * token, the claim is omitted and `_claim_names.groups` points at Graph
 * instead. Renkei does not follow that pointer, so the person reads as
 * having no groups — audiences fail closed for them, and the sign-in log
 * says why.
 */
export function hasGroupsOverage(decoded: Record<string, unknown>, claimName: string): boolean {
  const names = decoded._claim_names;
  return (
    decoded[claimName] === undefined &&
    typeof names === 'object' &&
    names !== null &&
    claimName in names
  );
}

/**
 * Pull the identity claims out of a decoded id_token. `email` is the
 * standard claim; Azure AD often carries the address only in
 * `preferred_username`, which is accepted when it looks like one.
 * `groupsClaim` names where the groups live; with none configured (null)
 * the person is in no groups at all. There is no conventional claim to
 * fall back on: a group nobody named is a group nobody is in.
 * A token whose `email_verified` is present and not `true` yields no claims.
 */
export function identityClaimsFromIdToken(
  decoded: Record<string, unknown>,
  groupsClaim: string | null
): IdentityClaims | null {
  // An address the IdP says it has not verified is not an identity: the
  // spine is keyed on it downstream. A token without the claim is taken as is.
  if ('email_verified' in decoded && decoded.email_verified !== true) return null;
  const email =
    typeof decoded.email === 'string' && decoded.email.includes('@')
      ? decoded.email
      : typeof decoded.preferred_username === 'string' && decoded.preferred_username.includes('@')
        ? decoded.preferred_username
        : null;
  if (!email) return null;
  return {
    email: email.toLowerCase(),
    displayName: typeof decoded.name === 'string' ? decoded.name : null,
    idpGroups: groupsClaim === null ? [] : groupValuesFromIdToken(decoded, groupsClaim),
  };
}

/**
 * Forget a subject's groups without touching the rest of their identity:
 * what a sign-in that could not read the person's claims does, so that a
 * membership recorded last time does not outlive the token that proved it.
 * A subject with no row has nothing to forget.
 */
export async function clearIdpGroups(subject: string): Promise<Result<void, 'DB_ERROR'>> {
  const result = await wrapAsync(
    () => getDataStore().identities.clearGroups(subject),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;
  return ok();
}

/** Record (or refresh) who a subject is. Upserted on every sign-in. */
export async function upsertIdentity(
  subject: string,
  claims: IdentityClaims
): Promise<Result<void, 'DB_ERROR'>> {
  const result = await wrapAsync(
    () =>
      getDataStore().identities.upsert({
        subject,
        email: claims.email,
        displayName: claims.displayName,
        idpGroups: claims.idpGroups,
      }),
    'DB_ERROR' as const
  );
  if (!result.ok) return result;
  // The next log line about this person names them as they are now.
  forgetActor(subject);
  return ok();
}

/** The recorded email for a subject, or null when none is on record. */
export async function getIdentityEmail(
  subject: string
): Promise<Result<string | null, 'DB_ERROR'>> {
  const rowResult = await wrapAsync(
    () => getDataStore().identities.get(subject),
    'DB_ERROR' as const
  );
  if (!rowResult.ok) return rowResult;
  return ok(rowResult.val?.email ?? null);
}

/**
 * The groups a subject carried at their last sign-in. An unknown subject
 * has none. Errors are returned, not swallowed: the audience gate must be
 * able to tell "no groups" from "could not read", because the two fail
 * differently.
 */
export async function idpGroupsFor(subject: string): Promise<Result<string[], 'DB_ERROR'>> {
  const row = await wrapAsync(() => getDataStore().identities.get(subject), 'DB_ERROR' as const);
  if (!row.ok) return row;
  return ok(row.val?.idpGroups ?? []);
}

/**
 * Every distinct group value seen at sign-in across the tenant, for the
 * audience picker's suggestions. Optional substring filter, bounded — a
 * suggestion list, not an export.
 */
export async function observedIdpGroups(query = '', limit = 50): Promise<string[]> {
  const rows = await wrapAsync(
    () => getDataStore().identities.distinctGroups(),
    'DB_ERROR' as const
  );
  if (!rows.ok) return [];
  const lowered = query.replace(/[%_]/g, '').toLowerCase();
  return rows.val
    .filter((value) => lowered.length === 0 || value.toLowerCase().includes(lowered))
    .slice(0, limit);
}

export interface TenantPerson {
  subject: string;
  email: string;
  displayName: string | null;
}

/**
 * Everyone who has ever signed into this tenant, for pickers (e.g. the
 * agent sharing modal). Recorded identity only — a colleague who has never
 * signed in has no subject yet and cannot be picked, which is correct: a
 * grant is addressed to a subject. Someone deactivated is left out:
 * nothing is shared with them or handed to them.
 */
export async function listIdentities(): Promise<TenantPerson[]> {
  const store = getDataStore();
  const rows = await wrapAsync(
    () => Promise.all([store.identities.list(), store.identities.deactivatedSubjects()]),
    'DB_ERROR' as const
  );
  if (!rows.ok) return [];
  const [identities, deactivated] = rows.val;
  const gone = new Set(deactivated);
  return identities
    .filter((row) => !gone.has(row.subject))
    .map((row) => ({
      subject: row.subject,
      email: row.email,
      displayName: row.displayName,
    }));
}

/**
 * The recorded identity for a subject, for display: who to show in the nav.
 * Null when the subject has never signed in with claims we could record.
 */
export async function getIdentityDisplay(subject: string): Promise<IdentityClaims | null> {
  const row = await wrapAsync(() => getDataStore().identities.get(subject), 'DB_ERROR' as const);
  if (!row.ok || !row.val) return null;
  return {
    email: row.val.email,
    displayName: row.val.displayName,
    idpGroups: row.val.idpGroups,
  };
}
