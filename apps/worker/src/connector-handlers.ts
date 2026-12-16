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
 * why: handlers register unconditionally. Whether a connector is configured
 * is per-tenant database state, resolved when its events are processed. A
 * tenant without configuration fails its events visibly (into the
 * retry/dead-letter path) rather than having them silently swallowed.
 */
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

  registerHandler('github', 'workflow_run', createGitHubPrPipelineHandler());
  registerHandler('github', 'pull_request_review', createGitHubPrReviewHandler());
  // vendor: a build status appearing or changing may each be the one that ends
  // a pipeline. A CI that posts only its result sends "created" alone.
  const bitbucketPipelines = createBitbucketPrPipelineHandler();
  registerHandler('atlassian-bitbucket', 'repo:commit_status_created', bitbucketPipelines);
  registerHandler('atlassian-bitbucket', 'repo:commit_status_updated', bitbucketPipelines);
  const bitbucketReviews = createBitbucketPrReviewHandler();
  registerHandler('atlassian-bitbucket', 'pullrequest:approved', bitbucketReviews);
  registerHandler('atlassian-bitbucket', 'pullrequest:changes_request_created', bitbucketReviews);

  const bitbucketClosed = createBitbucketPrClosedHandler();
  registerHandler('atlassian-bitbucket', 'pullrequest:fulfilled', bitbucketClosed);
  registerHandler('atlassian-bitbucket', 'pullrequest:rejected', bitbucketClosed);
  registerHandler(
    'atlassian-bitbucket',
    'pullrequest:comment_created',
    createBitbucketPrCommentHandler()
  );
  // why: the workspace webhook also sends the rest of a pull request's life
  // (BITBUCKET_WEBHOOK_EVENTS, apps/web/lib/bitbucket-webhook.ts). Nothing
  // acts on these yet, so each is recorded as skipped and Events shows that
  // it arrived.
  for (const type of BITBUCKET_RECORDED_ONLY_EVENTS) {
    registerHandler('atlassian-bitbucket', type, async () => 'skipped');
  }
  // invariant: submitted by the MCP tool as a bare {jobId} pointer. The
  // mail_bulk_jobs row is the source of truth.
  registerHandler('mailjobs', 'bulk-action', createMailBulkJobHandler());
  // invariant: a bare {transferId} pointer. The file_transfers row is the
  // truth.
  registerHandler('filetransfers', 'move', createFileTransferHandler());
  // why: worker-agents emits this when a run fails, but delivery of the owner's
  // notification belongs here, where the connector paths live. (run.reply is
  // gone: agents that answer in a room do it as a step now.)
  registerHandler('agents', 'run.failed', createAgentRunFailedHandler());
  // why: domain events published by the provider handlers above arrive on
  // `domain:{provider}` lanes. The colon-lane fallback in handlerFor resolves
  // them to the one dispatch handler, registered per type.
  const dispatch = createDomainDispatchHandler();
  registerHandler('domain', 'message.received', dispatch);
  registerHandler('domain', 'mail.received', dispatch);
  registerHandler('domain', 'recording.transcript_completed', dispatch);
  registerHandler('domain', 'meeting.summary_completed', dispatch);
  // why: published by the batch-jobs worker (batch-jobs/lifecycle.ts) but
  // dispatched here, so the agent fan-out lives in one process regardless of
  // who published.
  registerHandler('domain', 'job.started', dispatch);
  registerHandler('domain', 'job.completed', dispatch);

  const deployments = createDeploymentsChangeHandler();
  registerHandler(DEPLOYMENTS_SOURCE, DEPLOYMENT_CHANGED, deployments);
  registerHandler(DEPLOYMENTS_SOURCE, HEALTH_CHANGED, deployments);
  logger.info(
    'registered the WebEx, Microsoft, Zoom, code-host, mail-job, agent-notification, deployment-change and domain-dispatch handlers',
    { component: 'worker/loop' }
  );
}
