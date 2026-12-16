/**
 * invariant: membership is not on the row; it is resource_access_grants
 * (access.ts).
 */

import { getDataStore, type SpaceRecord } from '@renkei/db';
import { parseSpaceToolSettings, type SpaceToolSettings } from './space-permissions';
import { isUuid } from '@/lib/uuid';
import { parseToolConfig, toolConfigJson, type ChatToolConfig } from './tool-config';
import { openText, resourceCipher, sealText, type ContentCipher } from './content-crypto';
import { createKey, deleteKey } from './chat-keys';

/**
 * invariant: a code space is the same row as a chat space with a repository
 * on it, a checkout on the sandbox worker and an environment its commands
 * run with (migration 102, docs/sandbox-workspaces-design.md). A `local`
 * one has its files on the person's own machine and names no repository
 * (migration 219, lib/code/local/).
 */
export type SpaceKind = 'chat' | 'code';

export interface SpaceRepo {
  provider: string;
  /** invariant: `workspace/repo`, as the provider names it. */
  fullName: string;
  /** invariant: empty means the repository's default branch. */
  branch: string;
}

export interface SpaceRow {
  id: string;
  ownerSubject: string;
  kind: SpaceKind;
  name: string;
  description: string | null;
  /**
   * invariant: as stored, sealed under the space's key. Only a caller that
   * holds the space's cipher (access.ts's SpaceAccess) can open it, with
   * `openSpaceInstructions`.
   */
  sealedInstructions: string | null;
  toolConfig: ChatToolConfig | null;

