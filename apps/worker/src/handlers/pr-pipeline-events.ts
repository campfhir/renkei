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
 * recorded here pushes that end out.
 *
 * What a watch hears its person hears too, as a notification
 * (pr-notice.ts), whether or not the chat is woken for it.
 *
 * A merge does not end a watch of pipelines: it follows the merge
 * (`follow`), to the pipeline the merge starts on the branch it went into
 * — the deploy, as a rule. Whoever merged it: this handler on a green
 * pipeline, the chat (apps/web/lib/code/pr-tools.ts), or a person on the
 * host, which on GitHub is a `pull_request` delivery and on Bitbucket
 * `pullrequest:fulfilled`. From then on the watch hears the merge commit's
 * pipeline in place of the pull request's: on GitHub every workflow run on
 * that commit, each run its own outcome; on Bitbucket the commit's build
 * statuses. Each outcome wakes the chat. It waits an hour for a pipeline
 * to start and an hour after one ends for another to follow
 * (PR_MERGE_WATCH_WINDOW_MS), and with nothing more it ends, unsaid: a
 * branch with no pipeline starts none.
 */

import {
  PR_MAX_FAILURE_WAKES,
  PR_MERGE_WATCH_WINDOW_MS,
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
  readGitHubPullRequestState,
  mergeBitbucketPullRequest,
  type HostPullRequestState,
  type HostReview,
  type PipelineConclusion,
} from './repo-host-lite';
import { insertChatNote } from './chat-note';
import { notifyWatcher } from './pr-notice';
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
  return getDataStore().codeSpaces.listWatchingSubscriptions(
    provider,
    repoFullName,
    watching,
    prNumber
  );
}

/** A redelivery (both GitHub and Bitbucket retry) is a no-op, not a second action. */
function alreadyRecorded(subscriptionId: string, providerRunId: string): Promise<boolean> {
  return getDataStore().codeSpaces.hasPrPipelineEvent(subscriptionId, providerRunId);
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
  return getDataStore().codeSpaces.extendPrSubscription(
    subscription.id,
    new Date(Date.now() + PR_WATCH_WINDOW_MS)
  );
}

/**
 * The pull request merged: a watch of pipelines moves to the merge's
 * pipeline. False for a watch of reviews alone, a watch with no chat to
 * tell, or a merge the host gave no commit or branch for; the watch is
 * then where it was.
 */
async function follow(
  subscription: SubscriptionRow,
  merge: HostPullRequestState
): Promise<boolean> {
  if (!subscription.watchPipelines || !subscription.wakeChat || !subscription.chatId) return false;
  if (merge.state !== 'merged' || !merge.mergeCommit || !merge.branch) return false;
  return getDataStore().codeSpaces.followPrMerge(
    subscription.id,
    { commit: merge.mergeCommit, branch: merge.branch },
    new Date(Date.now() + PR_MERGE_WATCH_WINDOW_MS)
  );
}

function readPullRequestState(
  provider: typeof GITHUB | typeof ATLASSIAN_BITBUCKET,
  auth: AuthedFetch,
  repoFullName: string,
  prNumber: number
): Promise<HostPullRequestState | null> {
  return provider === GITHUB
    ? readGitHubPullRequestState(auth, { fullName: repoFullName }, prNumber)
    : readBitbucketPullRequestState(auth, { fullName: repoFullName }, prNumber);
}

