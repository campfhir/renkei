/**
 * A GitHub or Bitbucket webhook delivery — a pipeline outcome or a review
 * on a pull request, and on Bitbucket a comment on it or its being merged
 * or declined — matched against pr_subscriptions and recorded as a
 * pr_pipeline_events row, then acted on per that subscription: an
 * automatic merge on a green pipeline when it asked for one, and, when it
 * asked to wake its chat, the row marked to wake it. Never trusts the
 * delivery's own contents — it re-reads the run, the commit's statuses or
 * the review under the SUBSCRIBER's own token before acting, the same
 * rationale every other webhook handler in this app follows (see e.g.
 * handlers/zoom-events.ts's header comment).
 *
 * GitHub's `workflow_run` payload names the exact PR(s) a run belongs
 * to, so matching narrows to those PR numbers. Bitbucket has no single
 * "pipeline completed" webhook event — commit-status updates
 * (repo:commit_status_updated) are the closest signal, and they name a
 * commit, not a PR — so the Bitbucket path instead re-checks every
 * active subscription for the repository directly (bounded: a repo
 * rarely has more than a handful of subscribed PRs at once), reading
 * each PR's current head commit's build statuses. A review names its
 * pull request on both hosts.
 *
 * A comment reaches the watches that asked for reviews, as a review that
 * commented. A merge or a decline reaches every watch on the pull
 * request and does not end it: the chat is told and judges what is left
 * to do. Only a watch with no chat to tell is ended there.
 *
 * One outcome is recorded once: a redelivery finds its record and does
 * nothing. A delivery that records nothing new for any watch — nobody
 * watches that pull request, it is a redelivery, or the host would not
 * show it to the watcher — is answered 'skipped', which is how it reads
 * on the Events page; 'processed' means a watch heard something. What names an outcome is githubRunKey / bitbucketRunKey — a
 * run and its attempt on GitHub; on Bitbucket, which has no run to name,
 * the head commit, how its statuses stand and, once they have ended, when
 * the last of them changed. So a commit seen while its pipeline was still
 * running is heard from again when it ends, and so is a second run on the
 * same commit.
 *
 * This worker does not open the chat's turn itself: a turn runs in the
 * web app (apps/web/lib/chat/start-turn.ts), so the row is left with
 * wake_state 'pending' and the web app's sweep opens it
 * (apps/web/lib/code/pr-wakes.ts). A chat that has been woken for
 * MAX_FAILURE_WAKES failed pipelines on one pull request is not woken for
 * another: it gets a note saying so instead (chat-note.ts), so a fix that
 * keeps failing cannot spend turns without end.
 *
 * A subscription ends on its own a week after the last thing arrived for
 * it (PR_WATCH_WINDOW_MS; the web app's sweep ends it), so each thing
 * recorded here pushes that end out; and one whose pull request this
 * handler merged is over, and is ended here.
 */

import {
  PR_MAX_FAILURE_WAKES,
  PR_WATCH_WINDOW_MS,
  getDataStore,
  type PrEventKind,
  type PrRecordKind,
  type PrPipelineSubscriptionRecord,
  type PrWakeState,
} from '@renkei/db';
import type { EventHandler } from '../handlers';
import type { ClaimedEvent } from '../queue';
import { logger } from '../logger';
import { whoIs } from '../log-actor';
import { GITHUB, ATLASSIAN_BITBUCKET } from '@renkei/provider-grants';
import type { AuthedFetch } from '@renkei/delegate-client';
import { resolveGitHubSubjectAccess, resolveBitbucketSubjectAccess } from './repo-access';
import {
  readGitHubWorkflowRun,
  getGitHubReview,
  mergeGitHubPullRequest,
  readBitbucketCommitStatus,
  getBitbucketReview,
  getBitbucketComment,
  readBitbucketPullRequestState,
  mergeBitbucketPullRequest,
  type HostReview,
  type PipelineConclusion,
} from './repo-host-lite';
import { insertChatNote } from './chat-note';
import { isRecord } from '@renkei/guards';

const COMPONENT = 'repo/pr-pipeline-events';

