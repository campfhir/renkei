/**
 * invariant: a code space's checkout and the environment its commands run
 * with both live on the sandbox worker under the space's scope
 * (lib/code/scope.ts), so this module is where the space row and the worker
 * are kept in step.
 *
 * security: a clone spends the person's own grant on the space's git host
 * (Bitbucket or GitHub). The caller resolves the credential
 * (lib/sandbox/workspace-git.ts) and hands it here for one worker call;
 * nothing keeps it.
 */

import { getDataStore } from '@renkei/db';
import { parseDotenv, validateRepoFullName } from '@renkei/connector-sandbox';
import {
  clientFailure,
  sandboxWorkspacesEnabled,
  sbEnvList,
  sbEnvReplace,
  sbWorkspaceClone,
  sbWorkspaceDelete,
  sbWorkspaceGet,
  sbWorkspaceList,
  sbWorkspaceWorktree,
  type WireEnvVariable,
  type WireWorkspace,
} from '@renkei/sandbox-client';
import { deleteSpace, getSpaceRow, updateSpace, type SpaceRow } from '@/lib/chat/spaces';
import type { GitProxy } from '@renkei/sandbox-client';
import { cloneUrlFor, type WorkspaceGitAccess } from '@/lib/sandbox/workspace-git';
import { codeSpaceTarget } from './scope';

export type CodeOutcome<T> = { ok: true; val: T } | { ok: false; status: number; message: string };

/**
 * why: how long another request's clone of the same repository and branch is
 * taken to be in flight, and joined rather than started again. Past this a
 * row still `cloning` is one its worker never finished.
 */
export const CLONE_IN_FLIGHT_MS = 10 * 60_000;

/**
 * invariant: one space, one checkout. Every other clone the worker holds for
 * the space is dropped first (the one on the row, and any left behind by a
 * request that started one and never recorded it), so they cannot add up to
 * the worker's limit. A clone of the same repository and branch that another
 * request has just started is joined instead, so two requests arriving
 * together make one clone.
 */
export async function startSpaceClone(
  space: SpaceRow,
  credential: WorkspaceGitAccess,
  options: { depth?: number; now?: number } = {}
): Promise<CodeOutcome<WireWorkspace>> {
  if (!(await sandboxWorkspacesEnabled())) {
    return {
      ok: false,
      status: 503,
      message: 'Code workspaces are not enabled for this organization.',
    };
  }
  if (!space.repo) return { ok: false, status: 400, message: 'The space names no repository.' };
  const repo = validateRepoFullName(space.repo.fullName);
  if (!repo.ok) return { ok: false, status: 400, message: repo.message };
  const target = codeSpaceTarget(space.id);
  const branch = space.repo.branch || '(default)';
  const now = options.now ?? Date.now();

  // why: best effort throughout: a checkout the sweep already retired is
  // simply gone, and a worker that cannot list answers the clone below the
  // same way.
  const listed = await sbWorkspaceList(target);
  const clones = listed.ok ? listed.val.filter((workspace) => workspace.parentId === null) : [];
  const inFlight = clones.find(
    (workspace) =>
      workspace.status === 'cloning' &&
      workspace.id !== space.workspaceId &&
      workspace.repoFullName === repo.fullName &&
      workspace.branch === branch &&
      now - Date.parse(workspace.createdAt) < CLONE_IN_FLIGHT_MS
  );
  const stale = new Set(clones.filter((workspace) => workspace !== inFlight).map((w) => w.id));
  if (space.workspaceId) stale.add(space.workspaceId);
  for (const id of stale) await sbWorkspaceDelete(target, id);
  if (inFlight) {
    await updateSpace(space.id, { workspaceId: inFlight.id });
    return { ok: true, val: inFlight };
  }
  if (space.workspaceId) await updateSpace(space.id, { workspaceId: null });

  const cloned = await sbWorkspaceClone(target, {
    provider: space.repo.provider,
    repoFullName: repo.fullName,
    ...(space.repo.branch ? { branch: space.repo.branch } : {}),
    ...(options.depth !== undefined ? { depth: options.depth } : {}),
    cloneUrl: cloneUrlFor(space.repo.provider, repo.workspace, repo.repoSlug),
    gitProxy: credential.gitProxy,
  });
  if (!cloned.ok) {
    const failure = clientFailure(cloned.err);
    return { ok: false, status: failure.status, message: failure.message };
  }
  await updateSpace(space.id, { workspaceId: cloned.val.id });
  return { ok: true, val: cloned.val };
}

