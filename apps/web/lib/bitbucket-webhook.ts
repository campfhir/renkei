/**
 * Bitbucket webhook delivery verification
 * (app/api/webhooks/bitbucket/route.ts), against the webhook secret
 * stored on the Bitbucket connector. A delivery proves itself one of two
 * ways.
 *
 * A webhook Renkei registered itself (lib/code/bitbucket-workspace-hooks.ts)
 * is created with that secret, and Bitbucket then signs each delivery:
 * `X-Hub-Signature: sha256=<hex HMAC-SHA256 of the raw body>`.
 *
 * A webhook registered by hand in Bitbucket's settings usually has no
 * secret of its own, so it carries the shared value instead, preferably in the `X-Renkei-Webhook-Secret` request
 * header (Bitbucket Cloud lets a webhook carry custom headers), and for
 * compatibility with webhooks registered before the header existed, as a
 * `?secret=` query parameter. The header is preferred because a URL is
 * copied, logged and shown in more places than a header ever is — the
 * proxy's request log redacts webhook queries for exactly that reason
 * (lib/request-log-redaction.ts).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/** The event keys the route queues, and so the ones a registered webhook asks for. */
export const BITBUCKET_WEBHOOK_EVENTS = [
  'repo:commit_status_updated',
  'pullrequest:approved',
  'pullrequest:changes_request_created',
] as const;

export const BITBUCKET_SIGNATURE_HEADER = 'x-hub-signature';

export const BITBUCKET_WEBHOOK_SECRET_HEADER = 'x-renkei-webhook-secret';

/** The secret a delivery presented: header first, then the legacy query parameter. */
export function presentedBitbucketSecret(
  headers: Headers,
  searchParams: URLSearchParams
): string | null {
  const fromHeader = headers.get(BITBUCKET_WEBHOOK_SECRET_HEADER);
  if (fromHeader) return fromHeader;
  return searchParams.get('secret');
}

export function verifyBitbucketSecret(provided: string | null, secret: string): boolean {
  if (!provided || !secret) return false;
  const left = Buffer.from(provided, 'utf8');
  const right = Buffer.from(secret, 'utf8');
  if (left.byteLength !== right.byteLength) return false;
  return timingSafeEqual(left, right);
}

/** Bitbucket's own signature over the raw body, for a webhook that has a secret. */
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
