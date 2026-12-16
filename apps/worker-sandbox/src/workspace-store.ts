/**
 * security: every read and write is scoped by subject, so no caller
 * reaches another's row, the same discipline as sandbox_files. The sweep's
 * walks are the only ones that are not.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type SandboxWorkspaceRecord } from '@renkei/db';
import {
  WORKSPACE_TTL_MS,
  type SandboxWorkspaceSummary,
  type WorkspaceStatus,
} from '@renkei/connector-sandbox';

export interface WorkspaceTarget {
  subject: string;
}

export interface StoredWorkspace extends SandboxWorkspaceSummary, WorkspaceTarget {
  storageKey: string;
}

function statusOf(value: string): WorkspaceStatus {
  return value === 'ready' || value === 'failed' ? value : 'cloning';
}

function toStored(record: SandboxWorkspaceRecord): StoredWorkspace {
  return {
    id: record.id,
    subject: record.subject,
    provider: record.provider,
    repoFullName: record.repoFullName,
    branch: record.branch,
    storageKey: record.storageKey,
    parentId: record.parentId,
    status: statusOf(record.status),
    error: record.error,
    sizeBytes: record.sizeBytes,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    expiresAt: record.expiresAt,
  };
}

const workspaces = () => getDataStore().sandboxWorkspaces;

export function expiryFromNow(): Date {
  return new Date(Date.now() + WORKSPACE_TTL_MS);
}

export async function insertWorkspace(
  input: WorkspaceTarget & {
    provider: string;
    repoFullName: string;
    branch: string;
    storageKey: string;
    /** invariant: set on a worktree only: its base clone. */
    parentId?: string;
    /** why: a worktree is made by the request that asks for it: ready at once. */
    status?: WorkspaceStatus;
  }
): Promise<StoredWorkspace> {
  const record = await workspaces().insert({
    id: randomUUID(),
    subject: input.subject,
    provider: input.provider,
    repoFullName: input.repoFullName,
    branch: input.branch,
    storageKey: input.storageKey,
    parentId: input.parentId ?? null,
    status: input.status ?? 'cloning',
    expiresAt: expiryFromNow(),
  });
  return toStored(record);
}

export async function listWorkspaces(target: WorkspaceTarget): Promise<StoredWorkspace[]> {
  return (await workspaces().list(target.subject)).map(toStored);
}

/** invariant: clones (`worktrees: false`) and worktrees (`true`) are counted apart, because the two are capped apart. */
export async function countWorkspaces(
  target: WorkspaceTarget,
  options: { worktrees?: boolean } = {}
): Promise<number> {
  return workspaces().count(target.subject, options.worktrees ?? false);
}

export async function getWorkspace(
  target: WorkspaceTarget,
  id: string
): Promise<StoredWorkspace | undefined> {
  const record = await workspaces().get(target.subject, id);
  return record ? toStored(record) : undefined;
}

export async function setWorkspaceStatus(
  id: string,
  status: WorkspaceStatus,
  input: { error?: string | null; sizeBytes?: number; branch?: string } = {}
): Promise<void> {
  await workspaces().setStatus(id, status, {
    error: input.error ?? null,
    sizeBytes: input.sizeBytes,
    branch: input.branch,
  });
}

export async function listWorktrees(
  target: WorkspaceTarget,
  parentId: string
): Promise<StoredWorkspace[]> {
  return (await workspaces().listWorktrees(target.subject, parentId)).map(toStored);
}

/**
 * why: a workspace someone is working in is not stale, so any use extends
 * its lifetime. Neither is the base clone a worktree hangs off, which the
 * worktree cannot outlive.
 */
export async function touchWorkspace(
  id: string,
  input: { sizeBytes?: number; branch?: string } = {}
): Promise<void> {
  await workspaces().touch(id, {
    lastUsedAt: new Date(),
    expiresAt: expiryFromNow(),
    sizeBytes: input.sizeBytes,
    branch: input.branch,
  });
}

export async function deleteWorkspace(
  target: WorkspaceTarget,
  id: string
): Promise<StoredWorkspace | undefined> {
  const record = await workspaces().delete(target.subject, id);
  return record ? toStored(record) : undefined;
}

export async function listExpiredWorkspaces(limit: number): Promise<StoredWorkspace[]> {
  return (await workspaces().listExpired(new Date(), limit)).map(toStored);
}

export async function deleteWorkspaceById(id: string): Promise<void> {
  await workspaces().deleteById(id);
}

/** security: by id alone, across callers. For the sweep's lookup of a worktree's base. */
export async function getWorkspaceById(id: string): Promise<StoredWorkspace | undefined> {
  const record = await workspaces().getById(id);
  return record ? toStored(record) : undefined;
}

/** security: by the base's id alone, across callers. For the sweep. */
export async function listWorktreesOf(parentId: string): Promise<StoredWorkspace[]> {
  return (await workspaces().listWorktreesOf(parentId)).map(toStored);
}
