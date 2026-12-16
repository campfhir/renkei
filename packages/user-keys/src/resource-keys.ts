/**
 * invariant: one data key per resource, held at rest only wrapped
 * (migrations 133, 138). What a wrapping is under is its `holder_kind`:
 *
 *   user        the person's user key — their own chats and spaces;
 *   automation  the person's automation key — what their agents may open
 *               while they are away: the chats agents write into;
 *   public      a sealed box to the person's X25519 public key — the form
 *               a SHARE writes, since the grantee need not be present;
 *               converted to a `user` wrapping the first time they open it;
 *   resource    another resource's key — a chat's key under its space's,
 *               so every member of the space opens it.
 *
 * security: nothing here decides who may share or open:
 * `resource_access_grants` and apps/web/lib/chat/access.ts do. This module
 * only makes the bytes follow those decisions, and it never derives a
 * key: every open goes through the person's ring (keyring.ts).
 */

import { getDataStore, type ResourceKeyWrappingRecord } from '@renkei/db';
import {
  generateDataKey,
  openSealedBox,
  sealToPublicKey,
  unwrapKey,
  wrapKey,
} from '@renkei/crypto';
import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { getKeyRing, readKeyRow, type KeyError, type KeyRing } from './keyring';

export type ResourceKeyKind = 'chat' | 'space' | 'prompt_library' | 'artifact' | 'project';
export type HolderKind = 'user' | 'automation' | 'public' | 'resource';

export interface ResourceKey {
  id: string;
  key: Buffer;
}

export interface ResourceRef {
  kind: ResourceKeyKind;
  resourceId: string;
}

export type OpenKeyError =
  | Exclude<KeyError, 'NO_USER_KEY'>
  /** invariant: the resource has no key (a chat from before keys, not yet re-sealed). */
  | 'NO_KEY'
  /** invariant: the resource has a key, but none of this person's keys reach a wrapping of it. */
  | 'NO_ACCESS';

export type ShareKeyError =
  | OpenKeyError
  /** invariant: the grantee has not enrolled, so there is no public key to wrap to yet. */
  | 'GRANTEE_NOT_ENROLLED';

type GrantRow = ResourceKeyWrappingRecord;

/** invariant: how deep a chain of `resource` wrappings is followed: a chat under its space, no further. */
const MAX_PARENT_DEPTH = 1;

async function keyRow(ref: ResourceRef): Promise<{ id: string } | null> {
  const id = await getDataStore().resourceKeys.find(ref.kind, ref.resourceId);
  return id === null ? null : { id };
}

async function grantRows(keyIds: string[]): Promise<GrantRow[]> {
  return getDataStore().resourceKeys.wrappings(keyIds);
}

async function upsertWrapping(
  keyId: string,
  holderKind: HolderKind,
  holder: string,
  wrapped: string,
  version: number,
  grantedBy: string | null
): Promise<void> {
  await getDataStore().resourceKeys.upsertWrapping({
    resourceKeyId: keyId,
    holderKind,
    holder,
    wrappedKey: wrapped,
    kekVersion: version,
    grantedBy,
  });
}

/**
 * invariant: the user wrapping opens in a session ring, the automation
 * wrapping in either, the public wrapping in a session ring through the
 * private key. `needsSession` says a wrapping exists that only the
 * person's presence would open.
 */
function openDirect(
  rows: GrantRow[],
  ring: KeyRing
): { key: Buffer; via: HolderKind } | { key: null; needsSession: boolean } {
  let needsSession = false;
  for (const row of rows) {
    if (row.holder !== ring.subject) continue;
    if (row.holderKind === 'user') {
      if (!ring.userKey) {
        needsSession = true;
        continue;
      }
      const key = unwrapKey(row.wrappedKey, ring.userKey);
      if (key.ok) return { key: key.val, via: 'user' };
    } else if (row.holderKind === 'automation') {
      const key = unwrapKey(row.wrappedKey, ring.automationKey);
      if (key.ok) return { key: key.val, via: 'automation' };
    } else if (row.holderKind === 'public') {
      const privateKey = ring.privateKey();
      if (!privateKey) {
        needsSession = true;
        continue;
      }
      const opened = openSealedBox({ publicKey: ring.publicKey, privateKey }, row.wrappedKey);
      if (opened.ok && opened.val.byteLength === 32) return { key: opened.val, via: 'public' };
    }
  }
  return { key: null, needsSession };
}

async function openThroughParents(
  rows: GrantRow[],
  ring: KeyRing,
  depth: number
): Promise<Result<Buffer, OpenKeyError> | null> {
  if (depth > MAX_PARENT_DEPTH) return null;
  let needsSession = false;
  for (const row of rows) {
    if (row.holderKind !== 'resource') continue;
    const parent = await openKeyById(row.holder, ring, depth + 1);
    if (parent.ok) {
      const key = unwrapKey(row.wrappedKey, parent.val);
      if (key.ok) return ok(key.val);
    } else if (parent.err.type === 'NEEDS_SESSION') {
      needsSession = true;
    }
  }
  return needsSession ? err('NEEDS_SESSION' as const) : null;
}