/** why: named for the chat so the branch can be found again. */
export function chatBranchName(chatId: string): string {
  // why: the id's last group is 48 random bits in a v4 UUID, so no two chats
  // share a branch (the worker answers the same worktree for the same
  // branch).
  return `renkei/${chatId.slice(-12)}`;
}

/**
 * why: several chats in one space each work in a worktree of their own at the
 * same time, so none of them sees another's uncommitted files or branch
 * switches.
 *
 * invariant: asked again for a chat that has one, the worker answers the same
 * worktree.
 */
export async function startChatWorktree(
  space: SpaceRow,
  chatId: string,
  base: WireWorkspace,
  gitProxy?: GitProxy
): Promise<CodeOutcome<WireWorkspace>> {
  const made = await sbWorkspaceWorktree(codeSpaceTarget(space.id), {
    baseId: base.id,
    branch: chatBranchName(chatId),
    ...(space.repo?.branch ? { startBranch: space.repo.branch } : {}),
    ...(gitProxy ? { gitProxy } : {}),
  });
  if (!made.ok) {
    const failure = clientFailure(made.err);
    return { ok: false, status: failure.status, message: failure.message };
  }
  await getDataStore().chats.setWorkspace(chatId, made.val.id);
  return { ok: true, val: made.val };
}

export async function chatWorkspace(
  space: SpaceRow,
  chat: { workspaceId: string | null }
): Promise<WireWorkspace | null> {
  if (!chat.workspaceId || !(await sandboxWorkspacesEnabled())) return null;
  const got = await sbWorkspaceGet(codeSpaceTarget(space.id), chat.workspaceId);
  return got.ok ? got.val : null;
}

/**
 * invariant: the space's base clone, or, named, a chat's worktree. Null when
 * there is none to see.
 */
export async function spaceWorkspace(
  space: SpaceRow,
  workspaceId: string | null = space.workspaceId
): Promise<WireWorkspace | null> {
  if (!workspaceId || !(await sandboxWorkspacesEnabled())) return null;
  const got = await sbWorkspaceGet(codeSpaceTarget(space.id), workspaceId);
  return got.ok ? got.val : null;
}

export async function spaceEnv(space: SpaceRow): Promise<WireEnvVariable[]> {
  if (!(await sandboxWorkspacesEnabled())) return [];
  const listed = await sbEnvList(codeSpaceTarget(space.id));
  return listed.ok ? listed.val : [];
}

/**
 * security: the text is parsed here and only the name/value pairs travel to
 * the worker, which seals them.
 *
 * invariant: lines that were not variables are reported back, so the person
 * sees what did not take.
 */
export async function replaceSpaceEnv(
  space: SpaceRow,
  dotenvText: string
): Promise<CodeOutcome<{ variables: WireEnvVariable[]; problems: string[] }>> {
  if (!(await sandboxWorkspacesEnabled())) {
    return {
      ok: false,
      status: 503,
      message: 'Code workspaces are not enabled for this organization.',
    };
  }
  const parsed = parseDotenv(dotenvText);
  const replaced = await sbEnvReplace(codeSpaceTarget(space.id), parsed.values);
  if (!replaced.ok) {
    const failure = clientFailure(replaced.err);
    return { ok: false, status: failure.status, message: failure.message };
  }
  return { ok: true, val: { variables: replaced.val, problems: parsed.problems } };
}

/** why: best effort; the worker's sweep gets what this misses. */
export async function deleteChatWorktree(
  spaceId: string,
  workspaceId: string | null
): Promise<void> {
  if (!workspaceId || !(await sandboxWorkspacesEnabled())) return;
  await sbWorkspaceDelete(codeSpaceTarget(spaceId), workspaceId);
}

export async function deleteCodeSpace(ownerSubject: string, spaceId: string): Promise<boolean> {
  const space = await getSpaceRow(spaceId);
  if (!space || space.ownerSubject !== ownerSubject) return false;
  const deleted = await deleteSpace(ownerSubject, spaceId);
  if (!deleted) return false;
  // invariant: a local space holds nothing on the sandbox worker.
  if (!space.local && (await sandboxWorkspacesEnabled())) {
    const target = codeSpaceTarget(spaceId);
    // why: best effort, after the row: what the worker still holds expires on
    // its own if this does not reach it.
    if (space.workspaceId) await sbWorkspaceDelete(target, space.workspaceId);
    await sbEnvReplace(target, {});
  }
  return true;
}
