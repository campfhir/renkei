/**
 * security: who may do what with an artifact (docs/artifacts-design.md):
 *
 *   - its OWNER (the person who uploaded it, or whose chat produced it):
 *     everything: rename, replace, share, hand over, delete;
 *   - a person it is SHARED with (resource_access_grants, kind
 *     `artifact`): may USE it (read it, attach it to their own spaces,
 *     copy it, take it off their own list), never change it;
 *   - a MEMBER of a space that holds it: may READ it in that space;
 *     the space's owner and editors also attach, detach and set how the
 *     space's chats use it;
 *   - a READER of the chat it was uploaded to or produced in.
 *
 * A viewer who does not resolve gets null, which routes surface as 404.
 *
 * invariant: the cipher follows the row's `key_kind`: its own key (opened
 * as the owner, through the share's wrapping, or through the space's or
 * chat's wrapping of it, chat-keys.ts), or the chat's or space's key for a
 * row that still lives under where it was uploaded.
 */

import { getDataStore } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { activeGrant, resolveChatAccess, resolveResourceAccess, type ResourceRole } from './access';
import { getAttachment, listReferencesOf, type AttachmentRow } from './attachments';
import { chatCipherById, cipherFor, spaceCipherById } from './chat-keys';
import { unavailableCipher, type ContentCipher } from './content-crypto';

export type ArtifactRole = 'owner' | 'use' | 'read';

export interface ArtifactAccess {
  row: AttachmentRow;
  role: ArtifactRole;
  via: 'owner' | 'grant' | 'space' | 'chat' | 'project';
  /** invariant: the space the viewer reads it through; null when they got in another way. */
  spaceId: string | null;
  spaceRole: ResourceRole | null;
  cipher: ContentCipher;
}

export async function artifactCipher(
  row: AttachmentRow,
  viewerSubject: string,
  via: ArtifactAccess['via'],
  parentId: string | null
): Promise<ContentCipher> {
  if (row.keyKind === 'chat') {
    if (!row.keyRef) return unavailableCipher('no-key');
    const chat = await resolveChatAccess(viewerSubject, row.keyRef);
    if (chat) return chat.cipher;
    // why: the owner of a row whose chat is gone from under them, or a reader
    // the row reached another way: as the chat's owner, if that still opens.
    return chatCipherById(row.keyRef);
  }
  if (row.keyKind === 'space') {
    if (!row.keyRef) return unavailableCipher('no-key');
    const space = await resolveResourceAccess(viewerSubject, 'space', row.keyRef);
    if (space) {
      return cipherFor(
        'space',
        { id: row.keyRef, ownerSubject: space.ownerSubject },
        viewerSubject,
        space.via
      );
    }
    return spaceCipherById(row.keyRef);
  }
  return cipherFor(
    'artifact',
    { id: row.id, ownerSubject: row.ownerSubject },
    viewerSubject,
    via,
    parentId
  );
}

/**
 * why: `preferSpaceId` names the space the viewer is working in, so a member
 * reads a file through the space they are in rather than another that also
 * holds it.
 */
export async function resolveArtifactAccess(
  viewerSubject: string,
  artifact: string | AttachmentRow,
  preferSpaceId: string | null = null
): Promise<ArtifactAccess | null> {
  const row = typeof artifact === 'string' ? await getAttachment(artifact) : artifact;
  if (!row) return null;
  const done = async (
    role: ArtifactRole,
    via: ArtifactAccess['via'],
    spaceId: string | null,
    spaceRole: ResourceRole | null,
    parentId: string | null
  ): Promise<ArtifactAccess> => ({
    row,
    role,
    via,
    spaceId,
    spaceRole,
    cipher: await artifactCipher(
      row,
      viewerSubject,
      via,
      via === 'space' ? spaceId : via === 'chat' || via === 'project' ? parentId : null
    ),
  });
  if (row.ownerSubject === viewerSubject) return done('owner', 'owner', null, 'owner', null);
  if (await activeGrant('artifact', row.id, viewerSubject)) {
    return done('use', 'grant', null, null, null);
  }
  const references = await listReferencesOf(row.id);
  const ordered = preferSpaceId
    ? [
        ...references.filter((r) => r.spaceId === preferSpaceId),
        ...references.filter((r) => r.spaceId !== preferSpaceId),
      ]
    : references;
  for (const reference of ordered) {
    const space = await resolveResourceAccess(viewerSubject, 'space', reference.spaceId);
    if (space) return done('read', 'space', reference.spaceId, space.role, null);
  }
  if (row.chatId && isUuid(row.chatId)) {
    const chat = await resolveChatAccess(viewerSubject, row.chatId);
    if (chat) return done('read', 'chat', null, null, row.chatId);
  }
  // invariant: a file a project holds is read by everyone on the project.
  const store = getDataStore();
  for (const projectId of await store.projects.listFileProjects(row.id)) {
    if (await store.projects.member(projectId, viewerSubject))
      return done('read', 'project', null, null, projectId);
  }
  return null;
}

export async function attachmentCipherFor(
  subject: string,
  row: AttachmentRow
): Promise<ContentCipher | null> {
  const access = await resolveArtifactAccess(subject, row);
  return access?.cipher ?? null;
}

/**
 * why: a file still under the chat's key opens with the chat's own cipher,
 * which the turn already holds. Any other file goes by whatever access the
 * person has to it.
 */
export async function fileCipherFor(
  scope: {
    subject: string;
    chatId: string;
    cipher: ContentCipher;
    spaceId?: string | null;
  },
  row: AttachmentRow
): Promise<ContentCipher | null> {
  if (row.keyKind === 'chat' && row.keyRef === scope.chatId) return scope.cipher;
  const access = await resolveArtifactAccess(scope.subject, row, scope.spaceId ?? null);
  return access?.cipher ?? null;
}

/** invariant: the owner and a person it is shared with are the two who may attach it to their own spaces. */
export function mayUse(access: ArtifactAccess): boolean {
  return access.role === 'owner' || access.role === 'use';
}