/** why: a public wrapping just opened becomes a user wrapping, so the next open is a plain unwrap. */
async function convertPublicWrapping(keyId: string, ring: KeyRing, key: Buffer): Promise<void> {
  if (!ring.userKey) return;
  await upsertWrapping(keyId, 'user', ring.subject, wrapKey(key, ring.userKey), ring.version, null);
  await getDataStore().resourceKeys.deleteWrappings(keyId, ring.subject, ['public']);
}

async function openKeyById(
  keyId: string,
  ring: KeyRing,
  depth: number
): Promise<Result<Buffer, OpenKeyError>> {
  const rows = await grantRows([keyId]);
  const direct = openDirect(rows, ring);
  if (direct.key) {
    if (direct.via === 'public') await convertPublicWrapping(keyId, ring, direct.key);
    return ok(direct.key);
  }
  const viaParent = await openThroughParents(rows, ring, depth);
  if (viaParent) return viaParent;
  return err(direct.needsSession ? ('NEEDS_SESSION' as const) : ('NO_ACCESS' as const));
}

function ringError(error: KeyError): OpenKeyError {
  // why: a person with no key row holds no wrapping, so to them the resource is simply closed.
  return error === 'NO_USER_KEY' ? 'NO_ACCESS' : error;
}

/** invariant: says a key exists, not that anyone in particular may open it. */
export async function hasResourceKey(ref: ResourceRef): Promise<boolean> {
  return (await keyRow(ref)) !== null;
}

export async function openResourceKey(
  ref: ResourceRef,
  subject: string
): Promise<Result<ResourceKey, OpenKeyError>> {
  const row = await keyRow(ref);
  if (!row) return err('NO_KEY' as const);
  const ring = await getKeyRing(subject);
  if (!ring.ok) return err(ringError(ring.err.type));
  const key = await openKeyById(row.id, ring.val, 0);
  return key.ok ? ok({ id: row.id, key: key.val }) : key;
}

export interface CreateKeyOptions {
  /** invariant: also wraps under the owner's automation key, so their agents may open it unattended. */
  automation?: boolean;
}

/**
 * invariant: the key is wrapped under the owner's user key when the
 * person is present, under their automation key when only their agents
 * are (a chat an agent opens for them), and under both when asked.
 *
 * why: two requests can race on a legacy resource's first write. The one
 * that finds a key already there opens it for the owner instead, so the
 * owner always holds a wrapping of the key that won.
 */
export async function createResourceKey(
  ref: ResourceRef,
  ownerSubject: string,
  options: CreateKeyOptions = {}
): Promise<Result<ResourceKey, OpenKeyError>> {
  const ring = await getKeyRing(ownerSubject);
  if (!ring.ok) return err(ringError(ring.err.type));
  const key = generateDataKey();
  const inserted = await getDataStore().resourceKeys.insertIfAbsent(ref.kind, ref.resourceId);
  if (inserted === null) return openResourceKey(ref, ownerSubject);
  await wrapForRing(inserted, key, ring.val, options.automation === true);
  return ok({ id: inserted, key });
}

async function wrapForRing(
  keyId: string,
  key: Buffer,
  ring: KeyRing,
  automation: boolean
): Promise<void> {
  if (ring.userKey) {
    await upsertWrapping(
      keyId,
      'user',
      ring.subject,
      wrapKey(key, ring.userKey),
      ring.version,
      null
    );
  }
  if (automation || !ring.userKey) {
    await upsertWrapping(
      keyId,
      'automation',
      ring.subject,
      wrapKey(key, ring.automationKey),
      ring.version,
      null
    );
  }
}

/** why: the owner's path on a legacy resource's first keyed write, when no key exists yet. */
export async function ensureResourceKey(
  ref: ResourceRef,
  ownerSubject: string,
  options: CreateKeyOptions = {}
): Promise<Result<ResourceKey, OpenKeyError>> {
  const opened = await openResourceKey(ref, ownerSubject);
  if (opened.ok || opened.err.type !== 'NO_KEY') return opened;
  return createResourceKey(ref, ownerSubject, options);
}

/**
 * invariant: the key must open for the person now. Either scope does: the
 * automation key is in both rings.
 */
export async function grantAutomationAccess(
  ref: ResourceRef,
  subject: string
): Promise<Result<void, OpenKeyError>> {
  const row = await keyRow(ref);
  if (!row) return err('NO_KEY' as const);
  const ring = await getKeyRing(subject);
  if (!ring.ok) return err(ringError(ring.err.type));
  const key = await openKeyById(row.id, ring.val, 0);
  if (!key.ok) return key;
  await upsertWrapping(
    row.id,
    'automation',
    subject,
    wrapKey(key.val, ring.val.automationKey),
    ring.val.version,
    null
  );
  return ok();
}

/**
 * why: a list opens many keys at once, so this takes one ring per
 * distinct subject and one query for the wrappings.
 *
 * invariant: the map holds only what opened; a caller decides what to do
 * about the rest.
 */