/** Still going: a pipeline that has neither ended nor been called off. */
function inFlight(conclusion: PipelineConclusion): boolean {
  return conclusion === 'running' || conclusion === 'pending';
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
    const woken = await getDataStore().codeSpaces.countPrWakes(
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
  const record = (
    actionTaken: ActionTaken,
    wakeState: PrWakeState | null,
    more: Record<string, unknown> = {}
  ) =>
    getDataStore().codeSpaces.recordPrPipelineEvent({
      subscriptionId: subscription.id,
      providerRunId,
      conclusion,
      rawPayload,
      actionTaken,
      kind: 'pipeline',
      detail: { ...detail, ...more },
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

  const access =
    conclusion === 'success' && subscription.autoMerge
      ? provider === GITHUB
        ? await resolveGitHubSubjectAccess(subscription.subscriberSubject)
        : await resolveBitbucketSubjectAccess(subscription.subscriberSubject)
      : null;
  if (conclusion === 'success' && subscription.autoMerge) {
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

  // Merged here: the watch goes on to the merge's pipeline when there is
  // one to hear and a chat to tell, and is over otherwise.
  const merge =
    actionTaken === 'merged' && access
      ? await readPullRequestState(
          provider,
          access.auth,
          subscription.repoFullName,
          subscription.prNumber
        )
      : null;
  const following = merge ? await follow(subscription, merge) : false;
  const wakeState = await wakeFor(subscription, 'pipeline', conclusion);
  await record(actionTaken, wakeState, following && merge ? { mergeBranch: merge.branch } : {});
  if (actionTaken === 'merged') {
    if (!following) await getDataStore().codeSpaces.endPrSubscription(subscription.id, 'resolved');
  } else {
    await keepWatching(subscription);
  }
  if (wakeState === 'skipped') await tellCapReached(subscription);
  await notifyWatcher(subscription, { kind: 'pipeline', conclusion, actionTaken, detail });
  return true;
}

/**
 * Record how the pipeline of a merge stands for a watch that followed the
 * merge, and mark its chat to wake when it passed or failed. One still
 * going may run for hours, so the watch waits its week again; one that
 * ended leaves an hour for another to follow it.
 */
async function actOnMergePipeline(
  subscription: SubscriptionRow,
  providerRunId: string,
  conclusion: PipelineConclusion,
  rawPayload: unknown,
  detail: Record<string, unknown>
): Promise<boolean> {
  if (await alreadyRecorded(subscription.id, providerRunId)) return false;
  const wakeState =
    isTerminal(conclusion) && subscription.wakeChat && subscription.chatId ? 'pending' : null;
  const arrival = {
    kind: 'merge_pipeline' as const,
    conclusion,
    actionTaken: null,
    detail: {
      ...detail,
      ...(subscription.mergeBranch ? { branch: subscription.mergeBranch } : {}),
      ...(subscription.mergeCommit ? { commit: subscription.mergeCommit } : {}),
    },
  };
  await getDataStore().codeSpaces.recordPrPipelineEvent({
    subscriptionId: subscription.id,
    providerRunId,
    rawPayload,
    ...arrival,
    wakeState,
  });
  await getDataStore().codeSpaces.setPrSubscriptionExpiry(
    subscription.id,
    new Date(Date.now() + (inFlight(conclusion) ? PR_WATCH_WINDOW_MS : PR_MERGE_WATCH_WINDOW_MS))
  );
  logger.info(
    'The pipeline on {branch} after pull request #{pr} on {repo} merged, watched by {actor}, now reads {conclusion}',
    {
      component: COMPONENT,
      ...(await whoIs(subscription.subscriberSubject)),
      pr: subscription.prNumber,
      repo: subscription.repoFullName,
      branch: subscription.mergeBranch ?? 'its branch',
      commit: subscription.mergeCommit,
      conclusion,
    }
  );
  await notifyWatcher(subscription, arrival);
  return true;
}

/**
 * Record a review a subscription watches, read back from the host, and
 * mark its chat to wake. `login` is the watcher's own on the host: what
 * they (or their chat, as them) wrote themselves is not notified to them.
 */
async function actOnReview(
  subscription: SubscriptionRow,
  providerReviewId: string,
  review: HostReview,
  rawPayload: unknown,
  login: string
): Promise<boolean> {
  if (await alreadyRecorded(subscription.id, providerReviewId)) return false;
  const wakeState = WAKING_REVIEW_STATES.has(review.state)
    ? await wakeFor(subscription, 'review', review.state)
    : null;
  const arrival = {
    kind: 'review' as const,
    conclusion: review.state,
    actionTaken: null,
    detail: {
      reviewer: review.reviewer,
      ...(review.body ? { body: review.body.slice(0, REVIEW_BODY_MAX) } : {}),
      ...(review.url ? { url: review.url } : {}),
    },
  };
  await getDataStore().codeSpaces.recordPrPipelineEvent({
    subscriptionId: subscription.id,
    providerRunId: providerReviewId,
    rawPayload,
    ...arrival,
    wakeState,
  });
  await keepWatching(subscription);
  if (!login || review.reviewer !== login) await notifyWatcher(subscription, arrival);
  return true;
}

/** The moments of a workflow run GitHub delivers. */
const RUN_ACTIONS = new Set(['requested', 'in_progress', 'completed']);

export function parseGitHubWorkflowRun(payload: Record<string, unknown>): {
  repoFullName: string;
  runId: string;
  prNumbers: number[];
  /** Whether the run has ended; one still going matters only to a watch of a merge. */
  completed: boolean;
  /** The commit it runs on: a merge's, for the run a merge starts. */
  headSha: string;
} | null {
  if (typeof payload.action !== 'string' || !RUN_ACTIONS.has(payload.action)) return null;
  const repository = rec(payload.repository);
  const workflowRun = rec(payload.workflow_run);
  const repoFullName = typeof repository.full_name === 'string' ? repository.full_name : '';
  const runId = typeof workflowRun.id === 'number' ? String(workflowRun.id) : '';
  if (!repoFullName || !runId) return null;
  const prNumbers = arr(workflowRun.pull_requests)
    .map((entry) => rec(entry).number)
    .filter((value): value is number => typeof value === 'number');
  return {
    repoFullName,
    runId,
    prNumbers,
    completed: payload.action === 'completed',
    headSha: typeof workflowRun.head_sha === 'string' ? workflowRun.head_sha : '',
  };
}

/**
 * What names one outcome of a merge's pipeline: the run (or the commit's
 * statuses) as a pull request's is named, and while it is still going,
 * how it stands — so "running" is not taken for the end that follows.
 */
export function mergeRunKey(runKey: string, conclusion: PipelineConclusion): string {
  return inFlight(conclusion) ? `${runKey}:${conclusion}` : runKey;
}

export function createGitHubPrPipelineHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const parsed = parseGitHubWorkflowRun(rec(event.payload));
    if (!parsed) return 'skipped';

    // A pull request's own pipeline is heard when it ends.
    const candidates = parsed.completed
      ? (
          await Promise.all(
            parsed.prNumbers.map((number) =>
              activeSubscriptions(GITHUB, parsed.repoFullName, 'pipeline', number)
            )
          )
        ).flat()
      : [];
    // The run a merge started is on the merge's commit, and names no pull request.
    const merges = parsed.headSha
      ? await getDataStore().codeSpaces.listMergeWatches(
          GITHUB,
          parsed.repoFullName,
          parsed.headSha
        )
      : [];
    if (candidates.length === 0 && merges.length === 0) return 'skipped';

    let heard = false;
    for (const subscription of [...candidates, ...merges]) {
      const access = await resolveGitHubSubjectAccess(subscription.subscriberSubject);
      if (!access) continue;
      const run = await readGitHubWorkflowRun(
        access.auth,
        { fullName: parsed.repoFullName },
        parsed.runId
      );
      if (!run) continue;
      const detail = {
        ...(run.name ? { workflow: run.name } : {}),
        ...(run.url ? { url: run.url } : {}),
      };
      const runKey = githubRunKey(parsed.runId, run.attempt);
      if (subscription.mergeCommit) {
        // The delivery only pointed here: the run GitHub shows must be on the merge's commit.
        if (run.headSha !== subscription.mergeCommit) continue;
        heard =
          (await actOnMergePipeline(
            subscription,
            mergeRunKey(runKey, run.conclusion),
            run.conclusion,
            event.payload,
            detail
          )) || heard;
        continue;
      }
      heard =
        (await actOnSubscription(
          GITHUB,
          subscription,
          runKey,
          run.conclusion,
          event.payload,
          detail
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

/**
 * The commit a Bitbucket build status delivery is about ('' when it does
 * not say): its own `commit.hash`, or the end of its commit link.
 */
export function parseBitbucketStatusCommit(payload: Record<string, unknown>): string {
  const status = rec(payload.commit_status);
  const hash = rec(status.commit).hash;
  if (typeof hash === 'string' && hash) return hash;
  const href = rec(rec(status.links).commit).href;
  return typeof href === 'string' ? (/\/commit\/([0-9a-f]{7,40})$/i.exec(href)?.[1] ?? '') : '';
}

/** Whether two commit ids name one commit: Bitbucket gives a merge's commit shortened. */
function sameCommit(left: string, right: string): boolean {
  return left.startsWith(right) || right.startsWith(left);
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
    // A status names a commit and no pull request, so each merge watched
    // on the repository has its own commit's statuses read — when this
    // status is on that commit, or does not say which it is on: one about
    // another commit would only have an old outcome read again as news.
    const about = parseBitbucketStatusCommit(rec(event.payload));
    const merges = (
      await getDataStore().codeSpaces.listMergeWatches(ATLASSIAN_BITBUCKET, repoFullName)
    ).filter(
      (subscription) =>
        !about || (subscription.mergeCommit && sameCommit(subscription.mergeCommit, about))
    );
    if (candidates.length === 0 && merges.length === 0) {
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
    for (const subscription of merges) {
      const commit = subscription.mergeCommit;
      if (!commit) continue;
      const access = await resolveBitbucketSubjectAccess(subscription.subscriberSubject);
      if (!access) {
        await unheard(subscription, 'pipeline status', '{actor} has no live Bitbucket connection');
        continue;
      }
      const status = await readBitbucketCommitStatus(
        access.auth,
        { fullName: repoFullName },
        commit
      );
      if (!status) {
        await unheard(
          subscription,
          'pipeline status',
          "Bitbucket would not show the merge commit's build statuses under {actor}'s connection"
        );
        continue;
      }
      // No status on the merge's commit yet: this delivery was about another commit.
      if (status.conclusion === 'pending') continue;
      heard =
        (await actOnMergePipeline(
          subscription,
          bitbucketRunKey(commit, status.conclusion, status.updatedOn),
          status.conclusion,
          event.payload,
          {}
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
        (await actOnReview(
          subscription,
          `review:${parsed.reviewId}`,
          review,
          event.payload,
          access.login
        )) || heard;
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
          event.payload,
          access.login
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

/** Every active watch on one pull request, whatever it watches and wherever it has got to, by id once. */
async function everyWatch(
  provider: string,
  repoFullName: string,
  prNumber: number
): Promise<SubscriptionRow[]> {
  const watches = [
    ...(await activeSubscriptions(provider, repoFullName, 'pipeline', prNumber)),
    ...(await activeSubscriptions(provider, repoFullName, 'review', prNumber)),
    ...(await getDataStore().codeSpaces.listMergeWatches(provider, repoFullName)).filter(
      (watch) => watch.prNumber === prNumber
    ),
  ];
  return watches.filter((watch, index) => watches.findIndex((w) => w.id === watch.id) === index);
}

/** Whether this handler merged the pull request itself, as the watch asked. */
async function mergedByWatch(subscription: SubscriptionRow): Promise<boolean> {
  const events = await getDataStore().codeSpaces.listPrEvents(subscription.id, 50);
  return events.some((event) => event.actionTaken === 'merged');
}

/**
 * A watched pull request merged or declined on its host, as the host now
 * reports it: recorded on the watch, the person told and the chat marked to
 * wake. A merge the watch already followed is not news to the chat: one
 * the chat made is told to the person alone, and this handler's own on a
 * green pipeline was told when it was made. A watch of pipelines follows a merge to its
 * pipeline; for the rest, the chat decides whether to stop watching or
 * whether something is left to do, and a watch with no chat to tell is
 * over.
 */
async function actOnClosed(
  host: string,
  subscription: SubscriptionRow,
  read: HostPullRequestState,
  rawPayload: unknown
): Promise<boolean> {
  const key = `closed:${read.state}`;
  if (await alreadyRecorded(subscription.id, key)) return false;
  const followed = subscription.mergeCommit !== null;
  // Merged by this handler on a green pipeline, which said so then.
  if (followed && (await mergedByWatch(subscription))) return false;
  const following = !followed && (await follow(subscription, read));
  const wakeState = followed ? null : await wakeFor(subscription, 'closed', read.state);
  const arrival = {
    kind: 'closed' as const,
    conclusion: read.state,
    actionTaken: null,
    detail: {
      ...(read.by ? { by: read.by } : {}),
      ...(read.reason ? { reason: read.reason.slice(0, REVIEW_BODY_MAX) } : {}),
      ...(read.url ? { url: read.url } : {}),
      ...(following ? { mergeBranch: read.branch } : {}),
    },
  };
  await getDataStore().codeSpaces.recordPrPipelineEvent({
    subscriptionId: subscription.id,
    providerRunId: key,
    rawPayload,
    ...arrival,
    wakeState,
  });
  await notifyWatcher(subscription, arrival);
  logger.info(
    `${host} reported pull request #{pr} on {repo}, watched by {actor}, as {conclusion}`,
    {
      component: COMPONENT,
      ...(await whoIs(subscription.subscriberSubject)),
      pr: subscription.prNumber,
      repo: subscription.repoFullName,
      conclusion: read.state,
    }
  );
  if (followed || following) return true;
  if (wakeState) await keepWatching(subscription);
  else await getDataStore().codeSpaces.endPrSubscription(subscription.id, 'resolved');
  return true;
}

/** A Bitbucket pull request merged or declined (pullrequest:fulfilled, pullrequest:rejected). */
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
      heard = (await actOnClosed('Bitbucket', subscription, read, event.payload)) || heard;
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}

/** The repository and pull request a GitHub `pull_request` delivery says was closed. */
export function parseGitHubPullRequestClosed(
  payload: Record<string, unknown>
): { repoFullName: string; prNumber: number } | null {
  if (payload.action !== 'closed') return null;
  const repoFullName = rec(payload.repository).full_name;
  const prNumber = rec(payload.pull_request).number;
  if (typeof repoFullName !== 'string' || !repoFullName || typeof prNumber !== 'number') {
    return null;
  }
  return { repoFullName, prNumber };
}

/** A GitHub pull request merged, or closed without merging (`pull_request`, action closed). */
export function createGitHubPrClosedHandler(): EventHandler {
  return async (event: ClaimedEvent) => {
    const parsed = parseGitHubPullRequestClosed(rec(event.payload));
    if (!parsed) return 'skipped';
    const candidates = await everyWatch(GITHUB, parsed.repoFullName, parsed.prNumber);
    if (candidates.length === 0) return 'skipped';
    let heard = false;
    for (const subscription of candidates) {
      const access = await resolveGitHubSubjectAccess(subscription.subscriberSubject);
      if (!access) continue;
      const read = await readGitHubPullRequestState(
        access.auth,
        { fullName: parsed.repoFullName },
        parsed.prNumber
      );
      if (!read || read.state === 'open') continue;
      heard = (await actOnClosed('GitHub', subscription, read, event.payload)) || heard;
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
        (await actOnReview(
          subscription,
          `comment:${parsed.commentId}`,
          comment,
          event.payload,
          access.login
        )) || heard;
    }
    // Nothing new was recorded for anyone watching: the event reads skipped.
    return heard ? undefined : 'skipped';
  };
}
