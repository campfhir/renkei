/**
 * Per-user WebEx webhook receipt — the all-spaces registration made with
 * the user's OWN token (there is no bot). Deliberately thin (RENKEI.md
 * Decision #17): verify the signature over the raw bytes against the
 * grant's own per-user secret, validate shape, enqueue; the worker fetches
 * the message with the same user's token and publishes it as a domain
 * event for dispatch to its subscribers.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorFields, describeAccountActor, getDataStore } from '@renkei/db';
import { webhookEventsQueue } from '@renkei/queue';
import { WEBEX_USER } from '@renkei/provider-grants';
import { verifyWebexSignature, parseWebhookPayload } from '@renkei/connector-webex';
import { logger } from '@/lib/logger';
import {
  WEBEX_SIGNATURE_SHAPE,
  checkWebhookLimit,
  hasSignatureShape,
  malformedSignature,
  payloadTooLarge,
  readWebhookBody,
  tooManyRequests,
} from '@/lib/webhook-intake';

const eventsQueue = webhookEventsQueue();

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ accountId: string }> }
): Promise<NextResponse> {
  const { accountId } = await params;

  // Throttle, then the credential's shape, then a bounded body — all before
  // any database read (lib/webhook-intake.ts).
  const verdict = checkWebhookLimit('webex', request);
  if (!verdict.allowed) return tooManyRequests(verdict);
  const signature = request.headers.get('x-spark-signature');
  if (!hasSignatureShape(signature, WEBEX_SIGNATURE_SHAPE)) return malformedSignature();

  const bodyResult = await readWebhookBody(request);
  if (!bodyResult.ok) return payloadTooLarge();
  const rawBody = bodyResult.val;

  let grant: { metadata: unknown; subject: string | null } | null;
  try {
    grant = await getDataStore().providerGrants.find(WEBEX_USER, accountId);
  } catch (error) {
    logger.error(
      'WebEx sent a delivery for the all-spaces webhook of {actor}, but the grant could not be read; answered 500 so WebEx retries: {error}',
      {
        component: 'webex/webhook',
        ...actorFields(await describeAccountActor(accountId)),
        accountId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    // 500 so WebEx retries instead of dropping the delivery.
    return NextResponse.json({ error: 'Database error' }, { status: 500 });
  }
  const metadata: { allSpaces?: unknown; allSpacesSecret?: unknown } =
    typeof grant?.metadata === 'object' && grant.metadata !== null && !Array.isArray(grant.metadata)
      ? grant.metadata
      : {};
  if (!grant || metadata.allSpaces !== true || typeof metadata.allSpacesSecret !== 'string') {
    // 404 rather than 503: a webhook for a revoked/opted-out grant should
    // die (WebEx deactivates persistently-failing registrations).
    return NextResponse.json({ error: 'No such registration' }, { status: 404 });
  }

  // Someone whose webhooks are stopped (gone thirty days, stopped by an
  // administrator, or deactivated) is answered as if the registration were
  // gone, so WebEx stops sending; the sweep repairs it once they are back.
  if (grant.subject && (await getDataStore().identities.webhooksStopped(grant.subject))) {
    return NextResponse.json({ error: 'No such registration' }, { status: 404 });
  }

  if (!verifyWebexSignature(rawBody, signature, metadata.allSpacesSecret)) {
    logger.warn(
      "A WebEx delivery for the all-spaces webhook of {actor} was rejected (401) because its signature did not verify against the grant's secret; dropped",
      {
        component: 'webex/webhook',
        ...actorFields(await describeAccountActor(accountId)),
        accountId,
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
  const payload = parseWebhookPayload(body);
  if (!payload.ok) {
    return NextResponse.json({ error: 'Malformed webhook payload' }, { status: 400 });
  }
  if (payload.val.type !== 'messages.created') {
    // Only messages are registered; anything else is noise, acknowledged
    // so WebEx does not retry it.
    return NextResponse.json({ accepted: false });
  }

  const enqueued = await eventsQueue.producer.enqueue({
    source: 'webex',
    type: 'user-message.created',
    payload: { ...payload.val.data, accountId },
    // One room's messages process in order per WATCHER — two opted-in
    // users in one space are separate, independently-ordered streams.
    orderingKey: payload.val.roomId ? `webex/${accountId}/${payload.val.roomId}` : null,
  });
  if (!enqueued.ok) {
    logger.error(
      'WebEx sent a verified messages.created event for {actor}, but it was not queued for the worker; answered 500 so WebEx retries: {error}',
      {
        component: 'webex/webhook',
        ...actorFields(await describeAccountActor(accountId)),
        accountId,
        roomId: payload.val.roomId ?? null,
        error: enqueued.err.message ?? 'unknown',
      }
    );
    return NextResponse.json({ error: 'Could not accept event' }, { status: 500 });
  }

  return NextResponse.json({ accepted: true });
}
