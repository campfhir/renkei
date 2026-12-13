import type { Selectable } from 'kysely';
import type { SpaceMemories, Spaces } from '../../../db.types';
import { jsonOrNull } from '../chats/record';
import type { SpacePatch, SpaceRecord, NewSpace, SpaceMemoryRecord } from './types';

export function spaceFromRow(row: Selectable<Spaces>): SpaceRecord {
  return {
    id: row.id,
    ownerSubject: row.owner_subject,
    kind: row.kind,
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    toolConfig: row.tool_config ?? null,
    toolPermissions: row.tool_permissions ?? null,
    repoProvider: row.repo_provider,
    repoFullName: row.repo_full_name,
    repoBranch: row.repo_branch,
    workspaceId: row.workspace_id,
    local: row.local,
    llmModelId: row.llm_model_id,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function spaceMemoryFromRow(row: Selectable<SpaceMemories>): SpaceMemoryRecord {
  return {
    id: row.id,
    spaceId: row.space_id,
    kind: row.kind,
    content: row.content,
    authorSubject: row.author_subject,
    chatId: row.chat_id,
    createdAt: new Date(row.created_at),
  };
}

export function newSpaceValues(space: NewSpace) {
  return {
    owner_subject: space.ownerSubject,
    name: space.name,
    description: space.description,
    instructions: null,
    tool_config: jsonOrNull(space.toolConfig),
    ...(space.local
      ? { kind: 'code', local: true }
      : space.repo
        ? {
            kind: 'code',
            repo_provider: space.repo.provider,
            repo_full_name: space.repo.fullName,
            repo_branch: space.repo.branch,
          }
        : {}),
  };
}

export function spacePatchValues(patch: SpacePatch) {
  return {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.instructions !== undefined ? { instructions: patch.instructions } : {}),
    ...(patch.toolConfig !== undefined ? { tool_config: jsonOrNull(patch.toolConfig) } : {}),
    ...(patch.toolPermissions !== undefined
      ? { tool_permissions: jsonOrNull(patch.toolPermissions) }
      : {}),
    ...(patch.repo !== undefined
      ? {
          repo_provider: patch.repo.provider,
          repo_full_name: patch.repo.fullName,
          repo_branch: patch.repo.branch,
        }
      : {}),
    ...(patch.workspaceId !== undefined ? { workspace_id: patch.workspaceId } : {}),
    ...(patch.llmModelId !== undefined ? { llm_model_id: patch.llmModelId } : {}),
  };
}
