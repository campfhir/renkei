/**
 * invariant: deliveries come from a user's own all-spaces webhook (opt-in on
 * the connectors page; no bot reads anything). Each opted-in user is an
 * independent stream, so two users sharing a space each publish exactly their
 * own event, never duplicates of each other's. What happens after the publish
 * is dispatch configuration (handlers/domain-dispatch.ts), not this handler's
 * concern.
 *
 * security: the one hard guard is that messages Renkei sent are skipped,
 * matched by id against the `webex_sent_messages` ledger. Renkei posts as the
 * user (an agent replying in a space, a note to self, a confirmed send all
 * carry the watcher's own token), so those posts return through the watcher's
 * webhook, and reacting to them would loop the pipeline against itself.
 *
 * why: this used to skip everything the watcher authored, which stopped the
 * loop by also throwing away every message the person actually typed. Their
 * own messages are content their own agents should be able to trigger on and
 * their own knowledge index should hold: a thread indexed with one side of the
 * conversation missing does not read as a conversation.
 */

import { getDataStore } from '@renkei/db';
import { WebexClient, type WebexMessage } from '@renkei/connector-webex';
import type { AuthedFetch } from '@renkei/delegate-client';
import type { ClaimedEvent } from '../queue';
import type { EventHandler } from '../handlers';
import { resolveWebexUserAccessByAccount } from './webex-linked-user';
import { publishDomainEvent, BODY_PREVIEW_CHARS } from '../domain-events';
import { logger } from '../logger';
import { whoHas, whoIs } from '../log-actor';

const NEARBY_MESSAGE_COUNT = 25;

/**
 * invariant: formatted the same way webex_list_messages renders a message for
 * the model (bracketed timestamp, sender, id, "in thread" marker), so a step
 * reading the pre-fetched context sees the shape it would have gotten by
 * calling the tool itself.
 */
function messageLine(message: WebexMessage): string {
  const text = message.text ?? '(no text — possibly a card or attachment)';
  const thread = message.parentId ? ` — in thread ${message.parentId}` : '';
  return `[${message.created ?? ''}] ${message.personEmail ?? ''} (${message.id})${thread}:\n  ${text.replace(/\n/g, '\n  ')}`;
}

/**
 * why: a deterministic pre-fetch of the room's recent history, so a step whose
 * job is "understand what's being discussed" does not spend a tool call and a
 * model turn on webex_list_messages to get there.
 * docs/trigger-filters-design.md makes the same cost argument for filtering.
 *
 * invariant: best-effort. A failed fetch must not cost the triggering message
 * its whole ingestion, so it degrades to '' rather than throwing; the step's
 * own webex_list_messages tool call remains a fallback.
 */
async function nearbyMessagesOf(
  client: Pick<WebexClient, 'listMessages'>,
  roomId: string
): Promise<string> {
  const result = await client.listMessages(roomId, NEARBY_MESSAGE_COUNT);
  if (!result.ok) return '';
  return result.val.map(messageLine).join('\n\n');
}

/**
 * why: throws when the ledger cannot be read, rather than guessing. Guessing
 * "no" re-enters the loop this guard exists to prevent; guessing "yes"
 * silently drops a real message. Throwing hands the row back to the queue,
 * which retries, and a database this handler cannot read is a database the
 * rest of the pipeline cannot use either.
 */
async function wasSentByRenkei(messageId: string): Promise<boolean> {
  const row = await getDataStore().webexSentMessages.find(messageId);
  return row !== null;
}

function payloadOf(event: ClaimedEvent): { messageId: string; accountId: string } | null {
  const payload: unknown = event.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const record: { id?: unknown; accountId?: unknown } = payload;
  if (typeof record.id !== 'string' || !record.id) return null;
  if (typeof record.accountId !== 'string' || !record.accountId) return null;
  return { messageId: record.id, accountId: record.accountId };
}

export function createWebexUserMessageHandler(
  deps: {
    resolveAccess?: typeof resolveWebexUserAccessByAccount;
    makeClient?: (auth: AuthedFetch) => Pick<WebexClient, 'getMessage' | 'listMessages'>;
    publish?: typeof publishDomainEvent;
    /** why: injectable so a test can drive the loop guard without a database. */
    wasSentByRenkei?: (messageId: string) => Promise<boolean>;
  } = {}
): EventHandler {
  const resolveAccess = deps.resolveAccess ?? resolveWebexUserAccessByAccount;
  const makeClient = deps.makeClient ?? ((auth: AuthedFetch) => new WebexClient(auth));
  const publish = deps.publish ?? publishDomainEvent;
  const wasSent = deps.wasSentByRenkei ?? wasSentByRenkei;

  return async (event) => {
    const payload = payloadOf(event);
    if (!payload) throw new Error('webex user-message payload missing id/accountId');

    const access = await resolveAccess(payload.accountId);
    if (!access) {
      // why: a grant revoked or unreadable leaves nothing to act as. The
      // registration itself rots away via 404s on the receipt route.
      logger.warn(
        "an all-spaces delivery arrived for {actor}'s webhook, but their WebEx grant is unusable (revoked or unreadable); the message was dropped",
        {
          component: 'webex/user-ingest',
          ...(await whoHas(payload.accountId)),
          accountId: payload.accountId,
          messageId: payload.messageId,
        }
      );
      return 'skipped';
    }

    const client = makeClient(access.auth);
    const messageResult = await client.getMessage(payload.messageId);
    if (!messageResult.ok) {
      throw new Error(`could not fetch WebEx message ${payload.messageId}`);
    }
    const message = messageResult.val;

    // invariant: the loop guard goes by identity, not authorship. A message
    // Renkei itself posted (as this user) must not re-enter the pipeline that
    // may have posted it. Anything else, including messages the watcher typed
    // themselves, goes through.
    if (await wasSent(message.id)) {
      logger.debug(
        'a message Renkei itself posted as {actor} came back through their webhook; it was skipped',
        {
          component: 'webex/user-ingest',
          ...(await whoIs(access.subject)),
          accountId: payload.accountId,
          messageId: message.id,
        }
      );
      return 'skipped';
    }
    if (!message.text) return 'skipped';

    await publish({
      provider: 'webex',
      type: 'message.received',
      // invariant: the watcher, the user whose all-spaces webhook delivered
      // this, is who the event is for. Often not the sender, and sometimes the
      // same person: a watcher's own messages reach their own agents and their
      // own index, and only what Renkei posted is held back.
      ownerSubject: access.subject,
      data: {
        text: message.text.slice(0, BODY_PREVIEW_CHARS),
        sender: message.personEmail ?? '',
        roomId: message.roomId,

        nearbyMessages: await nearbyMessagesOf(client, message.roomId),
        // vendor: 'direct' or 'group' per WebEx; '' when the API omits it,
        // which a space-type filter then fails closed on (trigger-filters.ts).
        roomType: message.roomType ?? '',
        messageId: message.id,
        // invariant: the thread root this message replies under, '' for a
        // top-level message.
        //
        // why: it is the one identifier that lets an agent answer in the same
        // thread (webex_send_message parentId) instead of posting a new
        // top-level message next to it.
        parentId: message.parentId ?? '',
      },
      occurredAt: message.created ?? undefined,
      orderingKey: `webex/${payload.accountId}/${message.roomId}`,
    });
  };
}
