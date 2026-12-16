/**
 * why: one interface over a code space's repository host, GitHub or
 * Bitbucket, so everything above this file is provider-blind.
 *
 * invariant: every method answers `{ok: true, ...}` or `{ok: false, error}`
 * and never throws, the "hide if no token or API failure" shape the rest of
 * the Code pages use (lib/code/github-browse.ts).
 */

import { GITHUB, ATLASSIAN_BITBUCKET } from '@renkei/provider-grants';
import { githubHostAdapter } from './repo-host-github';
import { bitbucketHostAdapter } from './repo-host-bitbucket';

export interface RepoHostContext {
  subject: string;
  origin: string;
}

export interface HostBranch {
  name: string;
  headSha: string;
}

export type HostPullRequestState = 'open' | 'merged' | 'declined' | 'closed';

export interface HostPullRequest {
  number: number;
  title: string;
  state: HostPullRequestState;
  draft: boolean;
  sourceBranch: string;
  destinationBranch: string;
  author: string;
  updatedAt: string;
  url: string;
}

export interface HostPullRequestDetail extends HostPullRequest {
  description: string;
  /**
   * invariant: the combined CI/checks state for the head commit; null when
   * the host reports none.
   */
  checksState: string | null;
}

export interface HostCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export type HostPipelineState = 'success' | 'failure' | 'running' | 'pending' | 'other';

export interface HostPipelineRun {
  id: string;
  state: HostPipelineState;

  ref: string;
  url: string;
  startedAt: string;
}

export interface RepoHostAdapter {
  listBranches(
    fullName: string
  ): Promise<{ ok: true; branches: HostBranch[] } | { ok: false; error: string }>;
  listPullRequests(
    fullName: string,
    options?: { state?: 'open' | 'closed' | 'all'; max?: number }
  ): Promise<
    { ok: true; pullRequests: HostPullRequest[]; hasMore: boolean } | { ok: false; error: string }
  >;
  getPullRequest(
    fullName: string,
    number: number
  ): Promise<{ ok: true; pullRequest: HostPullRequestDetail } | { ok: false; error: string }>;
  mergePullRequest(
    fullName: string,
    number: number
  ): Promise<{ ok: true; url: string } | { ok: false; error: string }>;
  listCommits(
    fullName: string,
    options?: { ref?: string; max?: number }
  ): Promise<{ ok: true; commits: HostCommit[]; hasMore: boolean } | { ok: false; error: string }>;
  listPipelineRuns(
    fullName: string,
    options?: { branch?: string; max?: number }
  ): Promise<{ ok: true; runs: HostPipelineRun[] } | { ok: false; error: string }>;
}

/**
 * invariant: `provider` is `spaces.repo_provider`, which the space-creation
 * route (app/api/code/spaces/route.ts) writes as the provider-grants constant
 * itself: GITHUB ('github') or ATLASSIAN_BITBUCKET ('atlassian-bitbucket'),
 * never the bare word 'bitbucket'.
 *
 * why: matching against a literal 'bitbucket' here made every real Bitbucket
 * project's Pulls/Commits card read "host not supported".
 * PipelinesSummary/pipelines-access.ts already checked ATLASSIAN_BITBUCKET
 * directly and worked, which is what hid this.
 */
export function hostAdapterFor(provider: string, context: RepoHostContext): RepoHostAdapter | null {
  if (provider === GITHUB) return githubHostAdapter(context);
  if (provider === ATLASSIAN_BITBUCKET) return bitbucketHostAdapter(context);
  return null;
}