function rec(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

type ActionTaken = 'merged' | 'merge_failed' | null;

type SubscriptionRow = PrPipelineSubscriptionRecord;

/** How many failed pipelines on one pull request wake its chat before it is only told. */
export const MAX_FAILURE_WAKES = PR_MAX_FAILURE_WAKES;

/** The review states that wake a chat; a dismissed or pending review does not. */
const WAKING_REVIEW_STATES = new Set(['approved', 'changes_requested', 'commented']);

/** The longest review text kept with the event (the chat can read the rest on the host). */
const REVIEW_BODY_MAX = 4_000;

function activeSubscriptions(
  provider: string,
  repoFullName: string,
  watching: PrEventKind,
  prNumber?: number
): Promise<SubscriptionRow[]> {
  return getDataStore().codeProjects.listWatchingSubscriptions(
    provider,
    repoFullName,
    watching,
    prNumber
  );
}

/** A redelivery (both GitHub and Bitbucket retry) is a no-op, not a second action. */
function alreadyRecorded(subscriptionId: string, providerRunId: string): Promise<boolean> {
  return getDataStore().codeProjects.hasPrPipelineEvent(subscriptionId, providerRunId);
}

function capNote(repoFullName: string, prNumber: number): string {
  return (
    `The pipeline failed again for pull request #${prNumber} on ${repoFullName}. This chat has ` +
    `been woken for ${MAX_FAILURE_WAKES} failed pipelines on it already, so it was not woken for ` +
    `this one — look at the failing run, then ask here to carry on.`
  );
}

/** Something arrived for the subscription: its week starts again. */
function keepWatching(subscription: SubscriptionRow): Promise<void> {
  return getDataStore().codeProjects.extendPrSubscription(
    subscription.id,
    new Date(Date.now() + PR_WATCH_WINDOW_MS)
  );
}

/** Ended: a pipeline that passed or failed, which is what a chat is woken for. */
export function isTerminal(conclusion: PipelineConclusion): boolean {
  return conclusion === 'success' || conclusion === 'failure';
}

/**
 * What names one GitHub run's outcome. A re-run keeps the run's id and
 * counts its attempt up, so each attempt after the first is its own.
 */
export function githubRunKey(runId: string, attempt: number): string {
  return attempt > 1 ? `${runId}:${attempt}` : runId;
}

/**
 * What names one outcome on a Bitbucket commit: the commit and how its
 * statuses stand, so "running" does not stand in for the "success" that
 * follows it; and for an ended pipeline, when the last status changed, so
 * a second run on the same commit is not taken for the first.
 */
export function bitbucketRunKey(
  head: string,
  conclusion: PipelineConclusion,
  updatedOn: string
): string {
  return isTerminal(conclusion) ? `${head}:${conclusion}:${updatedOn}` : `${head}:${conclusion}`;
}

/**
 * Whether a recorded event is to wake its chat: never for a subscription
 * that did not ask or has no chat, nor for a pipeline still running; a
 * failed pipeline past the cap is 'skipped' (and the chat told).
 */
async function wakeFor(
  subscription: SubscriptionRow,
  kind: PrRecordKind,
  conclusion: string
): Promise<PrWakeState | null> {
  if (!subscription.wakeChat || !subscription.chatId) return null;
  if (kind === 'pipeline' && conclusion === 'failure') {
    const woken = await getDataStore().codeProjects.countPrWakes(
      subscription.id,
      'pipeline',
      'failure'
    );
    return woken >= MAX_FAILURE_WAKES ? 'skipped' : 'pending';
  }
  return 'pending';
}

async function tellCapReached(subscription: SubscriptionRow): Promise<void> {
  if (!subscription.chatId) return;
  try {
    await insertChatNote(
      subscription.chatId,
      capNote(subscription.repoFullName, subscription.prNumber)
    );
  } catch (error) {
    logger.warn(
      "pull request #{pr} on {repo} failed its pipeline again past the wake limit, and the note saying so was not posted into {actor}'s chat; nobody was told: {error}",
      {
        component: COMPONENT,
        ...(await whoIs(subscription.subscriberSubject)),
        pr: subscription.prNumber,
        repo: subscription.repoFullName,
        chatId: subscription.chatId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

async function actOnSubscription(
  provider: typeof GITHUB | typeof ATLASSIAN_BITBUCKET,
  subscription: SubscriptionRow,
  providerRunId: string,
  conclusion: PipelineConclusion,
  rawPayload: unknown,
  detail: Record<string, unknown>
): Promise<boolean> {
  if (await alreadyRecorded(subscription.id, providerRunId)) return false;
  const record = (actionTaken: ActionTaken, wakeState: PrWakeState | null) =>
    getDataStore().codeProjects.recordPrPipelineEvent({
      subscriptionId: subscription.id,
      providerRunId,
      conclusion,
      rawPayload,
      actionTaken,
      kind: 'pipeline',
      detail,
      wakeState,
    });
  if (!isTerminal(conclusion)) {
    await record(null, null);
    await keepWatching(subscription);
    return true;
  }

  let actionTaken: ActionTaken = null;
  const target = { fullName: subscription.repoFullName };
  const about = {
    component: COMPONENT,
    ...(await whoIs(subscription.subscriberSubject)),
    pr: subscription.prNumber,
    repo: subscription.repoFullName,
  };

  if (conclusion === 'success' && subscription.autoMerge) {
    const access =
      provider === GITHUB
        ? await resolveGitHubSubjectAccess(subscription.subscriberSubject)
        : await resolveBitbucketSubjectAccess(subscription.subscriberSubject);
    const merged = access
      ? provider === GITHUB
        ? await mergeGitHubPullRequest(access.auth, target, subscription.prNumber)
        : await mergeBitbucketPullRequest(access.auth, target, subscription.prNumber)
      : { ok: false as const, error: 'The subscriber has no live grant for this host.' };
    if (merged.ok) {
      actionTaken = 'merged';
      logger.info(
        "{actor}'s subscription merged pull request #{pr} on {repo} after its pipeline went green",
        about
      );
    } else {
      actionTaken = 'merge_failed';
      logger.warn(
        "{actor}'s subscription could not merge pull request #{pr} on {repo} after a green pipeline; the pull request stays open: {error}",
        { ...about, error: merged.error }
      );
    }
  }

  const wakeState = await wakeFor(subscription, 'pipeline', conclusion);
  await record(actionTaken, wakeState);
  // Merged here: nothing more is to come. The event still wakes the chat.
  if (actionTaken === 'merged') {
    await getDataStore().codeProjects.endPrSubscription(subscription.id, 'resolved');
  } else {
    await keepWatching(subscription);
  }
  if (wakeState === 'skipped') await tellCapReached(subscription);
  return true;
}

/** Record a review a subscription watches, read back from the host, and mark its chat to wake. */
async function actOnReview(
  subscription: SubscriptionRow,
  providerReviewId: string,
  review: HostReview,
  rawPayload: unknown
): Promise<boolean> {
  if (await alreadyRecorded(subscription.id, providerReviewId)) return false;
  const wakeState = WAKING_REVIEW_STATES.has(review.state)
    ? await wakeFor(subscription, 'review', review.state)
    : null;
  await getDataStore().codeProjects.recordPrPipelineEvent({
    subscriptionId: subscription.id,
    providerRunId: providerReviewId,
    conclusion: review.state,
    rawPayload,
    actionTaken: null,
    kind: 'review',
    detail: {
      reviewer: review.reviewer,
      ...(review.body ? { body: review.body.slice(0, REVIEW_BODY_MAX) } : {}),
      ...(review.url ? { url: review.url } : {}),
    },
    wakeState,
  });
  await keepWatching(subscription);
  return true;
}

export function parseGitHubWorkflowRun(
  payload: Record<string, unknown>
): { repoFullName: string; runId: string; prNumbers: number[] } | null {
  if (payload.action !== 'completed') return null;
  const repository = rec(payload.repository);
  const workflowRun = rec(payload.workflow_run);
  const repoFullName = typeof repository.full_name === 'string' ? repository.full_name : '';
  const runId = typeof workflowRun.id === 'number' ? String(workflowRun.id) : '';
  if (!repoFullName || !runId) return null;
  const prNumbers = arr(workflowRun.pull_requests)
    .map((entry) => rec(entry).number)
    .filter((value): value is number => typeof value === 'number');
  return { repoFullName, runId, prNumbers };
}

export function createGitHubPrPipelineHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const parsed = parseGitHubWorkflowRun(rec(event.payload));
    if (!parsed || parsed.prNumbers.length === 0) return 'skipped';

    const candidates = (
      await Promise.all(
        parsed.prNumbers.map((number) =>
          activeSubscriptions(GITHUB, parsed.repoFullName, 'pipeline', number)
        )
      )
    ).flat();
    if (candidates.length === 0) return 'skipped';

    let heard = false;
    for (const subscription of candidates) {
      const access = await resolveGitHubSubjectAccess(subscription.subscriberSubject);
      if (!access) continue;
      const run = await readGitHubWorkflowRun(
        access.auth,
        { fullName: parsed.repoFullName },
        parsed.runId
      );
      if (!run) continue;
      heard =
        (await actOnSubscription(
          GITHUB,
          subscription,
          githubRunKey(parsed.runId, run.attempt),
          run.conclusion,
          event.payload,
          {
            ...(run.name ? { workflow: run.name } : {}),
            ...(run.url ? { url: run.url } : {}),
          }
        )) || heard;
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}

/**
 * A Bitbucket delivery matched a watch and nothing came of it. Said out
 * loud: on the Events page the event only reads "skipped".
 */
async function unheard(subscription: SubscriptionRow, what: string, why: string): Promise<void> {
  logger.warn(
    `Bitbucket sent a ${what} for pull request #{pr} on {repo}, but ${why}; the watch heard nothing of it`,
    {
      component: COMPONENT,
      ...(await whoIs(subscription.subscriberSubject)),
      pr: subscription.prNumber,
      repo: subscription.repoFullName,
    }
  );
}

export function parseBitbucketRepoFullName(payload: Record<string, unknown>): string | null {
  const repository = rec(payload.repository);
  const fullName = typeof repository.full_name === 'string' ? repository.full_name : '';
  return fullName || null;
}

async function bitbucketPrHead(
  auth: AuthedFetch,
  repoFullName: string,
  prNumber: number
): Promise<string | null> {
  const response = await auth(
    `https://api.bitbucket.org/2.0/repositories/${repoFullName}/pullrequests/${prNumber}`,
    { headers: { Accept: 'application/json' } }
  );
  if (!response.ok) return null;
  const body: unknown = await response.json().catch(() => null);
  const commit = rec(rec(rec(body).source).commit);
  return typeof commit.hash === 'string' ? commit.hash : null;
}

export function createBitbucketPrPipelineHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const repoFullName = parseBitbucketRepoFullName(rec(event.payload));
    if (!repoFullName) return 'skipped';

    const candidates = await activeSubscriptions(ATLASSIAN_BITBUCKET, repoFullName, 'pipeline');
    if (candidates.length === 0) {
      logger.debug(
        'Bitbucket reported a build status on {repo}, where no pull request is being watched; skipped',
        { component: COMPONENT, repo: repoFullName }
      );
      return 'skipped';
    }

    let heard = false;
    for (const subscription of candidates) {
      const access = await resolveBitbucketSubjectAccess(subscription.subscriberSubject);
      if (!access) {
        await unheard(subscription, 'pipeline status', '{actor} has no live Bitbucket connection');
        continue;
      }
      const head = await bitbucketPrHead(access.auth, repoFullName, subscription.prNumber);
      if (!head) {
        await unheard(
          subscription,
          'pipeline status',
          "Bitbucket would not show the pull request under {actor}'s connection"
        );
        continue;
      }
      const status = await readBitbucketCommitStatus(access.auth, { fullName: repoFullName }, head);
      if (!status) {
        await unheard(
          subscription,
          'pipeline status',
          "Bitbucket would not show the commit's build statuses under {actor}'s connection"
        );
        continue;
      }
      logger.info(
        'Bitbucket reported a build status on {repo}; pull request #{pr}, watched by {actor}, now reads {conclusion}',
        {
          component: COMPONENT,
          ...(await whoIs(subscription.subscriberSubject)),
          pr: subscription.prNumber,
          repo: repoFullName,
          commit: head,
          conclusion: status.conclusion,
        }
      );
      heard =
        (await actOnSubscription(
          ATLASSIAN_BITBUCKET,
          subscription,
          bitbucketRunKey(head, status.conclusion, status.updatedOn),
          status.conclusion,
          event.payload,
          { commit: head }
        )) || heard;
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}

/** The repository, pull request and review a GitHub `pull_request_review` delivery names. */
export function parseGitHubReview(
  payload: Record<string, unknown>
): { repoFullName: string; prNumber: number; reviewId: string } | null {
  if (payload.action !== 'submitted') return null;
  const repoFullName = rec(payload.repository).full_name;
  const prNumber = rec(payload.pull_request).number;
  const reviewId = rec(payload.review).id;
  if (typeof repoFullName !== 'string' || !repoFullName) return null;
  if (typeof prNumber !== 'number' || typeof reviewId !== 'number') return null;
  return { repoFullName, prNumber, reviewId: String(reviewId) };
}

export function createGitHubPrReviewHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const parsed = parseGitHubReview(rec(event.payload));
    if (!parsed) return 'skipped';
    const candidates = await activeSubscriptions(
      GITHUB,
      parsed.repoFullName,
      'review',
      parsed.prNumber
    );
    if (candidates.length === 0) return 'skipped';
    let heard = false;
    for (const subscription of candidates) {
      const access = await resolveGitHubSubjectAccess(subscription.subscriberSubject);
      if (!access) continue;
      const review = await getGitHubReview(
        access.auth,
        { fullName: parsed.repoFullName },
        parsed.prNumber,
        parsed.reviewId
      );
      if (!review) continue;
      heard =
        (await actOnReview(subscription, `review:${parsed.reviewId}`, review, event.payload)) ||
        heard;
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}

/**
 * The repository, pull request and reviewer a Bitbucket review delivery
 * (pullrequest:approved, pullrequest:changes_request_created) names, and
 * when — Bitbucket gives a review no id, so the reviewer and that moment
 * stand in for one.
 */
export function parseBitbucketReview(
  payload: Record<string, unknown>
): { repoFullName: string; prNumber: number; reviewerUuid: string; at: string } | null {
  const repoFullName = rec(payload.repository).full_name;
  const prNumber = rec(payload.pullrequest).id;
  const review = isRecord(payload.approval) ? payload.approval : rec(payload.changes_request);
  const reviewerUuid = rec(review.user).uuid ?? rec(payload.actor).uuid;
  const at = review.date;
  if (typeof repoFullName !== 'string' || !repoFullName) return null;
  if (typeof prNumber !== 'number' || typeof reviewerUuid !== 'string' || !reviewerUuid) {
    return null;
  }
  return { repoFullName, prNumber, reviewerUuid, at: typeof at === 'string' ? at : '' };
}

export function createBitbucketPrReviewHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const parsed = parseBitbucketReview(rec(event.payload));
    if (!parsed) return 'skipped';
    const candidates = await activeSubscriptions(
      ATLASSIAN_BITBUCKET,
      parsed.repoFullName,
      'review',
      parsed.prNumber
    );
    if (candidates.length === 0) return 'skipped';
    let heard = false;
    for (const subscription of candidates) {
      const access = await resolveBitbucketSubjectAccess(subscription.subscriberSubject);
      if (!access) {
        await unheard(subscription, 'review', '{actor} has no live Bitbucket connection');
        continue;
      }
      const review = await getBitbucketReview(
        access.auth,
        { fullName: parsed.repoFullName },
        parsed.prNumber,
        parsed.reviewerUuid
      );
      if (!review) {
        await unheard(
          subscription,
          'review',
          "Bitbucket would not show the review under {actor}'s connection"
        );
        continue;
      }
      heard =
        (await actOnReview(
          subscription,
          `review:${parsed.reviewerUuid}:${review.state}:${parsed.at}`,
          review,
          event.payload
        )) || heard;
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}

/** The repository and pull request a Bitbucket pull request delivery names. */
export function parseBitbucketPullRequest(
  payload: Record<string, unknown>
): { repoFullName: string; prNumber: number } | null {
  const repoFullName = rec(payload.repository).full_name;
  const prNumber = rec(payload.pullrequest).id;
  if (typeof repoFullName !== 'string' || !repoFullName || typeof prNumber !== 'number') {
    return null;
  }
  return { repoFullName, prNumber };
}

/** Every active watch on one pull request, whatever it watches, by id once. */
async function everyWatch(
  provider: string,
  repoFullName: string,
  prNumber: number
): Promise<SubscriptionRow[]> {
  const watches = [
    ...(await activeSubscriptions(provider, repoFullName, 'pipeline', prNumber)),
    ...(await activeSubscriptions(provider, repoFullName, 'review', prNumber)),
  ];
  return watches.filter((watch, index) => watches.findIndex((w) => w.id === watch.id) === index);
}

/**
 * A Bitbucket pull request merged or declined (pullrequest:fulfilled,
 * pullrequest:rejected): recorded on every watch of it, as the host now
 * reports it, and the chat marked to wake — it decides whether to stop
 * watching or whether something is left to do.
 */
export function createBitbucketPrClosedHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const parsed = parseBitbucketPullRequest(rec(event.payload));
    if (!parsed) return 'skipped';
    const candidates = await everyWatch(ATLASSIAN_BITBUCKET, parsed.repoFullName, parsed.prNumber);
    if (candidates.length === 0) return 'skipped';
    let heard = false;
    for (const subscription of candidates) {
      const access = await resolveBitbucketSubjectAccess(subscription.subscriberSubject);
      if (!access) {
        await unheard(subscription, 'merge or decline', '{actor} has no live Bitbucket connection');
        continue;
      }
      const read = await readBitbucketPullRequestState(
        access.auth,
        { fullName: parsed.repoFullName },
        parsed.prNumber
      );
      if (!read || read.state === 'open') {
        await unheard(
          subscription,
          'merge or decline',
          read
            ? "Bitbucket shows the pull request still open under {actor}'s connection"
            : "Bitbucket would not show the pull request under {actor}'s connection"
        );
        continue;
      }
      const key = `closed:${read.state}`;
      if (await alreadyRecorded(subscription.id, key)) continue;
      const wakeState = await wakeFor(subscription, 'closed', read.state);
      await getDataStore().codeProjects.recordPrPipelineEvent({
        subscriptionId: subscription.id,
        providerRunId: key,
        conclusion: read.state,
        rawPayload: event.payload,
        actionTaken: null,
        kind: 'closed',
        detail: {
          ...(read.by ? { by: read.by } : {}),
          ...(read.reason ? { reason: read.reason.slice(0, REVIEW_BODY_MAX) } : {}),
          ...(read.url ? { url: read.url } : {}),
        },
        wakeState,
      });
      logger.info(
        'Bitbucket reported pull request #{pr} on {repo}, watched by {actor}, as {conclusion}',
        {
          component: COMPONENT,
          ...(await whoIs(subscription.subscriberSubject)),
          pr: subscription.prNumber,
          repo: parsed.repoFullName,
          conclusion: read.state,
        }
      );
      // A chat judges what is left to do; with none to tell, the watch is over.
      heard = true;
      if (wakeState) await keepWatching(subscription);
      else await getDataStore().codeProjects.endPrSubscription(subscription.id, 'resolved');
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}

/** The repository, pull request and comment a Bitbucket pullrequest:comment_created delivery names. */
export function parseBitbucketComment(
  payload: Record<string, unknown>
): { repoFullName: string; prNumber: number; commentId: number } | null {
  const named = parseBitbucketPullRequest(payload);
  const commentId = rec(payload.comment).id;
  if (!named || typeof commentId !== 'number') return null;
  return { ...named, commentId };
}

/** A comment on a Bitbucket pull request: a review that commented, to the watches that asked for reviews. */
export function createBitbucketPrCommentHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const parsed = parseBitbucketComment(rec(event.payload));
    if (!parsed) return 'skipped';
    const candidates = await activeSubscriptions(
      ATLASSIAN_BITBUCKET,
      parsed.repoFullName,
      'review',
      parsed.prNumber
    );
    if (candidates.length === 0) return 'skipped';
    let heard = false;
    for (const subscription of candidates) {
      const access = await resolveBitbucketSubjectAccess(subscription.subscriberSubject);
      if (!access) {
        await unheard(subscription, 'comment', '{actor} has no live Bitbucket connection');
        continue;
      }
      const comment = await getBitbucketComment(
        access.auth,
        { fullName: parsed.repoFullName },
        parsed.prNumber,
        parsed.commentId
      );
      if (!comment) {
        await unheard(
          subscription,
          'comment',
          "Bitbucket would not show the comment under {actor}'s connection"
        );
        continue;
      }
      heard =
        (await actOnReview(subscription, `comment:${parsed.commentId}`, comment, event.payload)) ||
        heard;
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}
