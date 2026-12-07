/**
 * Bitbucket webhook deliveries (app/api/webhooks/bitbucket/route.ts):
 * which events the workspace webhook asks for (each delivery of one is
 * queued, so it shows in Events), which of them are acted on, and how a
 * delivery proves itself.
 *
 * The one way a Bitbucket webhook reaches Renkei is the workspace webhook
 * registered from the Targets page (lib/ci/workspace-webhook.ts). It is
 * created with the Bitbucket connector's webhook secret, so Bitbucket
 * signs each delivery: `X-Hub-Signature: sha256=<hex HMAC-SHA256 of the
 * raw body>`. A delivery without that signature is refused; a webhook
 * added by hand in Bitbucket's settings, carrying the secret itself in a
 * header or its address, is no longer taken.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The events acted on (apps/worker/src/handlers/pr-pipeline-events.ts): a
 * build status appearing or changing on a commit, a review, a comment,
 * and the pull request being merged or declined — each tells the chats
 * watching that pull request.
 */
export const BITBUCKET_ACTED_EVENTS = [
  'repo:commit_status_created',
  'repo:commit_status_updated',
  'pullrequest:approved',
  'pullrequest:changes_request_created',
  'pullrequest:comment_created',
  'pullrequest:fulfilled',
  'pullrequest:rejected',
] as const;

/**
 * The events the workspace webhook asks Bitbucket for: those acted on,
 * and the rest of a pull request's life — opened, updated, a review
 * taken back, a comment edited or deleted — which arrive, are queued and
 * recorded as skipped (apps/worker/src/connector-handlers.ts) until
 * something is built on them, so Events shows that Bitbucket sent them.
 * Asking for them now means a registered webhook need not be registered
 * again then.
 */
export const BITBUCKET_WEBHOOK_EVENTS = [
  ...BITBUCKET_ACTED_EVENTS,
  'pullrequest:created',
  'pullrequest:updated',
  'pullrequest:unapproved',
  'pullrequest:changes_request_removed',
  'pullrequest:comment_updated',
  'pullrequest:comment_deleted',
] as const;

export const BITBUCKET_SIGNATURE_HEADER = 'x-hub-signature';

/** Bitbucket's signature over the raw body, under the webhook's secret. */
export function verifyBitbucketSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(signatureHeader.trim().toLowerCase(), 'utf8');
  if (left.byteLength !== right.byteLength) return false;
  return timingSafeEqual(left, right);
}
