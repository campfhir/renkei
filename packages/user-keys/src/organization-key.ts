/**
 * The organization's key: one data key that is nobody's in particular,
 * for what an admin sets up for everybody — a service account's sign-in,
 * and what a bot the organization owns writes.
 *
 * It lives in the key store like any resource's key (resource-keys.ts),
 * as the single row of kind `organization`, and is wrapped once for each
 * admin under that admin's AUTOMATION key. That choice is the whole
 * design:
 *
 *   - any admin opens it. The delegate holds an admin's automation key
 *     while they are signed in and for their background window after
 *     (30 days unless they chose less), so the key opens for as long as
 *     one admin has been in the app that recently. `openOrganizationKey`
 *     tries the holders in turn and takes the first whose key it holds;
 *   - a new admin gets it without anyone handing it over: at their
 *     sign-in the key is opened through an admin who already holds it and
 *     wrapped for them (`joinOrganizationKey`). When nobody who holds it
 *     is delegated just then, they are `waiting` and their next sign-in
 *     tries again;
 *   - an admin who is no longer one loses their wrapping at their next
 *     sign-in (`leaveOrganizationKey`), and with a shredded key at once.
 *
 * When no admin's key is held, nothing opens: NEEDS_ADMIN, which a caller
 * shows as "paused until an admin signs in", the way a person's own bots
 * pause for their owner.
 *
 * The key never leaves the delegate. It is not one of the kinds
 * `resource-key/open` answers, and a value under it (`oenc1:`) is opened
 * and sealed here, as a person's own values are (user-sealed.ts).
 *
 * WHO is an admin is not decided here: the web app knows the roles a
 * session carries and tells the delegate to join or leave.
 */

import { getDataStore, type ResourceKeyWrappingRecord } from '@renkei/db';
import { decrypt, encrypt, generateDataKey, unwrapKey, wrapKey } from '@renkei/crypto';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { getKeyRing, type KeyError, type KeyRing } from './keyring';

/** The key store's kind for the one organization key. */
const KIND = 'organization';
/** The row's resource id: there is one organization, so one fixed id and no table behind it. */
export const ORGANIZATION_KEY_RESOURCE_ID = '00000000-0000-4000-8000-00000000c0de';

/** What a value sealed under the organization key starts with. */
export const ORGANIZATION_ENVELOPE_PREFIX = 'oenc1:';

/**
 * What stands where a person's subject would for something the
 * organization holds: every service account's grant is held by `org:accounts`.
 * No identity provider issues such a subject, and the sign-in callback
 * refuses one that claims to, so nobody can sign in as the organization.
 */
export const ORGANIZATION_SUBJECT_PREFIX = 'org:';

export function isOrganizationSubject(subject: string): boolean {
  return subject.startsWith(ORGANIZATION_SUBJECT_PREFIX);
}

export type OrganizationKeyError =
  /** Nobody has set anything up yet: there is no organization key. */
  | 'NO_KEY'
  /** There is a key, and the delegate holds no admin's key to open it with. */
  | 'NEEDS_ADMIN';

/** The key opened, and the admin whose key opened it. */
export interface OpenedOrganizationKey {
  id: string;
  key: Buffer;
  openedBy: string;
}

/**
 * How a sign-in left an admin: `created` the key (the first admin),
 * already `held` it, `joined` through another admin's key, or is
 * `waiting` because no admin who holds it is delegated right now.
 */
export type JoinOutcome = 'created' | 'held' | 'joined' | 'waiting';

export type JoinError = Exclude<KeyError, 'NO_USER_KEY'>;

type Wrapping = ResourceKeyWrappingRecord;

async function wrappingsOf(keyId: string): Promise<Wrapping[]> {
  const rows = await getDataStore().resourceKeys.wrappings([keyId]);
  return rows.filter((row) => row.holderKind === 'automation');
}

function openWith(rows: Wrapping[], ring: KeyRing): Buffer | null {
  for (const row of rows) {
    if (row.holder !== ring.subject) continue;
    const key = unwrapKey(row.wrappedKey, ring.automationKey);
    if (key.ok) return key.val;
  }
  return null;
}

/** The key through the first holder whose automation key the delegate holds now. */
async function openThroughAnyone(
  rows: Wrapping[],
  except: string | null
): Promise<{ key: Buffer; openedBy: string } | null> {
  const tried = new Set<string>();
  for (const row of rows) {
    if (row.holder === except || tried.has(row.holder)) continue;
    tried.add(row.holder);
    const ring = await getKeyRing(row.holder);
    if (!ring.ok) continue;
    const key = openWith(rows, ring.val);
    if (key) return { key, openedBy: row.holder };
  }
  return null;
}