export async function openResourceKeys(
  kind: ResourceKeyKind,
  entries: { resourceId: string; subject: string }[]
): Promise<Map<string, ResourceKey>> {
  const out = new Map<string, ResourceKey>();
  if (entries.length === 0) return out;
  const keys = await getDataStore().resourceKeys.findMany(
    kind,
    entries.map((entry) => entry.resourceId)
  );
  const keyIdOf = new Map(keys.map((row) => [row.resourceId, row.id]));
  const rows = await grantRows(keys.map((row) => row.id));
  const rowsByKey = new Map<string, GrantRow[]>();
  for (const row of rows) {
    const list = rowsByKey.get(row.resourceKeyId) ?? [];
    list.push(row);
    rowsByKey.set(row.resourceKeyId, list);
  }
  const rings = new Map<string, KeyRing | null>();
  for (const entry of entries) {
    const keyId = keyIdOf.get(entry.resourceId);
    if (!keyId || out.has(entry.resourceId)) continue;
    let ring = rings.get(entry.subject);
    if (ring === undefined) {
      const resolved = await getKeyRing(entry.subject);
      ring = resolved.ok ? resolved.val : null;
      rings.set(entry.subject, ring);
    }
    if (!ring) continue;
    const direct = openDirect(rowsByKey.get(keyId) ?? [], ring);
    if (direct.key) {
      if (direct.via === 'public') await convertPublicWrapping(keyId, ring, direct.key);
      out.set(entry.resourceId, { id: keyId, key: direct.key });
      continue;
    }
    const viaParent = await openThroughParents(rowsByKey.get(keyId) ?? [], ring, 0);
    if (viaParent?.ok) out.set(entry.resourceId, { id: keyId, key: viaParent.val });
  }
  return out;
}

/**
 * why: sealed to the grantee's public key, so the grantee need not be
 * present, and nothing is re-encrypted: the content stays under the one
 * data key and only a new wrapping is written.
 *
 * invariant: a grantee who already holds the key through their own
 * wrappings is left as they are.
 */
export async function shareResourceKey(
  ref: ResourceRef,
  fromSubject: string,
  toSubject: string
): Promise<Result<void, ShareKeyError>> {
  const opened = await openResourceKey(ref, fromSubject);
  if (!opened.ok) return opened;
  const grantee = await readKeyRow(toSubject);
  if (!grantee || grantee.mode !== 'held' || !grantee.public_key) {
    return err('GRANTEE_NOT_ENROLLED' as const);
  }
  const held = await getDataStore().resourceKeys.holdsWrapping(opened.val.id, toSubject, [
    'user',
    'automation',
  ]);
  if (held) return ok();
  await upsertWrapping(
    opened.val.id,
    'public',
    toSubject,
    sealToPublicKey(Buffer.from(grantee.public_key, 'base64'), opened.val.key),
    grantee.version,
    fromSubject
  );
  return ok();
}

/**
 * why: a chat's key goes under its space's, so whoever opens the space
 * opens the chat, and a new member of the space needs nothing more.
 */
export async function wrapResourceKeyUnder(
  ref: ResourceRef,
  bySubject: string,
  parent: ResourceRef
): Promise<Result<void, OpenKeyError>> {
  const child = await openResourceKey(ref, bySubject);
  if (!child.ok) return child;
  const parentKey = await openResourceKey(parent, bySubject);
  if (!parentKey.ok) return parentKey;
  await upsertWrapping(
    child.val.id,
    'resource',
    parentKey.val.id,
    wrapKey(child.val.key, parentKey.val.key),
    0,
    bySubject
  );
  return ok();
}

/** invariant: the key itself and everyone else's wrappings stay. */
export async function revokeResourceKey(ref: ResourceRef, subject: string): Promise<boolean> {
  const row = await keyRow(ref);
  if (!row) return false;
  const deleted = await getDataStore().resourceKeys.deleteWrappings(row.id, subject, [
    'user',
    'automation',
    'public',
  ]);
  return deleted > 0;
}

/** vendor: the wrappings go with the key row (grants cascade). */
export async function deleteResourceKey(ref: ResourceRef): Promise<void> {
  await getDataStore().resourceKeys.delete(ref.kind, ref.resourceId);
}

export interface ResourceKeyHolder {
  holderKind: HolderKind;
  holder: string;
  grantedBy: string | null;
  kekVersion: number;
}

function holderKindOf(value: string): HolderKind {
  return value === 'automation' || value === 'public' || value === 'resource' ? value : 'user';
}

export async function listResourceKeyHolders(ref: ResourceRef): Promise<ResourceKeyHolder[]> {
  const row = await keyRow(ref);
  if (!row) return [];
  const rows = await getDataStore().resourceKeys.holders(row.id);
  return rows.map((grant) => ({ ...grant, holderKind: holderKindOf(grant.holderKind) }));
}

/**
 * why: the sweep's half of "the app deletes a resource's key with the
 * resource": it removes keys whose resource no longer exists.
 */
export async function pruneOrphanResourceKeys(): Promise<number> {
  return getDataStore().resourceKeys.pruneOrphans();
}
