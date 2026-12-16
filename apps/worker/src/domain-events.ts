/**
 * why: provider handlers (a WebEx delivery fetched with the watcher's token,
 * a mail surfacing from a Graph delta round) used to call their subscribers
 * directly, each wired by hand. Now they end by publishing one normalized
 * domain event onto the `events` queue under a `domain:{provider}` source
 * lane, and handlers/domain-dispatch.ts delivers it to every subscriber.
 * What consumes an event is dispatch configuration, not connector wiring.
 *
 * invariant: a failed publish throws, failing the provider event into the
 * normal retry path. That is safe only because the publish is the handler's
 * last act: the retry re-fetches and re-publishes, it does not replay
 * subscriber side effects. Subscriber failures retry only the cheap dispatch
 * row, never the provider work.
 *
 * invariant: `data` keys are the trigger catalog's contract. Every key becomes
 * a `trigger.*` variable the builder promises (@renkei/agents
 * trigger-catalog), so an entry there and a publish here change together.
 */

import { getDataStore } from '@renkei/db';
import { eventsQueue } from './queue';

/**
 * security: a domain event carries identifiers plus a small preview, never
 * full bodies. Subscribers refetch by id under the owner's own grant, which
 * re-checks access.
 */
export const BODY_PREVIEW_CHARS = 1_024;

/**
 * vendor: a Graph delta round replays changed items, so a read-status flip on
 * last month's mail arrives just like a new message, and a full mailbox
 * rebuild replays everything.
 *
 * why: this recency window (with the rebuild skip at the call site) is what
 * keeps "an email arrives" meaning arrives.
 */
const MAIL_RECENCY_MS = 24 * 60 * 60_000;

export function isRecentMail(receivedDateTime: string): boolean {
  const received = Date.parse(receivedDateTime);
  return Number.isFinite(received) && Date.now() - received < MAIL_RECENCY_MS;
}

export async function subjectForMicrosoftAccount(accountId: string): Promise<string | null> {
  const grant = await getDataStore().providerGrants.find('microsoft', accountId);
  return grant?.subject ?? null;
}

export interface DomainEventInput {
  /**
   * invariant: the catalog source, which becomes the `domain:{provider}` lane.
   * 'batch' is published by the batch-jobs worker (batch-jobs/lifecycle.ts)
   * rather than a provider handler, but rides the same seam.
   */
  provider: 'webex' | 'microsoft' | 'zoom' | 'batch';
  /** example: 'message.received', a catalog type. */
  type: string;
  /**
   * why: carried in the payload, not pre-filtered, so dispatch owns the v1
   * scoping rule (only the owner's agents fire) and a future audience
   * widening changes one place.
   */
  ownerSubject: string;
  /** invariant: keys must match the catalog's provides; they become trigger.* variables. */
  data: Record<string, unknown>;
  /** invariant: the source object's own timestamp (ISO), when the provider gives one. */
  occurredAt?: string;
  /**
   * invariant: names the sequence of messages that must stay serial through
   * dispatch. Pass the intake event's key tail so serialization survives the
   * hop.
   */
  orderingKey: string;
}

/**
 * why: throws on enqueue failure. By the time a provider handler publishes,
 * delivering to subscribers is its whole remaining job, so the event should
 * fail into the retry path rather than complete having told no one.
 */
export async function publishDomainEvent(event: DomainEventInput): Promise<void> {
  const enqueued = await eventsQueue.producer.enqueue({
    source: `domain:${event.provider}`,
    type: event.type,
    payload: {
      ownerSubject: event.ownerSubject,
      provider: event.provider,
      data: event.data,
      ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}),
    },
    orderingKey: `domain/${event.orderingKey}`,
  });
  if (!enqueued.ok) {
    throw new Error(
      `domain event ${event.provider}/${event.type} not published: ${enqueued.err.message ?? 'unknown'}`
    );
  }
}
