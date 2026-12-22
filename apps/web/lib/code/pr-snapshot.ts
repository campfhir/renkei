/**
 * A pull request as its host reports it now — state, head commit, every
 * check on that commit, each reviewer's latest standing — read with the
 * chatting person's own grant, for code_pr_status and code_pr_merge's
 * gate (pr-merge-gate.ts).
 *
 * On GitHub a pull request's checks are two things: check runs (what
 * Actions and most apps post) and the older commit statuses; both are
 * read, since the combined-status endpoint alone misses every Actions
 * run. On Bitbucket they are the pull request's build statuses.
 */

import { GITHUB, ATLASSIAN_BITBUCKET } from '@renkei/provider-grants';
import { arr, ghJson, rec, str } from '@/lib/mcp-tools/github/client';
import { bbJson, values } from '@/lib/mcp-tools/bitbucket/client';
import { githubAuthOf } from './github-browse';
import { bitbucketAuthOf } from './bitbucket-browse';
import { ownerRepoOf } from './github-actions';
import { PIPELINES_CONFIG_FILE, repoBase } from './bitbucket-pipelines';
import type { CheckState, PrCheck, PrReview, PrSnapshot } from './pr-merge-gate';

export interface PrHostContext {
  provider: string;
  repoFullName: string;
  subject: string;
  origin: string;
}

type Read = { ok: true; pr: PrSnapshot } | { ok: false; error: string };

/** A GitHub check run's state. */
export function githubCheckRunState(status: string, conclusion: string): CheckState {
  if (status === 'queued' || status === 'waiting' || status === 'requested') return 'pending';
  if (status && status !== 'completed') return 'running';
  if (conclusion === 'success') return 'success';
  if (conclusion === 'neutral' || conclusion === 'skipped') return 'neutral';
  return 'failure';
}

/** A GitHub commit status's (or a Bitbucket build status's) state. */
export function commitStatusState(state: string): CheckState {
  switch (state.toLowerCase()) {
    case 'success':
    case 'successful':
      return 'success';
    case 'pending':
      return 'pending';
    case 'inprogress':
      return 'running';
    default:
      return 'failure';
  }
}

/** Each reviewer's latest review (GitHub lists every one, oldest first); comments do not replace a verdict. */
export function latestReviews(all: PrReview[]): PrReview[] {
  const latest = new Map<string, PrReview>();
  for (const review of all) {
    const before = latest.get(review.reviewer);
    if (review.state === 'commented' && before && before.state !== 'commented') continue;
    latest.set(review.reviewer, review);
  }
  return [...latest.values()];
}

