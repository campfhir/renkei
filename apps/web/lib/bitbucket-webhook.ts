/**
 * invariant: the one way a Bitbucket webhook reaches Renkei
 * (app/api/webhooks/bitbucket/route.ts) is the workspace webhook registered
 * from the Targets page (lib/ci/workspace-webhook.ts), one for each
 * workspace. Each delivery of an event it asks for is queued, so it shows
 * in Events.
 *
 * security: the webhook is created with a secret of that workspace's own,
 * so Bitbucket signs each delivery: `X-Hub-Signature: sha256=<hex
 * HMAC-SHA256 of the raw body>`. A delivery without that signature is
 * refused; a webhook added by hand in Bitbucket's settings, carrying the
 * secret itself in a header or its address, is no longer taken.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { isRecord } from '@renkei/guards';

/**
 * invariant: the events acted on
 * (apps/worker/src/handlers/pr-pipeline-events.ts): a build status
 * appearing or changing on a commit, a review, a comment, and the pull
 * request being merged or declined. Each tells the chats watching that
 * pull request.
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
 * invariant: the events asked for are those acted on and the rest of a
 * pull request's life: opened, updated, a review taken back, a comment
 * edited or deleted. The rest arrive, are queued and recorded as skipped
 * (apps/worker/src/connector-handlers.ts) until something is built on
 * them, so Events shows that Bitbucket sent them.
 *
 * why: asking for them now means a registered webhook need not be
 * registered again then.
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

/**
 * security: the workspace is read before the signature is checked, and is
 * used for one thing: picking the secret to check it against.
 *
 * invariant: a repository event names its workspace; a body that names
 * none, or is not JSON, gives null.
 */
export function workspaceOfDelivery(rawBody: string): string | null {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const repository = isRecord(body) && isRecord(body.repository) ? body.repository : null;
  if (!repository) return null;
  const workspace = isRecord(repository.workspace) ? repository.workspace : {};
  if (typeof workspace.slug === 'string' && workspace.slug) return workspace.slug;
  const fullName = typeof repository.full_name === 'string' ? repository.full_name : '';
  return fullName.includes('/') ? fullName.split('/')[0] || null : null;
}
