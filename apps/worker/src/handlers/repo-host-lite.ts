/**
 * The minimal GitHub/Bitbucket REST calls the PR-pipeline-events worker
 * needs: re-fetch a run/pipeline's authoritative conclusion (never trust
 * the webhook payload's own — apps/web/app/api/webhooks/*'s same
 * rationale) and merge a pull request. A small, self-contained subset
 * of apps/web/lib/code/repo-host.ts's RepoHostAdapter — this worker
 * cannot import apps/web's Next.js internals, so this is its own copy
 * of just what it needs, against the same REST APIs.
 *
 * Every call rides the subscriber's grant fetcher: the delegate behind it
 * attaches the credential (docs/delegate-key-design.md), so no header
 * here carries one.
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

/**
 * A workflow run as GitHub reports it: its conclusion, the workflow's
 * name, the run's page, which attempt it is and the commit it ran on.
 */
export async function readGitHubWorkflowRun(
  auth: AuthedFetch,
  target: RepoTarget,
  runId: string
): Promise<{
  conclusion: PipelineConclusion;
  name: string;
  url: string;
  /** 1 for a first run; a re-run keeps the run's id and counts up. */
  attempt: number;
  headSha: string;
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
    headSha: text(record.head_sha),
  };
}

export async function getGitHubWorkflowRunConclusion(
  auth: AuthedFetch,
  target: RepoTarget,
  runId: string
): Promise<PipelineConclusion | null> {
  return (await readGitHubWorkflowRun(auth, target, runId))?.conclusion ?? null;
}

/** A review as the host keeps it: lower-cased state (approved, changes_requested, commented, …). */
export interface HostReview {
  state: string;
  reviewer: string;
  body: string;
  url: string;
}

/** One submitted review of a pull request, read back from GitHub rather than taken from a delivery. */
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
 * Bitbucket has no single "get this pipeline" call keyed by commit —
 * pipelines are their own resource, keyed by uuid, and a webhook
 * delivery about a PR names a commit, not a pipeline uuid. Build
 * statuses (what Pipelines itself posts back to the commit as it runs)
 * are the resource actually keyed by commit, so this reads those
 * instead: any INPROGRESS status keeps the PR "running"; failing that,
 * any FAILED status is the conclusion; failing that, one or more
 * SUCCESSFUL statuses (and none pending) is "success". No statuses at
 * all reads as "pending" rather than guessing.
 *
 * A run started again leaves the earlier run's status on the commit
 * beside its own, so a status that had ended before the newest one was
 * made is an earlier run's and is left out (`standingStatuses`): a
 * re-run that passes reads as passed, not as the failure it repeats.
 */
/** Where a commit's build statuses stand, and when the last of them changed. */
export interface BitbucketCommitStatus {
  conclusion: PipelineConclusion;
  /**
   * The latest `updated_on` among the statuses ('' with none): what tells
   * a second run on the same commit from the first.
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
  const statuses = standingStatuses(arr(rec(body).values).map(rec));
  const states = statuses.map((status) => text(status.state).toUpperCase());
  // ISO timestamps from one host compare as text.
  const updatedOn =
    statuses
      .map((status) => text(status.updated_on))
      .sort()
      .pop() ?? '';
  const conclusion = bitbucketConclusion(states);
  return { conclusion, updatedOn };
}

const ENDED_STATES = new Set(['SUCCESSFUL', 'FAILED', 'STOPPED']);

/**
 * The statuses that say how the commit stands now: all of them, less those
 * of a run that had ended before the newest status was made — the runs a
 * re-run or a second trigger replaced. Two pipelines started side by side
 * both stand, each ending after the other began; statuses with no dates
 * all stand.
 */
export function standingStatuses(statuses: Record<string, unknown>[]): Record<string, unknown>[] {
  // ISO timestamps from one host compare as text.
  const newest =
    statuses
      .map((status) => text(status.created_on))
      .sort()
      .pop() ?? '';
  if (!newest) return statuses;
  return statuses.filter((status) => {
    const ended = ENDED_STATES.has(text(status.state).toUpperCase());
    const updatedOn = text(status.updated_on);
    return !(ended && updatedOn && updatedOn < newest);
  });
}

/** The states of a commit's build statuses, folded into one conclusion. */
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
 * Where one reviewer stands on a Bitbucket pull request, from the pull
 * request's own participants (Bitbucket keeps no review object): approved,
 * changes_requested, or null when they are not (or no longer) either.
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

/** Where a pull request stands on its host, and who closed it. */
export interface HostPullRequestState {
  state: 'open' | 'merged' | 'declined';
  /** Who merged or declined it; empty while it is open or when the host does not say. */
  by: string;
  /** Why it was declined, in the words of whoever declined it; empty when none were given. */
  reason: string;
  url: string;
  /** The branch it goes, or went, into. */
  branch: string;
  /** The commit the merge made on that branch; empty unless it is merged and the host says. */
  mergeCommit: string;
}

/** A GitHub pull request's state, read back rather than taken from a delivery. */
export async function readGitHubPullRequestState(
  auth: AuthedFetch,
  target: RepoTarget,
  prNumber: number
): Promise<HostPullRequestState | null> {
  const response = await auth(`https://api.github.com/repos/${target.fullName}/pulls/${prNumber}`, {
    headers: GITHUB_HEADERS,
  });
  if (!response.ok) return null;
  const record = rec(await response.json().catch(() => null));
  const raw = text(record.state);
  if (!raw) return null;
  const merged = record.merged === true;
  return {
    // GitHub closes a pull request without merging where Bitbucket declines one.
    state: merged ? 'merged' : raw === 'open' ? 'open' : 'declined',
    // GitHub names who merged, not who closed.
    by: text(rec(record.merged_by).login),
    reason: '',
    url: text(record.html_url),
    branch: text(rec(record.base).ref),
    mergeCommit: merged ? text(record.merge_commit_sha) : '',
  };
}

/** A Bitbucket pull request's state, read back rather than taken from a delivery. */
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
    // A superseded pull request is closed without merging, as a declined one is.
    state: raw === 'MERGED' ? 'merged' : raw === 'OPEN' ? 'open' : 'declined',
    by: text(rec(record.closed_by).display_name),
    reason: text(record.reason),
    url: text(rec(rec(record.links).html).href),
    branch: text(rec(rec(record.destination).branch).name),
    mergeCommit: raw === 'MERGED' ? text(rec(record.merge_commit).hash) : '',
  };
}

/**
 * One comment on a Bitbucket pull request, read back, as the review it
 * is to a watching chat; null when it is gone or cannot be read.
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
