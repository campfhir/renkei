/**
 * invariant: each `domain:{provider}` row goes to its subscribers in a fixed
 * order (the publish half is ../domain-events.ts). Knowledge is enqueued
 * strict and first: nothing irreversible has happened yet, so a failed
 * enqueue may throw and retry the whole dispatch row without double-firing
 * anything. Agents (fanOutAgentEvents) run after it, because a retry there
 * can double-fire in one narrow window (a trigger-bookkeeping write failing
 * after its run was created); keeping it last means that window never
 * replays the knowledge enqueue.
 *
 * invariant: per-trigger refusals (caps, cycles) are recorded on
 * agent_triggers.last_error by the fan-out and are never dispatch failures.
 * Only infrastructure errors (database, queue) throw.
 *
 * why: under the old direct wiring any fan-out failure was logged and
 * swallowed, and the event was simply lost.
 *
 * security: WebEx messages feeding knowledge is deliberate and user-visible.
 * The connectors page copy discloses that watched-space messages are
 * indexed, readable only via live room-membership checks
 * (createWebexUserAccessVerifier). If indexing is ever made optional, gate
 * the map entry and change that copy together. The unit indexed is a room's
 * day, not a message (handlers/webex-windows.ts).
 */

import { agentJobsQueue } from '@renkei/queue';
import { fanOutAgentEvents } from '@renkei/agents/event-fanout';
import { markWebexWindowDirty, windowDayOf } from './webex-windows';
import type { ClaimedEvent } from '../queue';
import type { EventHandler } from '../handlers';
import { logger } from '../logger';
import { whoIs } from '../log-actor';
import { isRecord } from '@renkei/guards';

const queue = agentJobsQueue();

interface DomainPayload {
  ownerSubject: string;
  provider: string;
  data: Record<string, unknown>;
  occurredAt?: string;
}

function payloadOf(event: ClaimedEvent): DomainPayload | null {
  const payload: unknown = event.payload;
  if (!isRecord(payload)) return null;
  if (typeof payload.ownerSubject !== 'string' || !payload.ownerSubject) return null;
  if (typeof payload.provider !== 'string' || !payload.provider) return null;
  if (!isRecord(payload.data)) return null;
  return {
    ownerSubject: payload.ownerSubject,
    provider: payload.provider,
    data: payload.data,
    occurredAt: typeof payload.occurredAt === 'string' ? payload.occurredAt : undefined,
  };
}

type KnowledgeSubscriber = (payload: DomainPayload) => Promise<void>;

/**
 * why: Microsoft and Zoom are deliberately absent. Their knowledge writes
 * live inside their sync handlers, where purge-before-ingest ordering is
 * inseparable from the delta/refetch round.
 */
const KNOWLEDGE_SUBSCRIBERS: Record<string, KnowledgeSubscriber> = {
  // invariant: a message is not indexed on its own. It marks its room's UTC day
  // dirty, and the window sweep rebuilds that day as one transcript-shaped
  // document (handlers/webex-windows.ts). Idempotent across watchers: two
  // opted-in users in one space mark the same (room, day) row.
  'webex/message.received': async (payload) => {
    const { roomId, messageId, text } = payload.data;
    if (typeof roomId !== 'string' || typeof messageId !== 'string' || typeof text !== 'string') {
      return;
    }
    if (!roomId || !messageId || !text) return;
    await markWebexWindowDirty(roomId, windowDayOf(payload.occurredAt), payload.ownerSubject);
  },
};

export function createDomainDispatchHandler(): EventHandler {
  return async (event) => {
    const payload = payloadOf(event);
    if (!payload) throw new Error('domain event payload missing ownerSubject/provider/data');

    const knowledge = KNOWLEDGE_SUBSCRIBERS[`${payload.provider}/${event.type}`];
    if (knowledge) await knowledge(payload);

    // why: the event's owner is resolved once here, because the fan-out's own
    // lines are written from a synchronous adapter below.
    const owner = await whoIs(payload.ownerSubject);
    const { started, filtered } = await fanOutAgentEvents(
      queue.producer,
      {
        source: payload.provider,
        type: event.type,
        ownerSubject: payload.ownerSubject,
        payload: payload.data,
        // why: the firing-lock fallback for payloads without a stable id of their
        // own. A replay of this row (the retry window in the header) then still
        // counts as the same firing.
        eventId: event.id,
      },
      { log: (message, meta) => logger.debug(message, { ...meta, ...owner }) }
    );
    if (started.length > 0) {
      logger.debug("a {source}/{type} event started {count} run(s) of {actor}'s agents", {
        component: 'worker/domain-dispatch',
        ...owner,
        source: payload.provider,
        type: event.type,
        count: started.length,
      });
    }
    if (filtered > 0) {
      // why: said out loud, and at info rather than debug. A trigger that turned an
      // event away on its own filters is the answer to "why didn't my agent
      // run", and without this line the event simply vanishes, indistinguishable
      // from nothing having been listening at all.
      logger.info(
        "{count} of {actor}'s trigger(s) filtered out a {source}/{type} event on their own filters; no run was started for it",
        {
          component: 'worker/domain-dispatch',
          ...owner,
          source: payload.provider,
          type: event.type,
          count: filtered,
        }
      );
    }
  };
}