async function wrapFor(keyId: string, key: Buffer, ring: KeyRing, by: string | null) {
  await getDataStore().resourceKeys.upsertWrapping({
    resourceKeyId: keyId,
    holderKind: 'automation',
    holder: ring.subject,
    wrappedKey: wrapKey(key, ring.automationKey),
    kekVersion: ring.version,
    grantedBy: by,
  });
}

/** The organization key, through whichever admin's key is held; see the module comment. */
export async function openOrganizationKey(): Promise<
  Result<OpenedOrganizationKey, OrganizationKeyError>
> {
  const keyId = await getDataStore().resourceKeys.find(KIND, ORGANIZATION_KEY_RESOURCE_ID);
  if (keyId === null) return err('NO_KEY' as const);
  const opened = await openThroughAnyone(await wrappingsOf(keyId), null);
  if (!opened) return err('NEEDS_ADMIN' as const);
  return ok({ id: keyId, ...opened });
}

/**
 * An admin's sign-in: they end up holding the key if there is any way to
 * give it to them. The first admin ever mints it. A key that no one holds
 * any more (every admin who did has left or been removed) cannot be
 * opened by anybody again, so it is replaced by a fresh one; what was
 * sealed under the old one has to be set up again.
 */
export async function joinOrganizationKey(
  subject: string
): Promise<Result<JoinOutcome, JoinError>> {
  const ring = await getKeyRing(subject);
  if (!ring.ok) return err(ring.err.type === 'NO_USER_KEY' ? 'NOT_ENROLLED' : ring.err.type);
  const store = getDataStore().resourceKeys;
  const inserted = await store.insertIfAbsent(KIND, ORGANIZATION_KEY_RESOURCE_ID);
  if (inserted !== null) {
    await wrapFor(inserted, generateDataKey(), ring.val, null);
    return ok('created' as const);
  }
  const keyId = await store.find(KIND, ORGANIZATION_KEY_RESOURCE_ID);
  if (keyId === null) return ok('waiting' as const);
  const rows = await wrappingsOf(keyId);
  if (rows.length === 0) {
    await wrapFor(keyId, generateDataKey(), ring.val, null);
    return ok('created' as const);
  }
  if (openWith(rows, ring.val)) return ok('held' as const);
  const other = await openThroughAnyone(rows, subject);
  if (!other) return ok('waiting' as const);
  await wrapFor(keyId, other.key, ring.val, other.openedBy);
  return ok('joined' as const);
}

/** A person who is not an admin (any more) holds no wrapping; true when one went. */
export async function leaveOrganizationKey(subject: string): Promise<boolean> {
  const store = getDataStore().resourceKeys;
  const keyId = await store.find(KIND, ORGANIZATION_KEY_RESOURCE_ID);
  if (keyId === null) return false;
  return (await store.deleteWrappings(keyId, subject, ['automation'])) > 0;
}

export interface OrganizationKeyStatus {
  /** Whether a key has been made at all. */
  exists: boolean;
  /** The admins who hold a wrapping, by subject. */
  holders: string[];
  /** Those of them whose key the delegate holds right now: any one is enough. */
  available: string[];
}

/** Who holds the key and through whom it opens now — for the admin page and for a paused bot. */
export async function organizationKeyStatus(): Promise<OrganizationKeyStatus> {
  const keyId = await getDataStore().resourceKeys.find(KIND, ORGANIZATION_KEY_RESOURCE_ID);
  if (keyId === null) return { exists: false, holders: [], available: [] };
  const rows = await wrappingsOf(keyId);
  const holders = [...new Set(rows.map((row) => row.holder))].sort();
  const available: string[] = [];
  for (const holder of holders) {
    const ring = await getKeyRing(holder);
    if (ring.ok && openWith(rows, ring.val)) available.push(holder);
  }
  return { exists: true, holders, available };
}

export function isOrganizationSealed(value: string): boolean {
  return value.startsWith(ORGANIZATION_ENVELOPE_PREFIX);
}

/** Seal a value that is the organization's: a service account's token. */
export async function sealForOrganization(
  plaintext: string
): Promise<Result<string, OrganizationKeyError>> {
  const opened = await openOrganizationKey();
  if (!opened.ok) return opened;
  return ok(ORGANIZATION_ENVELOPE_PREFIX + encrypt(plaintext, opened.val.key));
}

/** Open a value sealed under the organization key; anything else is an error. */
export async function openForOrganization(
  stored: string
): Promise<Result<string, OrganizationKeyError | 'DECRYPTION_ERROR'>> {
  if (!isOrganizationSealed(stored)) return err('DECRYPTION_ERROR' as const);
  const opened = await openOrganizationKey();
  if (!opened.ok) return opened;
  const value = decrypt(stored.slice(ORGANIZATION_ENVELOPE_PREFIX.length), opened.val.key);
  return value.ok ? ok(value.val) : err('DECRYPTION_ERROR' as const);
}