async function readGitHub(context: PrHostContext, number: number): Promise<Read> {
  const target = ownerRepoOf(context.repoFullName);
  if (!target) return { ok: false, error: 'The repository name is not usable.' };
  const auth = githubAuthOf(context);
  const base = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`;
  const scopes = ['pullrequest'];
  const prRead = await ghJson(auth, scopes, `${base}/pulls/${number}`);
  if (!prRead.ok) return prRead;
  const pr = rec(prRead.body);
  const headSha = str(rec(pr.head).sha);
  const [runs, statuses, reviews] = await Promise.all([
    ghJson(auth, scopes, `${base}/commits/${headSha}/check-runs?per_page=100`),
    ghJson(auth, scopes, `${base}/commits/${headSha}/status`),
    ghJson(auth, scopes, `${base}/pulls/${number}/reviews?per_page=100`),
  ]);
  const checks: PrCheck[] = [
    ...(runs.ok
      ? arr(rec(runs.body).check_runs).map((run) => ({
          name: str(run.name),
          state: githubCheckRunState(str(run.status), str(run.conclusion)),
        }))
      : []),
    ...(statuses.ok
      ? arr(rec(statuses.body).statuses).map((status) => ({
          name: str(status.context),
          state: commitStatusState(str(status.state)),
        }))
      : []),
  ];
  return {
    ok: true,
    pr: {
      number,
      title: str(pr.title),
      url: str(pr.html_url),
      state: pr.merged === true ? 'merged' : str(pr.state) === 'open' ? 'open' : 'closed',
      draft: pr.draft === true,
      sourceBranch: str(rec(pr.head).ref),
      destinationBranch: str(rec(pr.base).ref),
      headSha,
      mergeCommit: pr.merged === true ? str(pr.merge_commit_sha) : '',
      mergeable: typeof pr.mergeable === 'boolean' ? pr.mergeable : null,
      checks,
      reviews: reviews.ok
        ? latestReviews(
            arr(reviews.body).map((review) => ({
              reviewer: str(rec(review.user).login),
              state: str(review.state).toLowerCase(),
            }))
          )
        : [],
    },
  };
}

async function readBitbucket(context: PrHostContext, number: number): Promise<Read> {
  const base = repoBase(context.repoFullName);
  if (!base) return { ok: false, error: 'The repository name is not usable.' };
  const auth = bitbucketAuthOf(context);
  const scopes = ['pullrequest'];
  const [prRead, statuses] = await Promise.all([
    bbJson(auth, scopes, `${base}/pullrequests/${number}`),
    bbJson(auth, scopes, `${base}/pullrequests/${number}/statuses?pagelen=50`),
  ]);
  if (!prRead.ok) return prRead;
  const pr = prRead.body;
  const state = str(pr.state).toUpperCase();
  return {
    ok: true,
    pr: {
      number,
      title: str(pr.title),
      url: str(rec(rec(pr.links).html).href),
      state: state === 'MERGED' ? 'merged' : state === 'OPEN' ? 'open' : 'closed',
      draft: pr.draft === true,
      sourceBranch: str(rec(rec(pr.source).branch).name),
      destinationBranch: str(rec(rec(pr.destination).branch).name),
      headSha: str(rec(rec(pr.source).commit).hash),
      mergeCommit: state === 'MERGED' ? str(rec(pr.merge_commit).hash) : '',
      // Bitbucket says nothing about conflicts here; its merge call will.
      mergeable: null,
      checks: statuses.ok
        ? values(statuses.body).map((status) => ({
            name: str(status.name) || str(status.key),
            state: commitStatusState(str(status.state)),
          }))
        : [],
      reviews: (Array.isArray(pr.participants) ? pr.participants.map(rec) : [])
        .map((participant) => ({
          reviewer: str(rec(participant.user).display_name),
          state:
            participant.approved === true
              ? 'approved'
              : str(participant.state) === 'changes_requested'
                ? 'changes_requested'
                : '',
        }))
        .filter((review) => review.state !== ''),
    },
  };
}

export function readPrSnapshot(context: PrHostContext, number: number): Promise<Read> {
  if (context.provider === GITHUB) return readGitHub(context, number);
  if (context.provider === ATLASSIAN_BITBUCKET) return readBitbucket(context, number);
  return Promise.resolve({ ok: false, error: 'This space’s host is not supported.' });
}

/**
 * Whether the commit carries a pipeline's configuration — Bitbucket's
 * `bitbucket-pipelines.yml`, or anything under `.github/workflows` — as
 * its host answers: true when it is there, false when the host says it is
 * not, null when the host could not be asked (so a caller does not take
 * "could not tell" for "none").
 */
export async function hasPipelineConfig(
  context: PrHostContext,
  commit: string
): Promise<boolean | null> {
  const ref = encodeURIComponent(commit);
  let response: Response;
  try {
    if (context.provider === GITHUB) {
      const target = ownerRepoOf(context.repoFullName);
      if (!target) return null;
      response = await githubAuthOf(context).fetch(
        ['repository'],
        `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/.github/workflows?ref=${ref}`
      );
    } else if (context.provider === ATLASSIAN_BITBUCKET) {
      const base = repoBase(context.repoFullName);
      if (!base) return null;
      response = await bitbucketAuthOf(context).fetch(
        ['repository'],
        `${base}/src/${ref}/${PIPELINES_CONFIG_FILE}?format=meta`
      );
    } else {
      return null;
    }
  } catch {
    return null;
  }
  if (response.ok) return true;
  return response.status === 404 ? false : null;
}
