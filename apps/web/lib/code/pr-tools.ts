/**
 * The code_pr_* tools: how a chat in a code space watches a pull
 * request and acts on what happens to it. A person tells the chat what to
 * do ("merge it when it passes, fix it when it fails"); the chat
 * subscribes with that instruction (code_pr_subscribe) and ends its
 * turn; when a pipeline finishes or a review is submitted, the chat is
 * woken with the outcome and the instruction (pr-wakes.ts), and acts —
 * reading the pull request (code_pr_status), pushing a fix with the
 * code_git_* tools, or merging (code_pr_merge).
 *
 * The subscription is the chatting person's own (one per person and pull
 * request; subscribing from another chat moves it there), and every read
 * and the merge go through their own grant on the space's host. The
 * instruction is sealed under the chat's key, like the chat's own
 * messages. A merge is never on the model's word alone: code_pr_merge
 * refuses unless the host reports the pull request open, clean, not
 * blocked by a review and green on its head commit (pr-merge-gate.ts),
 * and mergeWhenGreen has the worker merge on a pipeline it re-read as
 * green, with no turn at all.
 *
 * A watch does not last for ever: it ends a week after the last thing
 * arrived (PR_WATCH_WINDOW_MS; pr-expiry.ts ends it), and a watch of
 * pipelines alone is refused where there is no pipeline to hear from.
 *
 * A merge does not end a watch of pipelines. It goes on to the pipeline
 * the merge starts on the branch it went into — the deploy, as a rule —
 * and the chat is woken with how that ends, so it ends its turn instead of
 * sleeping on it: code_pr_merge moves the watch there, code_pr_subscribe
 * on a pull request already merged starts one there, and the worker does
 * the same for a merge it made or one made on the host
 * (apps/worker/src/handlers/pr-pipeline-events.ts, which also says how
 * long such a watch waits). A run started again on that commit — re-run on
 * the host or by the chat — is heard as a new outcome, and when the watch
 * has ended by then, subscribing to the merged pull request again starts
 * it anew; `commit` points it at another commit, for a pipeline triggered
 * on the branch after it moved on.
 */

import {
  PR_MERGE_WATCH_WINDOW_MS,
  PR_WATCH_WINDOW_MS,
  getDataStore,
  type PrEventRecord,
  type PrSubscriptionRecord,
} from '@renkei/db';
import { ATLASSIAN_BITBUCKET, GITHUB } from '@renkei/provider-grants';
import {
  errorResult,
  textResult,
  type LocalTool,
  type LocalToolContext,
} from '@/lib/chat/local-tools';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { hostAdapterFor } from './repo-host';
import { hasPipelineConfig, readPrSnapshot } from './pr-snapshot';
import { mergeRefusal, pipelineVerdict, type PrSnapshot } from './pr-merge-gate';

export interface PrToolDeps {
  /** ATLASSIAN_BITBUCKET or GITHUB — the project's host. */
  repoProvider: string;
  repoFullName: string;
  /** The deployment's origin, for the host's app reader. */
  origin: string;
}

export const PR_TOOL_NAMES = {
  subscribe: 'code_pr_subscribe',
  unsubscribe: 'code_pr_unsubscribe',
  status: 'code_pr_status',
  merge: 'code_pr_merge',
} as const;

const INSTRUCTION_MAX = 2_000;
/** The most recent arrivals code_pr_status lists. */
const EVENTS_SHOWN = 8;

const numberProperty = {
  type: 'integer',
  minimum: 1,
  description: 'The pull request’s number on the space’s repository.',
};

function prNumberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function watchOf(value: unknown): { pipelines: boolean; reviews: boolean } {
  if (!Array.isArray(value) || value.length === 0) return { pipelines: true, reviews: true };
  return { pipelines: value.includes('pipelines'), reviews: value.includes('reviews') };
}

/** A commit's full id, as a run on GitHub names its commit. */
const COMMIT_ID = /^[0-9a-f]{40}$/;

