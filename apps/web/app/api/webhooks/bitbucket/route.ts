/**
 * Bitbucket webhook receipt — same shape as
 * webhooks/github/route.ts and webhooks/zoom/route.ts
 * (RENKEI.md Decision #17): verify, enqueue the raw delivery,
 * acknowledge. Matching and acting happens in the worker
 * (apps/worker/src/handlers/pr-pipeline-events.ts).
 *
 * Bitbucket has no app-level webhook the way a GitHub App does. The one
 * webhook taken here is the workspace's, registered from the Targets page
 * as the organization's Bitbucket service account
 * (lib/ci/workspace-webhook.ts): it covers every repository in the
 * workspace and is created with the connector's webhook secret, so
 * Bitbucket signs each delivery (`X-Hub-Signature`) and an unsigned one
 * is refused (lib/bitbucket-webhook.ts).
 *
 * Acted on: a build status appearing or changing on a commit
 * (repo:commit_status_created, repo:commit_status_updated), a review on
 * a pull request (pullrequest:approved,
 * pullrequest:changes_request_created), a comment on one, and its being
 * merged or declined. The webhook also sends the rest of a pull
 * request's life (opened, pushes, a review taken back); those are
 * queued too, and the worker records each as skipped, so Events shows
 * everything Bitbucket sent. An event the webhook never asked for is
 * acknowledged and dropped.
 */

import { NextRequest, NextResponse } from 'next/server';
import { webhookEventsQueue } from '@renkei/queue';
import { loadKeyring } from '@renkei/crypto';
import { readConnectorConfigCached } from '@renkei/connector-config';
import { ATLASSIAN_BITBUCKET_CONNECTOR } from '@/lib/atlassian-app';
import {
  BITBUCKET_WEBHOOK_EVENTS,
  BITBUCKET_SIGNATURE_HEADER,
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

/** The event keys queued for the worker: every one the webhook asks for. */
const QUEUED_EVENT_KEYS = new Set<string>(BITBUCKET_WEBHOOK_EVENTS);

const eventsQueue = webhookEventsQueue();

export async function POST(request: NextRequest): Promise<NextResponse> {
  // Throttle, then the signature's shape, then a bounded body — all before
  // any config or database read (lib/webhook-intake.ts).
  const verdict = checkWebhookLimit('bitbucket', request);
  if (!verdict.allowed) return tooManyRequests(verdict);
  const signature = request.headers.get(BITBUCKET_SIGNATURE_HEADER);
  if (!hasSignatureShape(signature, BITBUCKET_SIGNATURE_SHAPE)) return malformedSignature();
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

  if (!verifyBitbucketSignature(rawBody, signature, webhookSecret)) {
    logger.warn(
      "A Bitbucket {type} delivery was rejected (401) because its signature did not verify against the connector's webhook secret; dropped",
      {
        component: 'bitbucket/webhook',
        type: eventKey ?? 'unknown',
      }
    );
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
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
