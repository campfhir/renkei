/**
 * Cleaning up after a chat's work: which branches a chat may delete, and
 * deleting one on the project's host (code_git_cleanup_branch,
 * git-tools.ts, makes the call and takes the local branch and worktree
 * with it).
 *
 * A chat may delete only branches named for it — deterministic names, so
 * the rule needs no record of who made what: its own branch
 * (`renkei/<last 12 of the chat id>`, projects.ts's chatBranchName) and
 * any branch starting with it and a dash (`renkei/abcdef123456-sub-…`, a
 * sub-agent's, delegate.ts's subagentBranchName; `renkei/abcdef123456-fix-login`,
 * one the chat made). Every other branch — the project's base branch,
 * another chat's, a person's, `renkei/pipeline` — is refused. So is a
 * branch with an open pull request: deleting its source branch closes the
 * pull request on the host.
 *
 * The remote half goes through the host's API with the chatting person's
 * own grant, as bitbucket_delete_branch does; a branch already gone is
 * not an error.
 */

import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import { ghJson } from '@/lib/mcp-tools/github/client';
import { bbJson } from '@/lib/mcp-tools/bitbucket/client';
import { githubAuthOf } from './github-browse';
import { bitbucketAuthOf } from './bitbucket-browse';
import { ownerRepoOf } from './github-actions';
import { repoBase } from './bitbucket-pipelines';
import { chatBranchName } from './projects';

/** Why the chat may not delete this branch; null when it may. */
export function cleanupRefusal(input: {
  branch: string;
  chatId: string;
  /** The project's base branch, never deleted. */
  baseBranch: string | null;
  /** Source branches of the repository's open pull requests. */
  openPullRequestBranches: string[];
}): string | null {
  const own = chatBranchName(input.chatId);
  const { branch } = input;
  if (!branch) return 'Name the branch to clean up.';
  if (branch === input.baseBranch)
    return `${branch} is the project’s base branch; it is never deleted.`;
  if (branch !== own && !branch.startsWith(`${own}-`)) {
    return (
      `${branch} is not this chat’s: a chat cleans up only its own branch, ${own}, and branches ` +
      `named ${own}-…. Name the branches you make that way so they can be cleaned up.`
    );
  }
  if (input.openPullRequestBranches.includes(branch)) {
    return `${branch} has an open pull request; deleting it would close that pull request. Merge or close it first.`;
  }
  return null;
}

export type RemoteDeletion = { ok: true; existed: boolean } | { ok: false; error: string };

/** Delete one branch on the host, with the person's grant; a branch already gone answers existed: false. */
export async function deleteRemoteBranch(input: {
  provider: string;
  repoFullName: string;
  branch: string;
  subject: string;
  origin: string;
}): Promise<RemoteDeletion> {
  const context = { subject: input.subject, origin: input.origin };
  const gone = (error: string) => /\b(404|422)\b|not found|reference does not exist/i.test(error);
  if (input.provider === GITHUB) {
    const target = ownerRepoOf(input.repoFullName);
    if (!target) return { ok: false, error: 'The repository name is not usable.' };
    const deleted = await ghJson(
      githubAuthOf(context),
      ['repository:write'],
      `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/git/refs/heads/${input.branch
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`,
      { method: 'DELETE' }
    );
    if (deleted.ok) return { ok: true, existed: true };
    return gone(deleted.error) ? { ok: true, existed: false } : deleted;
  }
  if (input.provider === ATLASSIAN_BITBUCKET) {
    const base = repoBase(input.repoFullName);
    if (!base) return { ok: false, error: 'The repository name is not usable.' };
    const deleted = await bbJson(
      bitbucketAuthOf(context),
      ['repository:write'],
      `${base}/refs/branches/${encodeURIComponent(input.branch)}`,
      { method: 'DELETE' }
    );
    if (deleted.ok) return { ok: true, existed: true };
    return gone(deleted.error) ? { ok: true, existed: false } : deleted;
  }
  return { ok: false, error: 'This project’s host is not supported.' };
}
