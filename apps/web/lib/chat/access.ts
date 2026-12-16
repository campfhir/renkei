/**
 * security: who may see what in the chat is decided here, over
 * resource_access_grants.
 *   - The owner of a chat, space or library always resolves as owner.
 *   - A named grantee resolves with the grant's role while the grant has
 *     not expired. Chat grants are viewer-only: sharing a chat means
 *     letting someone read and watch it, never continue it.
 *   - "Published to the organization" is gone (docs/delegate-key-design.md,
 *     decision 1): there is no tenant-wide key, so a space or library is
 *     readable by its owner and the people invited, and a row still
 *     flagged `published_to_org` from before grants nobody anything.
 *   - A chat inside a space the viewer can access resolves as viewer
 *     (members chat with the same context and can read each other's
 *     chats), unless the viewer owns it.
 *   - A viewer who does not resolve gets null, which callers surface as
 *     404, never 403, matching the structural-ownership rule everywhere
 *     else.
 *
 * security: grant management is owner-only, enforced structurally: every
 * mutation is keyed by the owner's subject.
 */

import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { getChatRow, type ChatRow } from './store';
import { cipherFor } from './chat-keys';
import type { ContentCipher } from './content-crypto';

export type ResourceKind = 'chat' | 'space' | 'prompt_library' | 'artifact';
export type GrantRole = 'viewer' | 'editor';
export type ResourceRole = 'owner' | GrantRole;

export interface ResourceAccess {
  role: ResourceRole;
  ownerSubject: string;

  via: 'owner' | 'grant' | 'space' | 'project';
}

export interface ChatAccess extends ResourceAccess {
  chat: ChatRow;
  role: 'owner' | 'viewer';
  /**
   * invariant: every read and write of the chat's rows goes through it. It
   * opens under the chat's key as the viewer, or, for a space member, as
   * the chat's owner (chat-keys.ts).
   */
  cipher: ContentCipher;
}

export interface SpaceAccess extends ResourceAccess {
  cipher: ContentCipher;
}

export interface GrantView {
  id: string;
  granteeSubject: string;
  granteeName: string | null;
  granteeEmail: string | null;
  role: GrantRole;
  expiresAt: string | null;
  expired: boolean;
  createdAt: string;
}

export interface GrantedResource {
  resourceId: string;
  ownerSubject: string;
  role: GrantRole;
  expiresAt: string | null;
}

export function isResourceKind(value: unknown): value is ResourceKind {
  return (
    value === 'chat' || value === 'space' || value === 'prompt_library' || value === 'artifact'
  );
}