/**
 * Where a merged pull request's merge landed, when the host said; null for
 * one not merged or not said. `commit` is the merge's own unless the chat
 * names another on that branch.
 */
function mergeOf(
  pr: PrSnapshot,
  commit = pr.mergeCommit
): { commit: string; branch: string } | null {
  return commit && pr.destinationBranch ? { commit, branch: pr.destinationBranch } : null;
}

/** What the model is told of a watch that went on to a merge's pipeline. */
function followingNote(branch: string): string {
  return (
    `This chat is woken with how the pipeline that merge starts on ${branch} ends; the watch ends ` +
    'on its own if none starts within the hour. Tell the person, then end your turn: do not sleep or poll for it.'
  );
}

async function actorOf(context: LocalToolContext) {
  return context.actor ?? (await whoIs(context.subject));
}

/** Whose pipeline an arrival is: the pull request's, or the one its merge started on a branch. */
function pipelineName(event: PrEventRecord): string {
  if (event.kind !== 'merge_pipeline') return 'pipeline';
  const branch = event.detail.branch;
  return `the merge’s pipeline${typeof branch === 'string' && branch ? ` on ${branch}` : ''}`;
}

/** What a person reads about one arrival (pr-wake-note.ts says the same to a woken chat). */
export function eventLine(event: PrEventRecord): string {
  const when = event.observedAt.toISOString();
  const detail = event.detail;
  const what =
    event.kind === 'stopped'
      ? 'the person stopped the watch'
      : event.kind === 'closed'
        ? `the pull request was ${event.conclusion}${typeof detail.by === 'string' && detail.by ? ` by ${detail.by}` : ''}`
        : event.kind === 'review'
          ? `review by ${typeof detail.reviewer === 'string' && detail.reviewer ? detail.reviewer : 'someone'}: ${event.conclusion}`
          : `${pipelineName(event)}${typeof detail.workflow === 'string' && detail.workflow ? ` “${detail.workflow}”` : ''}: ${event.conclusion}`;
  const did =
    event.actionTaken === 'merged'
      ? ', merged'
      : event.actionTaken === 'merge_failed'
        ? ', merge failed'
        : '';
  const woke =
    event.wakeState === 'woken'
      ? ', woke this chat'
      : event.wakeState === 'pending'
        ? ', about to wake this chat'
        : event.wakeState === 'skipped'
          ? ', did not wake the chat'
          : '';
  return `${when} — ${what}${did}${woke}`;
}

export function renderStatus(
  pr: PrSnapshot,
  subscription: (PrSubscriptionRecord & { instruction: string | null; elsewhere: boolean }) | null,
  events: PrEventRecord[]
): string {
  const verdict = pipelineVerdict(pr.checks);
  const lines = [
    `#${pr.number} ${pr.title} [${pr.state}${pr.draft ? ', draft' : ''}] ${pr.url}`,
    `${pr.sourceBranch} → ${pr.destinationBranch}, head ${pr.headSha.slice(0, 12)}`,
    pr.mergeable === false ? 'Conflicts with the destination branch.' : '',
    pr.checks.length === 0
      ? 'Checks: none reported on the head commit.'
      : `Checks (${verdict}):\n${pr.checks.map((check) => `  ${check.name}: ${check.state}`).join('\n')}`,
    pr.reviews.length === 0
      ? 'Reviews: none.'
      : `Reviews:\n${pr.reviews.map((review) => `  ${review.reviewer}: ${review.state}`).join('\n')}`,
  ].filter(Boolean);
  if (!subscription) {
    lines.push('You are not subscribed to this pull request.');
  } else {
    const watching = [
      subscription.watchPipelines ? 'pipelines' : '',
      subscription.watchReviews ? 'reviews' : '',
    ]
      .filter(Boolean)
      .join(' and ');
    lines.push(
      subscription.elsewhere
        ? `You are subscribed to its ${watching} from another chat; subscribing here moves it to this chat.`
        : subscription.mergeBranch
          ? `This chat is watching the pipeline its merge started on ${subscription.mergeBranch} (commit ${(subscription.mergeCommit ?? '').slice(0, 12)}), until ${subscription.expiresAt.toISOString()} unless something arrives first.`
          : `This chat is subscribed to its ${watching}${subscription.autoMerge ? ', merging it when its pipeline goes green' : ''}, until ${subscription.expiresAt.toISOString()} unless something arrives first.`
    );
    if (subscription.instruction && !subscription.elsewhere) {
      lines.push(`The instruction: “${subscription.instruction}”`);
    }
    if (events.length > 0) {
      lines.push(
        `What arrived, newest first:\n${events.map((event) => `  ${eventLine(event)}`).join('\n')}`
      );
    }
  }
  return lines.join('\n');
}

