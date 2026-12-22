/**
 * Every events-queue handler this worker runs, registered by source and
 * type. index.ts registers them at boot; embedded.ts does the same inside
 * the browser suite's web servers.
 */

import { registerHandler } from './handlers';
import { createWebexUserMessageHandler } from './handlers/webex-user-message';
import {
  createMicrosoftGrantConnectedHandler,
  createMicrosoftChangeNotificationHandler,
  createMicrosoftLifecycleHandler,
  createMicrosoftMessageOverrideHandler,
} from './handlers/microsoft-events';
import { createZoomTranscriptHandler, createZoomSummaryHandler } from './handlers/zoom-events';
import {
  createGitHubPrPipelineHandler,
  createBitbucketPrPipelineHandler,
  createGitHubPrReviewHandler,
  createBitbucketPrReviewHandler,
  createBitbucketPrClosedHandler,
  createGitHubPrClosedHandler,
  createBitbucketPrCommentHandler,
} from './handlers/pr-pipeline-events';
import { DEPLOYMENTS_SOURCE, DEPLOYMENT_CHANGED, HEALTH_CHANGED } from '@renkei/ci-blocks';
import { createDeploymentsChangeHandler } from './deployments/changes';
import { createDomainDispatchHandler } from './handlers/domain-dispatch';
import { createAgentRunFailedHandler } from './handlers/agent-run-failed';
import { createMailBulkJobHandler } from './handlers/mail-bulk-jobs';
import { createFileTransferHandler } from './handlers/file-transfers';
import { logger } from './logger';

/**
 * Handlers register unconditionally; whether a connector is actually
 * configured is per-tenant database state, resolved when its events are
 * processed. A tenant without configuration fails its events visibly (into
 * the retry/dead-letter path) rather than having them silently swallowed.
 */
/** Bitbucket's pull request events that are queued and recorded, with nothing acting on them. */
export const BITBUCKET_RECORDED_ONLY_EVENTS = [
  'pullrequest:created',
  'pullrequest:updated',
  'pullrequest:unapproved',
  'pullrequest:changes_request_removed',
  'pullrequest:comment_updated',
  'pullrequest:comment_deleted',
] as const;

export function registerConnectorHandlers(): void {
  registerHandler('webex', 'user-message.created', createWebexUserMessageHandler());
  registerHandler('microsoft', 'grant.connected', createMicrosoftGrantConnectedHandler());
  registerHandler('microsoft', 'change-notification', createMicrosoftChangeNotificationHandler());
  registerHandler('microsoft', 'lifecycle', createMicrosoftLifecycleHandler());
  registerHandler('microsoft', 'message-override', createMicrosoftMessageOverrideHandler());
  registerHandler('zoom', 'recording.transcript_completed', createZoomTranscriptHandler());
  registerHandler('zoom', 'meeting.summary_completed', createZoomSummaryHandler());
  // A subscribed pull request's pipeline outcome or review (app/api/
  // webhooks/github|bitbucket/route.ts in apps/web) — matched against
  // pr_subscriptions, recorded, merged on green when asked, and marked
  // to wake the chat that subscribed (handlers/pr-pipeline-events.ts).
  registerHandler('github', 'workflow_run', createGitHubPrPipelineHandler());
  registerHandler('github', 'pull_request_review', createGitHubPrReviewHandler());
  // A watched pull request merged or closed on GitHub itself.
  registerHandler('github', 'pull_request', createGitHubPrClosedHandler());
  // A build status appearing or changing: either may be the one that ends
  // a pipeline (a CI that posts only its result sends "created" alone).
  const bitbucketPipelines = createBitbucketPrPipelineHandler();
  registerHandler('atlassian-bitbucket', 'repo:commit_status_created', bitbucketPipelines);
  registerHandler('atlassian-bitbucket', 'repo:commit_status_updated', bitbucketPipelines);
  const bitbucketReviews = createBitbucketPrReviewHandler();
  registerHandler('atlassian-bitbucket', 'pullrequest:approved', bitbucketReviews);
  registerHandler('atlassian-bitbucket', 'pullrequest:changes_request_created', bitbucketReviews);
  // A watched pull request merged or declined, and a comment on one: the
  // chat is told and judges what to do.
  const bitbucketClosed = createBitbucketPrClosedHandler();
  registerHandler('atlassian-bitbucket', 'pullrequest:fulfilled', bitbucketClosed);
  registerHandler('atlassian-bitbucket', 'pullrequest:rejected', bitbucketClosed);
  registerHandler(
    'atlassian-bitbucket',
    'pullrequest:comment_created',
    createBitbucketPrCommentHandler()
  );
  // The rest of a pull request's life, which the workspace webhook also
  // sends (BITBUCKET_WEBHOOK_EVENTS, apps/web/lib/bitbucket-webhook.ts):
  // nothing acts on these yet, so each is recorded as skipped and Events
  // shows that it arrived.
  for (const type of BITBUCKET_RECORDED_ONLY_EVENTS) {
    registerHandler('atlassian-bitbucket', type, async () => 'skipped');
  }
  // Async Outlook bulk mail actions — submitted by the MCP tool as a bare
  // {jobId} pointer; the mail_bulk_jobs row is the source of truth.
  registerHandler('mailjobs', 'bulk-action', createMailBulkJobHandler());
  // A stored file on its way into a code workspace, a slice at a time —
  // a bare {transferId} pointer; the file_transfers row is the truth.
  registerHandler('filetransfers', 'move', createFileTransferHandler());
  // Emitted by worker-agents when a run fails; delivery of the owner's
  // notification belongs here, where the connector paths live. (run.reply
  // is gone: agents that answer in a room do it as a STEP now.)
  registerHandler('agents', 'run.failed', createAgentRunFailedHandler());
  // Domain events published by the provider handlers above arrive on
  // `domain:{provider}` lanes; the colon-lane fallback in handlerFor
  // resolves them to the one dispatch handler, registered per type.
  const dispatch = createDomainDispatchHandler();
  registerHandler('domain', 'message.received', dispatch);
  registerHandler('domain', 'mail.received', dispatch);
  registerHandler('domain', 'recording.transcript_completed', dispatch);
  registerHandler('domain', 'meeting.summary_completed', dispatch);
  // Published by the batch-jobs worker (batch-jobs/lifecycle.ts) when a
  // batch begins or ends; dispatched here so the agent fan-out lives in
  // one process regardless of who published.
  registerHandler('domain', 'job.started', dispatch);
  registerHandler('domain', 'job.completed', dispatch);
  // A deployment reported, or a deployed application's health changed
  // (enqueued by the web app, and by the deployment-health sweep when an
  // application goes quiet): tell the space's people and wake their agents.
  const deployments = createDeploymentsChangeHandler();
  registerHandler(DEPLOYMENTS_SOURCE, DEPLOYMENT_CHANGED, deployments);
  registerHandler(DEPLOYMENTS_SOURCE, HEALTH_CHANGED, deployments);
  logger.info(
    'registered the WebEx, Microsoft, Zoom, code-host, mail-job, agent-notification, deployment-change and domain-dispatch handlers',
    { component: 'worker/loop' }
  );
}