export function isGrantRole(value: unknown): value is GrantRole {
  return value === 'viewer' || value === 'editor';
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

async function ownerOf(
  kind: ResourceKind,
  resourceId: string
): Promise<{ ownerSubject: string } | null> {
  if (!isUuid(resourceId)) return null;
  const ownerSubject = await getDataStore().resourceGrants.ownerOf(kind, resourceId);
  return ownerSubject === null ? null : { ownerSubject };
}

export async function activeGrant(
  kind: ResourceKind,
  resourceId: string,
  granteeSubject: string
): Promise<GrantRole | null> {
  if (!isUuid(resourceId)) return null;
  const role = await getDataStore().resourceGrants.activeRole(kind, resourceId, granteeSubject);
  if (role === null) return null;
  return isGrantRole(role) ? role : 'viewer';
}

export async function resolveResourceAccess(
  viewerSubject: string,
  kind: 'space' | 'prompt_library',
  resourceId: string
): Promise<ResourceAccess | null> {
  const found = await ownerOf(kind, resourceId);
  if (!found) return null;
  if (found.ownerSubject === viewerSubject) {
    return { role: 'owner', ownerSubject: found.ownerSubject, via: 'owner' };
  }
  const granted = await activeGrant(kind, resourceId, viewerSubject);
  if (granted) return { role: granted, ownerSubject: found.ownerSubject, via: 'grant' };
  return null;
}

export async function resolveSpaceAccess(
  viewerSubject: string,
  spaceId: string
): Promise<SpaceAccess | null> {
  const access = await resolveResourceAccess(viewerSubject, 'space', spaceId);
  if (!access) return null;
  return {
    ...access,
    cipher: await cipherFor(
      'space',
      { id: spaceId, ownerSubject: access.ownerSubject },
      viewerSubject,
      access.via
    ),
  };
}

export async function resolveChatAccess(
  viewerSubject: string,
  chatId: string
): Promise<ChatAccess | null> {
  const chat = await getChatRow(chatId);
  if (!chat) return null;
  const grant = async (
    role: 'owner' | 'viewer',
    via: 'owner' | 'grant' | 'space' | 'project'
  ): Promise<ChatAccess> => ({
    chat,
    role,
    ownerSubject: chat.ownerSubject,
    via,
    cipher: await cipherFor(
      'chat',
      chat,
      viewerSubject,
      via,
      via === 'project' ? chat.projectId : null
    ),
  });
  if (chat.ownerSubject === viewerSubject) return grant('owner', 'owner');
  const granted = await activeGrant('chat', chatId, viewerSubject);
  if (granted) return grant('viewer', 'grant');
  if (chat.spaceId) {
    const space = await resolveResourceAccess(viewerSubject, 'space', chat.spaceId);
    if (space) return grant('viewer', 'space');
  }
  // security: a quick question (a temporary chat) is never anyone's but the asker's.
  if (chat.projectId && !chat.temporary) {
    const member = await getDataStore().projects.member(chat.projectId, viewerSubject);
    if (member?.role === 'manager') return grant('viewer', 'project');
  }
  return null;
}

export async function listAccessibleSpaceIds(viewerSubject: string): Promise<string[]> {
  const [owned, granted] = await Promise.all([
    getDataStore().spaces.listOwned(viewerSubject),
    listGrantedResources(viewerSubject, 'space'),
  ]);
  return [...new Set([...owned.map((row) => row.id), ...granted.map((row) => row.resourceId)])];
}

/** invariant: the row is upserted, so sharing again refreshes the role and expiry. */
export async function grantResourceAccess(
  ownerSubject: string,
  kind: ResourceKind,
  resourceId: string,
  input: { granteeSubject: string; role: GrantRole; expiresAt: Date | null }
): Promise<'OK' | 'NOT_FOUND' | 'SELF' | 'INVALID_ROLE'> {
  if (input.granteeSubject === ownerSubject) return 'SELF';
  // invariant: a chat is shared to read; an artifact to use. Neither is ever shared to edit.
  if ((kind === 'chat' || kind === 'artifact') && input.role !== 'viewer') return 'INVALID_ROLE';
  const found = await ownerOf(kind, resourceId);
  if (!found || found.ownerSubject !== ownerSubject) return 'NOT_FOUND';
  await getDataStore().resourceGrants.upsert({
    resourceKind: kind,
    resourceId,
    ownerSubject,
    granteeSubject: input.granteeSubject,
    role: input.role,
    expiresAt: input.expiresAt,
  });
  return 'OK';
}

/** invariant: lapsed rows stay on the owner's list until deleted. */
export async function listResourceGrants(
  ownerSubject: string,
  kind: ResourceKind,
  resourceId: string
): Promise<GrantView[]> {
  if (!isUuid(resourceId)) return [];
  const rows = await getDataStore().resourceGrants.listForOwner(ownerSubject, kind, resourceId);
  const now = Date.now();
  return rows.map((row) => ({
    id: row.id,
    granteeSubject: row.granteeSubject,
    granteeName: row.granteeName,
    granteeEmail: row.granteeEmail,
    role: isGrantRole(row.role) ? row.role : 'viewer',
    expiresAt: iso(row.expiresAt),
    expired: row.expiresAt !== null && row.expiresAt.getTime() <= now,
    createdAt: row.createdAt.toISOString(),
  }));
}

/**
 * why: the revoked grantee's subject comes back so a chat's key wrapping can
 * follow. Null when nothing matched.
 */
export async function revokeResourceGrant(
  ownerSubject: string,
  kind: ResourceKind,
  resourceId: string,
  grantId: string
): Promise<string | null> {
  if (!isUuid(resourceId) || !isUuid(grantId)) return null;
  return getDataStore().resourceGrants.revoke(ownerSubject, kind, resourceId, grantId);
}

/** invariant: unexpired grants only. */
export async function listGrantedResources(
  granteeSubject: string,
  kind: ResourceKind
): Promise<GrantedResource[]> {
  const rows = await getDataStore().resourceGrants.listForGrantee(granteeSubject, kind);
  return rows.map((row) => ({
    resourceId: row.resourceId,
    ownerSubject: row.ownerSubject,
    role: isGrantRole(row.role) ? row.role : 'viewer',
    expiresAt: iso(row.expiresAt),
  }));
}
