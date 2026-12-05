/**
 * Bitbucket webhook receipt — same shape as
 * webhooks/github/route.ts and webhooks/zoom/route.ts
 * (RENKEI.md Decision #17): verify, enqueue the raw delivery,
 * acknowledge. Matching and acting happens in the worker
 * (apps/worker/src/handlers/pr-pipeline-events.ts).
 *
 * Bitbucket has no app-level webhook the way a GitHub App does: one is
 * registered per workspace (covering every repository in it) or per
 * repository. An operator registers the workspace one from the Targets
 * page, as the organization's Bitbucket service account
 * (lib/ci/workspace-webhook.ts); it is created with the connector's webhook secret, so Bitbucket signs
 * each delivery (`X-Hub-Signature`). A webhook someone added by hand in
 * Bitbucket's own settings carries the same value instead as an
 * `X-Renkei-Webhook-Secret` header, or as a `?secret=` query parameter
 * if it was registered before the header existed
 * (lib/bitbucket-webhook.ts). Either proof is accepted.
 *
 * Useful to this feature: repo:commit_status_updated (a build/pipeline
 * status changed on some commit) and a review on a pull request
 * (pullrequest:approved, pullrequest:changes_request_created) — every
 * other event a repository's webhook might be configured to send is
 * acknowledged and dropped without enqueueing.
 */

import { NextRequest, NextResponse } from 'next/server';
import { webhookEventsQueue } from '@renkei/queue';
import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { ATLASSIAN_BITBUCKET_CONNECTOR } from '@/lib/atlassian-app';
import {
  BITBUCKET_SIGNATURE_HEADER,
  BITBUCKET_WEBHOOK_EVENTS,
  presentedBitbucketSecret,
  verifyBitbucketSecret,
  verifyBitbucketSignature,
} from '@/lib/bitbucket-webhook';
import { logger } from '@/lib/logger';
import {
  BITBUCKET_SIGNATURE_SHAPE,
  checkWebhookLimit,
  hasSignatureShape,
  malformedSignature,
  payloadTooLarge,
  readWebhookBody,
  tooManyRequests,
} from '@/lib/webhook-intake';
import { isRecord } from '@renkei/guards';

/** The event keys queued for the worker. */
const QUEUED_EVENT_KEYS = new Set<string>(BITBUCKET_WEBHOOK_EVENTS);

const eventsQueue = webhookEventsQueue();

export async function POST(request: NextRequest): Promise<NextResponse> {
  // Throttle, then the credential's presence, then a bounded body — all
  // before any config or database read (lib/webhook-intake.ts). The
  // credential is Bitbucket's signature or the shared secret itself; for
  // the secret, "shape" is only that one arrived and is not absurdly long.
  const verdict = checkWebhookLimit('bitbucket', request);
  if (!verdict.allowed) return tooManyRequests(verdict);
  const signatureHeader = request.headers.get(BITBUCKET_SIGNATURE_HEADER);
  const signature = hasSignatureShape(signatureHeader, BITBUCKET_SIGNATURE_SHAPE)
    ? signatureHeader
    : null;
  const providedSecret = presentedBitbucketSecret(request.headers, request.nextUrl.searchParams);
  const secretPresented = Boolean(providedSecret) && (providedSecret?.length ?? 0) <= 512;
  if (!signature && !secretPresented) return malformedSignature();
  const eventKey = request.headers.get('x-event-key');

  const bodyResult = await readWebhookBody(request);
  if (!bodyResult.ok) return payloadTooLarge();
  const rawBody = bodyResult.val;

  const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
  if (!keyResult.ok) {
    logger.error(
      'A Bitbucket webhook delivery arrived, but TOKEN_ENCRYPTION_KEY is missing or malformed so the connector secret cannot be read; answered 500 and the delivery was not queued',
      {
        component: 'bitbucket/webhook',
      }
    );
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  const configResult = await readConnectorConfigCached(
    ATLASSIAN_BITBUCKET_CONNECTOR,
    keyResult.val
  );
  if (!configResult.ok) {
    logger.error(
      'A Bitbucket webhook delivery arrived, but the Bitbucket connector configuration could not be read; answered 500 and the delivery was not queued: {error}',
      {
        component: 'bitbucket/webhook',
        error: configResult.err.message ?? configResult.err.type,
      }
    );
    return NextResponse.json({ error: 'Connector configuration unavailable' }, { status: 500 });
  }
  const config = configResult.val;
  const webhookSecret = config?.secrets.webhookSecret;
  if (!config || !config.enabled || typeof webhookSecret !== 'string' || !webhookSecret) {
    logger.warn(
      'A Bitbucket {type} delivery arrived, but the Bitbucket connector is off or has no webhook secret; answered 503 and the delivery was dropped',
      {
        component: 'bitbucket/webhook',
        type: eventKey ?? 'unknown',
      }
    );
    return NextResponse.json(
      { error: 'Bitbucket connector not configured for webhooks' },
      { status: 503 }
    );
  }

  const verified =
    verifyBitbucketSignature(rawBody, signature, webhookSecret) ||
    (secretPresented && verifyBitbucketSecret(providedSecret, webhookSecret));
  if (!verified) {
    logger.warn(
      "A Bitbucket {type} delivery was rejected (401) because neither its signature nor the secret it presented matches the connector's webhook secret; dropped",
      {
        component: 'bitbucket/webhook',
        type: eventKey ?? 'unknown',
      }
    );
    return NextResponse.json({ error: 'Invalid secret' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body' }, { status: 400 });
  }
  if (!isRecord(body)) {
    return NextResponse.json({ error: 'Malformed webhook payload' }, { status: 400 });
  }

  if (!eventKey || !QUEUED_EVENT_KEYS.has(eventKey)) {
    return NextResponse.json({ accepted: true, ignored: eventKey ?? 'unknown' });
  }

  const repository = isRecord(body.repository) ? body.repository : {};
  const repoFullName = typeof repository.full_name === 'string' ? repository.full_name : null;

  const enqueued = await eventsQueue.producer.enqueue({
    source: 'atlassian-bitbucket',
    type: eventKey,
    payload: body,
    orderingKey: repoFullName ? `bitbucket/${repoFullName}` : null,
  });
  if (!enqueued.ok) {
    logger.error(
      'Bitbucket sent a verified {type} event for {repository}, but it was not queued for the worker; answered 500 so Bitbucket retries: {error}',
      {
        component: 'bitbucket/webhook',
        type: eventKey,
        repository: repoFullName ?? '(unknown repository)',
        error: enqueued.err.message ?? 'unknown',
      }
    );
    return NextResponse.json({ error: 'Could not accept event' }, { status: 500 });
  }

  logger.debug(
    'Bitbucket sent a verified {type} event for {repository}; it was queued for the worker',
    {
      component: 'bitbucket/webhook',
      type: eventKey,
      repository: repoFullName ?? '(unknown repository)',
    }
  );
  return NextResponse.json({ accepted: true });
}