/** Where updates come from on each host — what the person may have to set up once. */
function deliveryNote(provider: string): string {
  return provider === ATLASSIAN_BITBUCKET
    ? ' Updates arrive only if the repository’s Bitbucket workspace has Renkei’s webhook, which an administrator registers once under Code spaces → Targets; if nothing ever arrives, that is the first thing to check.'
    : '';
}

export function pullRequestTools(deps: PrToolDeps): LocalTool[] {
  if (deps.repoProvider !== GITHUB && deps.repoProvider !== ATLASSIAN_BITBUCKET) return [];
  const hostContext = (context: LocalToolContext) => ({
    provider: deps.repoProvider,
    repoFullName: deps.repoFullName,
    subject: context.subject,
    origin: deps.origin,
  });
  const keyOf = (context: LocalToolContext, number: number) => ({
    provider: deps.repoProvider,
    repoFullName: deps.repoFullName,
    prNumber: number,
    subscriberSubject: context.subject,
  });

  return [
    {
      def: {
        name: PR_TOOL_NAMES.subscribe,
        description:
          'Watch a pull request on this space’s repository: when its pipeline finishes or a review ' +
          'is submitted, this chat is woken with what happened, as a new message, and can act on it. ' +
          'Use it right after you open a pull request, when your instructions say to watch the ones ' +
          'you open (then there is no `watch`, so both are watched, and no `instruction`), and whenever the ' +
          'person asks you to keep an eye on one or to do something once it passes, fails or is ' +
          'reviewed. Put what they asked for in `instruction`, in their words (“merge it when green, ' +
          'fix it when red, stop after two tries”); you are given it back with each update. `watch` ' +
          'picks pipelines, reviews or both (default both); on Bitbucket a comment arrives with ' +
          'the reviews, and whatever is watched, the chat is also woken when the pull request is ' +
          'merged or declined, to judge whether anything is left to do. `mergeWhenGreen` merges it the moment a ' +
          'pipeline passes, without waiting for you — only when the person asked for exactly that. ' +
          'A failing pipeline wakes the chat a few times at most, and the watch ends on its own a ' +
          'week after the last thing arrived. Watching pipelines alone is refused when the branch ' +
          'has no pipeline. A watch of pipelines carries on past the merge: the chat is woken with ' +
          'how the pipeline the merge starts on the destination branch ends (a deploy, say), so to ' +
          'hear how a merge’s pipeline goes, subscribe — before the merge or right after it, with ' +
          '`watch` pipelines — rather than sleeping. The same goes for a pipeline you re-run or ' +
          'trigger: on an open pull request’s branch the watch hears it as it is; on a merged ' +
          'pull request’s commit, subscribe to that pull request again if it is no longer watched ' +
          '(a re-run of the merge’s own commit needs nothing more; for a run on a later commit of ' +
          'the branch, pass that commit as `commit`). After subscribing, say what will happen and end your turn; do not wait ' +
          'or poll. Subscribing again replaces the settings.',
        inputSchema: {
          type: 'object',
          properties: {
            number: numberProperty,
            watch: {
              type: 'array',
              items: { type: 'string', enum: ['pipelines', 'reviews'] },
              description: 'What wakes the chat; default both.',
            },
            instruction: {
              type: 'string',
              maxLength: INSTRUCTION_MAX,
              description: 'What the person wants done with each outcome, in their words.',
            },
            mergeWhenGreen: {
              type: 'boolean',
              description: 'Merge as soon as a pipeline passes (only when the person asked).',
            },
            commit: {
              type: 'string',
              description:
                'Only for a merged pull request: the full id of the commit whose pipeline to ' +
                'watch, when it is not the merge’s own (a run you triggered on the branch since).',
            },
          },
          required: ['number'],
        },
      },
      async execute(input, context) {
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        if (!context.spaceId) return errorResult('This chat is not in a code space.');
        const number = prNumberOf(input.number);
        if (!number) return errorResult('Which pull request? Give its number.');
        const watch = watchOf(input.watch);
        if (!watch.pipelines && !watch.reviews) {
          return errorResult('Watch pipelines, reviews or both.');
        }
        const read = await readPrSnapshot(hostContext(context), number);
        if (!read.ok) return errorResult(read.error);
        // Merged: what is left to hear is the pipeline the merge started.
        const commit = typeof input.commit === 'string' ? input.commit.trim().toLowerCase() : '';
        if (commit && !COMMIT_ID.test(commit)) {
          return errorResult('`commit` is a commit’s full id: 40 hexadecimal characters.');
        }
        const merge =
          read.pr.state === 'merged' && watch.pipelines
            ? mergeOf(read.pr, commit || read.pr.mergeCommit)
            : null;
        if (read.pr.state !== 'open' && !merge) {
          return errorResult(
            read.pr.state === 'merged' && watch.pipelines
              ? `Pull request #${number} is merged, and the host does not say which commit the merge made; there is nothing to watch.`
              : `Pull request #${number} is ${read.pr.state}; there is nothing more to watch.`
          );
        }
        // Nothing would ever arrive: no check on the head commit and no
        // pipeline file on it. Only when the host says so — a read that
        // failed is not "none".
        if (
          !merge &&
          !watch.reviews &&
          read.pr.checks.length === 0 &&
          (await hasPipelineConfig(hostContext(context), read.pr.headSha)) === false
        ) {
          return errorResult(
            `Pull request #${number} has no pipeline to watch: its branch has no pipeline configured and no check has reported on it. Nothing was subscribed; say so only if the person asked for the watch.`
          );
        }
        const instruction =
          typeof input.instruction === 'string'
            ? input.instruction.trim().slice(0, INSTRUCTION_MAX)
            : '';
        let instructionSealed: string | null = null;
        if (instruction) {
          const sealed = context.cipher.seal(instruction);
          if (!sealed.ok) {
            return errorResult(
              'The instruction could not be sealed under this chat’s key (the person’s key is not connected); nothing was subscribed. Ask them to sign in again.'
            );
          }
          instructionSealed = sealed.val;
        }
        const autoMerge = input.mergeWhenGreen === true && watch.pipelines && !merge;
        await getDataStore().codeSpaces.savePrSubscription({
          ...keyOf(context, number),
          spaceId: context.spaceId,
          chatId: context.chatId,
          watchPipelines: watch.pipelines,
          // A merged pull request gets no more reviews.
          watchReviews: watch.reviews && !merge,
          wakeChat: true,
          autoMerge,
          instructionSealed,
          expiresAt: new Date(Date.now() + (merge ? PR_MERGE_WATCH_WINDOW_MS : PR_WATCH_WINDOW_MS)),
          sourceBranch: read.pr.sourceBranch,
          ...(merge ? { merge } : {}),
        });
        recordAuditEvent({
          actorSubject: context.subject,
          action: 'code.pr.subscribed',
          targetKind: 'code_space',
          targetLabel: deps.repoFullName,
          details: {
            spaceId: context.spaceId,
            chatId: context.chatId,
            number,
            pipelines: watch.pipelines,
            reviews: watch.reviews && !merge,
            mergeWhenGreen: autoMerge,
            ...(merge ? { afterMerge: merge.branch } : {}),
          },
        });
        logger.info('{actor} subscribed a chat to pull request #{pr} on {repo}', {
          component: 'code/pr-tools',
          ...(await actorOf(context)),
          chatId: context.chatId,
          pr: number,
          repo: deps.repoFullName,
        });
        if (merge) {
          return textResult(
            `Subscribed to #${number} “${read.pr.title}”, which is merged into ${merge.branch}. ` +
              followingNote(merge.branch) +
              `${instruction ? ' The instruction comes back with the outcome.' : ''}` +
              deliveryNote(deps.repoProvider)
          );
        }
        const watching = [
          watch.pipelines ? 'its pipeline finishes' : '',
          watch.reviews ? 'a review is submitted' : '',
        ]
          .filter(Boolean)
          .join(' or ');
        return textResult(
          `Subscribed to #${number} “${read.pr.title}”. This chat is woken when ${watching}` +
            `${autoMerge ? ', and it is merged as soon as a pipeline passes' : ''}.` +
            `${instruction ? ' The instruction comes back with each update.' : ''}` +
            ' The watch ends on its own after a week with nothing arriving.' +
            deliveryNote(deps.repoProvider) +
            ' Tell the person, then end your turn.'
        );
      },
    },
    {
      def: {
        name: PR_TOOL_NAMES.unsubscribe,
        description:
          'Stop watching a pull request (code_pr_subscribe): no more updates wake this chat for it. ' +
          'Use it when the person asks, when the work on it is done, or once it is merged or closed.',
        inputSchema: {
          type: 'object',
          properties: { number: numberProperty },
          required: ['number'],
        },
      },
      async execute(input, context) {
        const number = prNumberOf(input.number);
        if (!number) return errorResult('Which pull request? Give its number.');
        const key = keyOf(context, number);
        const existing = await getDataStore().codeSpaces.getActivePrSubscription(key);
        if (!existing) return textResult(`You were not subscribed to #${number}.`);
        await getDataStore().codeSpaces.cancelPrSubscription(key);
        recordAuditEvent({
          actorSubject: context.subject,
          action: 'code.pr.unsubscribed',
          targetKind: 'code_space',
          targetLabel: deps.repoFullName,
          details: { spaceId: context.spaceId, chatId: context.chatId, number },
        });
        return textResult(`No longer watching #${number}.`);
      },
    },
    {
      def: {
        name: PR_TOOL_NAMES.status,
        description:
          'A pull request on this space’s repository as its host reports it now — state, head ' +
          'commit, every check on it, each reviewer’s standing — and, when you are subscribed, the ' +
          'instruction and what has arrived. Read it when woken by an update before acting, and ' +
          'before code_pr_merge.',
        inputSchema: {
          type: 'object',
          properties: { number: numberProperty },
          required: ['number'],
        },
      },
      readOnly: true,
      async execute(input, context) {
        const number = prNumberOf(input.number);
        if (!number) return errorResult('Which pull request? Give its number.');
        const read = await readPrSnapshot(hostContext(context), number);
        if (!read.ok) return errorResult(read.error);
        const row = await getDataStore().codeSpaces.getActivePrSubscription(keyOf(context, number));
        const elsewhere = row ? row.chatId !== context.chatId : false;
        const instruction =
          row?.instructionSealed && !elsewhere ? context.cipher.open(row.instructionSealed) : null;
        const events = row
          ? await getDataStore().codeSpaces.listPrEvents(row.id, EVENTS_SHOWN)
          : [];
        const status = renderStatus(
          read.pr,
          row ? { ...row, instruction, elsewhere } : null,
          events
        );
        // Merged, with its pipeline watched: the watch is where it should
        // be, or goes there now (a merge the worker was not told of).
        if (row && !elsewhere && read.pr.state === 'merged' && row.watchPipelines) {
          if (row.mergeCommit) return textResult(status);
          const merge = mergeOf(read.pr);
          if (
            merge &&
            (await getDataStore().codeSpaces.followPrMerge(
              row.id,
              merge,
              new Date(Date.now() + PR_MERGE_WATCH_WINDOW_MS)
            ))
          ) {
            return textResult(`${status}
It is merged. ${followingNote(merge.branch)}`);
          }
        }
        // Merged or closed: nothing more is to come, so the watch is over.
        if (row && !elsewhere && read.pr.state !== 'open') {
          await getDataStore().codeSpaces.endPrSubscription(row.id, 'resolved');
          return textResult(
            `${status}\nIt is ${read.pr.state}, so this chat has stopped watching it.`
          );
        }
        return textResult(status);
      },
    },
    {
      def: {
        name: PR_TOOL_NAMES.merge,
        description:
          'Merge a pull request on this space’s repository, with the host’s default merge method. ' +
          'Only when the person asked for it to be merged (now, or in the instruction they gave when ' +
          'subscribing). It is refused unless the host reports it open, without conflicts, not ' +
          'blocked by a reviewer asking for changes, and with every check on its head commit passed; ' +
          'the refusal says which, so say that rather than retrying. A watch of its pipelines carries ' +
          'on to the pipeline the merge starts on the destination branch and wakes this chat with ' +
          'how it ends; the result says so, or how to start one.',
        inputSchema: {
          type: 'object',
          properties: { number: numberProperty },
          required: ['number'],
        },
      },
      async execute(input, context) {
        if (context.readOnly) return errorResult('The organization is in read-only mode.');
        const number = prNumberOf(input.number);
        if (!number) return errorResult('Which pull request? Give its number.');
        const read = await readPrSnapshot(hostContext(context), number);
        if (!read.ok) return errorResult(read.error);
        const refusal = mergeRefusal(read.pr);
        if (refusal) return errorResult(refusal);
        const adapter = hostAdapterFor(deps.repoProvider, {
          subject: context.subject,
          origin: deps.origin,
        });
        if (!adapter) return errorResult('This space’s host is not supported.');
        const merged = await adapter.mergePullRequest(deps.repoFullName, number);
        const about = {
          component: 'code/pr-tools',
          ...(await actorOf(context)),
          chatId: context.chatId,
          pr: number,
          repo: deps.repoFullName,
        };
        if (!merged.ok) {
          logger.warn(
            "{actor}'s chat could not merge pull request #{pr} on {repo}; it stays open: {error}",
            { ...about, error: merged.error }
          );
          return errorResult(`The host did not merge it: ${merged.error}`);
        }
        recordAuditEvent({
          actorSubject: context.subject,
          action: 'code.pr.merged',
          targetKind: 'code_space',
          targetLabel: deps.repoFullName,
          details: {
            spaceId: context.spaceId,
            chatId: context.chatId,
            number,
            headSha: read.pr.headSha,
          },
        });
        const watch = await getDataStore().codeSpaces.getActivePrSubscription(
          keyOf(context, number)
        );
        // A watch of pipelines goes on to the pipeline this merge starts.
        const merge = mergeOf(read.pr, merged.commit);
        const following =
          watch?.watchPipelines && merge
            ? await getDataStore().codeSpaces.followPrMerge(
                watch.id,
                merge,
                new Date(Date.now() + PR_MERGE_WATCH_WINDOW_MS)
              )
            : false;
        if (watch && !following) {
          await getDataStore().codeSpaces.endPrSubscription(watch.id, 'resolved');
        }
        logger.info("{actor}'s chat merged pull request #{pr} on {repo}", about);
        return textResult(
          `Merged #${number} “${read.pr.title}” into ${read.pr.destinationBranch}. ${merged.url}` +
            (following
              ? ` ${followingNote(read.pr.destinationBranch)}`
              : `${watch ? ' It is no longer watched.' : ''} To be told how the pipeline this ` +
                `merge starts on ${read.pr.destinationBranch} ends, call code_pr_subscribe for ` +
                `#${number} with watch ["pipelines"] now and end your turn; do not sleep or poll for it.`)
        );
      },
    },
  ];
}
