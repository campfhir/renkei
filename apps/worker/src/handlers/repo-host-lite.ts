/**
 * security: a run's or pipeline's conclusion is re-fetched from the host,
 * never taken from the webhook payload (the same rationale as
 * apps/web/app/api/webhooks/*). Every call rides the subscriber's grant
 * fetcher: the delegate behind it attaches the credential
 * (docs/delegate-key-design.md), so no header here carries one.
 *
 * why: a small copy of part of apps/web/lib/code/repo-host.ts's
 * RepoHostAdapter, against the same REST APIs, because this worker cannot
 * import apps/web's Next.js internals.
 */

import type { AuthedFetch } from '@renkei/delegate-client';
import { isRecord } from '@renkei/guards';

export type PipelineConclusion = 'success' | 'failure' | 'running' | 'pending' | 'other';

interface RepoTarget {
  fullName: string;
}

function rec(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const GITHUB_HEADERS: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function runConclusion(status: string, conclusion: string): PipelineConclusion {
  if (status && status !== 'completed') return 'running';
  if (conclusion === 'success') return 'success';
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'action_required') {
    return 'failure';
  }
  if (!conclusion) return 'pending';
  return 'other';
}

export async function readGitHubWorkflowRun(
  auth: AuthedFetch,
  target: RepoTarget,
  runId: string
): Promise<{
  conclusion: PipelineConclusion;
  name: string;
  url: string;
  /** vendor: 1 for a first run; a re-run keeps the run's id and counts up. */
  attempt: number;
} | null> {
  const response = await auth(
    `https://api.github.com/repos/${target.fullName}/actions/runs/${runId}`,
    {
      headers: GITHUB_HEADERS,
    }
  );
  if (!response.ok) return null;
  const body: unknown = await response.json().catch(() => null);
  const record = rec(body);
  return {
    conclusion: runConclusion(text(record.status), text(record.conclusion)),
    name: text(record.name),
    url: text(record.html_url),
    attempt: typeof record.run_attempt === 'number' ? record.run_attempt : 1,
  };
}

export async function getGitHubWorkflowRunConclusion(
  auth: AuthedFetch,
  target: RepoTarget,
  runId: string
): Promise<PipelineConclusion | null> {
  return (await readGitHubWorkflowRun(auth, target, runId))?.conclusion ?? null;
}

/** invariant: the state is lower-cased (approved, changes_requested, commented, …). */
export interface HostReview {
  state: string;
  reviewer: string;
  body: string;
  url: string;
}

/** security: read back from GitHub rather than taken from a delivery. */
export async function getGitHubReview(
  auth: AuthedFetch,
  target: RepoTarget,
  prNumber: number,
  reviewId: string
): Promise<HostReview | null> {
  const response = await auth(
    `https://api.github.com/repos/${target.fullName}/pulls/${prNumber}/reviews/${encodeURIComponent(reviewId)}`,
    { headers: GITHUB_HEADERS }
  );
  if (!response.ok) return null;
  const record = rec(await response.json().catch(() => null));
  const state = text(record.state).toLowerCase();
  if (!state) return null;
  return {
    state,
    reviewer: text(rec(record.user).login),
    body: text(record.body),
    url: text(record.html_url),
  };
}

export async function mergeGitHubPullRequest(
  auth: AuthedFetch,
  target: RepoTarget,
  prNumber: number
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const response = await auth(
    `https://api.github.com/repos/${target.fullName}/pulls/${prNumber}/merge`,
    { method: 'PUT', headers: GITHUB_HEADERS }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    return { ok: false, error: `GitHub API ${response.status}: ${text.slice(0, 300)}` };
  }
  return { ok: true, url: `https://github.com/${target.fullName}/pull/${prNumber}` };
}

const BITBUCKET_HEADERS: Record<string, string> = { Accept: 'application/json' };

/**
 * vendor: Bitbucket has no single "get this pipeline" call keyed by commit.
 * Pipelines are their own resource, keyed by uuid, and a webhook delivery
 * about a PR names a commit, not a pipeline uuid. Build statuses (what
 * Pipelines itself posts back to the commit as it runs) are the resource
 * actually keyed by commit, so those are read instead.
 *
 * why: no statuses at all reads as "pending" rather than guessing.
 */
export interface BitbucketCommitStatus {
  conclusion: PipelineConclusion;
  /**
   * invariant: the latest `updated_on` among the statuses ('' with none). It
   * tells a second run on the same commit from the first.
   */
  updatedOn: string;
}

