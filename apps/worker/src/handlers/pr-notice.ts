/**
 * Telling a person what happened on a pull request a chat of theirs is
 * watching: its pipeline ended, it was reviewed or commented on, merged or
 * declined, or the pipeline its merge started ended. The chat is woken for
 * the same thing (pr-pipeline-events.ts); this reaches the person, who may
 * be nowhere near it — a feed row and a push that open the chat, and
 * Outlook or WebEx if they asked (Preferences › Notifications, the
 * `pullRequestWatched` setting).
 *
 * The row leads to the chat, so opening the chat reads it along with
 * everything else that chat raised. A watch with no chat leads to the pull
 * request on its host.
 *
 * The wording is pure (`prNotice`; pr-notice.test.ts). Nothing here throws:
 * what arrived is already on record, and a delivery retried because a
 * notification failed would find it there and tell nobody anyway.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type PrPipelineSubscriptionRecord, type PrRecordKind } from '@renkei/db';
import { loadKeyring } from '@renkei/crypto';
import { sendPush } from '@renkei/notifications';
import { pushIcon } from '@renkei/notifications/pure';
import { getNotificationPrefs } from '@renkei/user-prefs';
import { deliverToOwnerChannels } from './owner-channels';
import { registrationUrl } from './feed-url';
import { logger } from '../logger';
import { whoIs } from '../log-actor';

const COMPONENT = 'repo/pr-notice';

/** What arrived, as it was recorded. */
export interface PrArrival {
  kind: PrRecordKind;
  conclusion: string;
  actionTaken: string | null;
  detail: Record<string, unknown>;
}

export interface PrNotice {
  /** The notification row's kind, which says its icon (@renkei/notifications, icons.ts). */
  kind: string;
  headline: string;
  /** The line under it: which pipeline, or the repository. */
  body: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const REVIEWS: Record<string, { kind: string; did: string }> = {
  approved: { kind: 'pr_approved', did: 'approved' },
  changes_requested: { kind: 'pr_changes_requested', did: 'requested changes on' },
  commented: { kind: 'pr_commented', did: 'commented on' },
};

/** What the person reads; null for what is nobody's news (a pipeline still going, a dismissed review). */
export function prNotice(
  watch: { repoFullName: string; prNumber: number },
  arrival: PrArrival
): PrNotice | null {
  const pr = `pull request #${watch.prNumber}`;
  const Pr = `Pull request #${watch.prNumber}`;
  const workflow = text(arrival.detail.workflow);
  const body = workflow ? `${workflow} · ${watch.repoFullName}` : watch.repoFullName;
  const passed = arrival.conclusion === 'success';
  const ended = passed || arrival.conclusion === 'failure';
  switch (arrival.kind) {
    case 'pipeline':
      if (!ended) return null;
      if (arrival.actionTaken === 'merged') {
        return { kind: 'pr_merged', headline: `${Pr} passed its pipeline and was merged`, body };
      }
      if (arrival.actionTaken === 'merge_failed') {
        return {
          kind: 'pr_merge_failed',
          headline: `${Pr} passed its pipeline but could not be merged`,
          body,
        };
      }
      return passed
        ? { kind: 'pr_pipeline_passed', headline: `${Pr} passed its pipeline`, body }
        : { kind: 'pr_pipeline_failed', headline: `${Pr} failed its pipeline`, body };
    case 'merge_pipeline': {
      if (!ended) return null;
      const branch = text(arrival.detail.branch);
      return {
        kind: passed ? 'pr_pipeline_passed' : 'pr_pipeline_failed',
        headline: `The pipeline${branch ? ` on ${branch}` : ''} after merging ${pr} ${passed ? 'passed' : 'failed'}`,
        body,
      };
    }
    case 'review': {
      const review = REVIEWS[arrival.conclusion];
      if (!review) return null;
      return {
        kind: review.kind,
        headline: `${text(arrival.detail.reviewer) || 'Someone'} ${review.did} ${pr}`,
        body,
      };
    }
    case 'closed': {
      const by = text(arrival.detail.by);
      const merged = arrival.conclusion === 'merged';
      return {
        kind: merged ? 'pr_merged' : 'pr_declined',
        headline: `${Pr} was ${merged ? 'merged' : 'declined'}${by ? ` by ${by}` : ''}`,
        body,
      };
    }
    default:
      return null;
  }
}

/** Tell the watch's person, as their Preferences say. */
export async function notifyWatcher(
  watch: PrPipelineSubscriptionRecord,
  arrival: PrArrival
): Promise<void> {
  const notice = prNotice(watch, arrival);
  if (!notice) return;
  const subject = watch.subscriberSubject;
  const said = {
    component: COMPONENT,
    ...(await whoIs(subject)),
    pr: watch.prNumber,
    repo: watch.repoFullName,
    chatId: watch.chatId,
    kind: notice.kind,
  };
  try {
    const wanted = (await getNotificationPrefs(subject)).pullRequestWatched;
    const path = watch.chatId ? `/chat/${watch.chatId}` : null;
    const refUrl = path ?? (text(arrival.detail.url) || null);
    if (wanted.app) {
      const id = randomUUID();
      await getDataStore().notifications.insert({
        id,
        subject,
        kind: notice.kind,
        category: null,
        connector: null,
        tool: null,
        entity: path ? 'chat' : 'pull request',
        headline: notice.headline,
        refUrl,
        agentId: null,
        agentName: null,
        runId: null,
        meta: { repository: watch.repoFullName, number: watch.prNumber },
      });
      const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
      if (keyResult.ok) {
        void sendPush(
          subject,
          keyResult.val,
          {
            title: notice.headline,
            body: notice.body,
            // One banner per pull request: the latest thing on it stands.
            tag: `pull-request:${watch.id}`,
            refUrl,
            notificationId: id,
            icon: pushIcon(notice.kind, null),
            // The chat says it itself: no banner while it is on screen.
            ...(path ? { appPath: path, quiet: true } : {}),
          },
          {
            log: (message, meta) =>
              logger.warn(
                '{actor} was not reached by push about pull request #{pr} on {repo} ({outcome}): {error}',
                { ...meta, ...said, outcome: message, error: meta.error ?? '' }
              ),
          }
        );
      }
    }
    if (wanted.email || wanted.webex) {
      const base = path ? await registrationUrl() : null;
      const link = path ? (base ? `${base}${path}` : null) : refUrl;
      await deliverToOwnerChannels({
        ownerSubject: subject,
        email: wanted.email,
        webex: wanted.webex,
        heading: notice.headline,
        body: `${notice.body}${link ? `\n\nOpen it: ${link}` : ''}`,
        log: said,
      });
    }
  } catch (error) {
    logger.warn(
      '{actor} was not told what happened on pull request #{pr} on {repo} ({kind}); the watch itself has it on record: {error}',
      { ...said, error: error instanceof Error ? error.message : String(error) }
    );
  }
}