  toolSettings?: SpaceToolSettings;
  /** invariant: null on a chat space and on a local code space. */
  repo: SpaceRepo | null;
  /** invariant: the files are on the person's own machine: no checkout, no sandbox. */
  local: boolean;
  /** invariant: the base clone on the sandbox worker, once cloned; each chat works in a worktree of it (chats.workspace_id). */
  workspaceId: string | null;
  /** invariant: null means the space has no model of its own. */
  llmModelId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const SPACE_NAME_MAX_CHARS = 200;
export const SPACE_INSTRUCTIONS_MAX_CHARS = 20_000;

function rowOf(raw: SpaceRecord): SpaceRow {
  return {
    id: raw.id,
    ownerSubject: raw.ownerSubject,
    kind: raw.kind === 'code' ? 'code' : 'chat',
    name: raw.name,
    description: raw.description,
    sealedInstructions: raw.instructions,
    toolConfig: parseToolConfig(raw.toolConfig),
    toolSettings: parseSpaceToolSettings(raw.toolPermissions),
    repo:
      raw.kind === 'code' && raw.repoProvider && raw.repoFullName
        ? {
            provider: raw.repoProvider,
            fullName: raw.repoFullName,
            branch: raw.repoBranch ?? '',
          }
        : null,
    local: raw.kind === 'code' && raw.local,
    workspaceId: raw.workspaceId,
    llmModelId: raw.llmModelId,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function openSpaceInstructions(
  space: Pick<SpaceRow, 'sealedInstructions'>,
  cipher: ContentCipher
): string | null {
  return space.sealedInstructions ? openText(space.sealedInstructions, cipher) : null;
}

export async function getSpaceRow(spaceId: string): Promise<SpaceRow | null> {
  if (!isUuid(spaceId)) return null;
  const raw = await getDataStore().spaces.get(spaceId);
  return raw ? rowOf(raw) : null;
}

export async function listOwnedSpaces(ownerSubject: string): Promise<SpaceRow[]> {
  return (await getDataStore().spaces.listOwned(ownerSubject)).map(rowOf);
}

/** invariant: most recently updated first unless `orderBy: 'name'`. */
export async function listSpacesById(
  spaceIds: string[],
  options: { orderBy?: 'updated' | 'name' } = {}
): Promise<SpaceRow[]> {
  const ids = spaceIds.filter(isUuid);
  if (ids.length === 0) return [];
  return (await getDataStore().spaces.listByIds(ids, options)).map(rowOf);
}

export async function createSpace(input: {
  ownerSubject: string;
  name: string;
  description: string | null;
  instructions: string | null;
  toolConfig: ChatToolConfig | null;
  /** invariant: absent (and not `local`) means a chat space. */
  repo?: SpaceRepo;
  /** invariant: a code space on the person's own machine names no repository. */
  local?: boolean;
}): Promise<string | null> {
  const store = getDataStore();
  const id = await store.spaces.create({
    ownerSubject: input.ownerSubject,
    name: input.name,
    description: input.description,
    toolConfig: input.toolConfig ? toolConfigJson(input.toolConfig) : null,
    ...(input.local ? { local: true } : {}),
    ...(input.repo && !input.local
      ? {
          repo: {
            provider: input.repo.provider,
            fullName: input.repo.fullName,
            branch: input.repo.branch || null,
          },
        }
      : {}),
  });
  // why: the space's instructions, memory and files are sealed under its own
  // key, wrapped for its owner (chat-keys.ts).
  const key = await createKey('space', { id, ownerSubject: input.ownerSubject });
  if (input.instructions) {
    const sealed = key ? sealText(input.instructions, resourceCipher(key)) : null;
    if (!sealed || !sealed.ok) {
      await store.spaces.delete(input.ownerSubject, id);
      return null;
    }
    await store.spaces.update(id, { instructions: sealed.val });
  }
  return id;
}

export interface SpacePatch {
  name?: string;
  description?: string | null;
  instructions?: string | null;
  toolConfig?: ChatToolConfig | null;

  repo?: SpaceRepo;
  /** invariant: set when a clone starts, cleared when the checkout is dropped. */
  workspaceId?: string | null;
  /** invariant: null means the space has no model of its own. */
  llmModelId?: string | null;
  /** why: a change nobody made by hand leaves `updatedAt`, and so the lists' order, as it is. */
  keepUpdatedAt?: boolean;
}

/**
 * security: keyed by space id only. The caller has already resolved edit
 * rights, and hands over the space's cipher (SpaceAccess.cipher) when the
 * patch carries instructions to seal.
 */
export async function updateSpace(
  spaceId: string,
  patch: SpacePatch,
  cipher?: ContentCipher
): Promise<boolean> {
  if (!isUuid(spaceId)) return false;
  let instructions: string | null | undefined;
  if (patch.instructions !== undefined) {
    if (patch.instructions) {
      if (!cipher) return false;
      const sealed = sealText(patch.instructions, cipher);
      if (!sealed.ok) return false;
      instructions = sealed.val;
    } else {
      instructions = null;
    }
  }
  return getDataStore().spaces.update(spaceId, {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(instructions !== undefined ? { instructions } : {}),
    ...(patch.toolConfig !== undefined
      ? { toolConfig: patch.toolConfig ? toolConfigJson(patch.toolConfig) : null }
      : {}),
    ...(patch.repo !== undefined
      ? {
          repo: {
            provider: patch.repo.provider,
            fullName: patch.repo.fullName,
            branch: patch.repo.branch || null,
          },
        }
      : {}),
    ...(patch.workspaceId !== undefined ? { workspaceId: patch.workspaceId } : {}),
    ...(patch.llmModelId !== undefined ? { llmModelId: patch.llmModelId } : {}),
    ...(patch.keepUpdatedAt ? { keepUpdatedAt: true } : {}),
  });
}

export async function deleteSpace(ownerSubject: string, spaceId: string): Promise<boolean> {
  if (!isUuid(spaceId)) return false;
  const store = getDataStore();
  const deleted = await store.spaces.delete(ownerSubject, spaceId);
  if (deleted) {
    await store.resourceGrants.deleteForResource('space', spaceId);
    await deleteKey('space', spaceId);
  }
  return deleted;
}