export async function readBitbucketCommitStatus(
  auth: AuthedFetch,
  target: RepoTarget,
  commitHash: string
): Promise<BitbucketCommitStatus | null> {
  const response = await auth(
    `https://api.bitbucket.org/2.0/repositories/${target.fullName}/commit/${encodeURIComponent(commitHash)}/statuses?pagelen=50`,
    { headers: BITBUCKET_HEADERS }
  );
  if (!response.ok) return null;
  const body: unknown = await response.json().catch(() => null);
  const statuses = arr(rec(body).values).map(rec);
  const states = statuses.map((status) => text(status.state).toUpperCase());
  // why: ISO timestamps from one host compare as text.
  const updatedOn =
    statuses
      .map((status) => text(status.updated_on))
      .sort()
      .pop() ?? '';
  const conclusion = bitbucketConclusion(states);
  return { conclusion, updatedOn };
}

export function bitbucketConclusion(states: string[]): PipelineConclusion {
  if (states.length === 0) return 'pending';
  if (states.some((state) => state === 'INPROGRESS')) return 'running';
  if (states.some((state) => state === 'FAILED' || state === 'STOPPED')) return 'failure';
  if (states.every((state) => state === 'SUCCESSFUL')) return 'success';
  return 'other';
}

export async function mergeBitbucketPullRequest(
  auth: AuthedFetch,
  target: RepoTarget,
  prNumber: number
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const response = await auth(
    `https://api.bitbucket.org/2.0/repositories/${target.fullName}/pullrequests/${prNumber}/merge`,
    { method: 'POST', headers: BITBUCKET_HEADERS }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    return { ok: false, error: `Bitbucket API ${response.status}: ${text.slice(0, 300)}` };
  }
  return { ok: true, url: `https://bitbucket.org/${target.fullName}/pull-requests/${prNumber}` };
}

/**
 * vendor: Bitbucket keeps no review object, so this reads the pull request's
 * own participants.
 *
 * invariant: null when the reviewer has neither approved nor requested
 * changes, or no longer does.
 */
export async function getBitbucketReview(
  auth: AuthedFetch,
  target: RepoTarget,
  prNumber: number,
  reviewerUuid: string
): Promise<HostReview | null> {
  const response = await auth(
    `https://api.bitbucket.org/2.0/repositories/${target.fullName}/pullrequests/${prNumber}`,
    { headers: BITBUCKET_HEADERS }
  );
  if (!response.ok) return null;
  const record = rec(await response.json().catch(() => null));
  const participant = arr(record.participants)
    .map(rec)
    .find((entry) => text(rec(entry.user).uuid) === reviewerUuid);
  if (!participant) return null;
  const state =
    participant.approved === true
      ? 'approved'
      : text(participant.state) === 'changes_requested'
        ? 'changes_requested'
        : '';
  if (!state) return null;
  return {
    state,
    reviewer: text(rec(participant.user).display_name),
    body: '',
    url: text(rec(rec(record.links).html).href),
  };
}

export interface HostPullRequestState {
  state: 'open' | 'merged' | 'declined';
  /** invariant: empty while it is open or when the host does not say. */
  by: string;
  /** invariant: in the words of whoever declined it; empty when none were given. */
  reason: string;
  url: string;
}

/** security: read back rather than taken from a delivery. */
export async function readBitbucketPullRequestState(
  auth: AuthedFetch,
  target: RepoTarget,
  prNumber: number
): Promise<HostPullRequestState | null> {
  const response = await auth(
    `https://api.bitbucket.org/2.0/repositories/${target.fullName}/pullrequests/${prNumber}`,
    { headers: BITBUCKET_HEADERS }
  );
  if (!response.ok) return null;
  const record = rec(await response.json().catch(() => null));
  const raw = text(record.state).toUpperCase();
  if (!raw) return null;
  return {
    // vendor: a superseded pull request is closed without merging, as a
    // declined one is.
    state: raw === 'MERGED' ? 'merged' : raw === 'OPEN' ? 'open' : 'declined',
    by: text(rec(record.closed_by).display_name),
    reason: text(record.reason),
    url: text(rec(rec(record.links).html).href),
  };
}

/**
 * invariant: null when the comment is gone or cannot be read.
 */
export async function getBitbucketComment(
  auth: AuthedFetch,
  target: RepoTarget,
  prNumber: number,
  commentId: number
): Promise<HostReview | null> {
  const response = await auth(
    `https://api.bitbucket.org/2.0/repositories/${target.fullName}/pullrequests/${prNumber}/comments/${commentId}`,
    { headers: BITBUCKET_HEADERS }
  );
  if (!response.ok) return null;
  const record = rec(await response.json().catch(() => null));
  if (record.deleted === true) return null;
  const path = text(rec(record.inline).path);
  const body = text(rec(record.content).raw);
  return {
    state: 'commented',
    reviewer: text(rec(record.user).display_name),
    body: path ? `On ${path}: ${body}` : body,
    url: text(rec(rec(record.links).html).href),
  };
}
