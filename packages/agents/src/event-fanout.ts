/**
 * why: called inline from the interactive worker's pipeline at the moment
 * it sees the thing happen (a new mail in a sync round, a WebEx message
 * being captured). Fan-out is one indexed select plus an insert per hit,
 * cheap enough to live in the hot path.
 *
 * security: an event fires only agents whose OWNER the event belongs to
 * (the mail arrived in their mailbox, the message where they are the
 * linked user). An agent must not run on someone else's mail.
 *
 * security: the payload is identifiers plus small content (a ≤1KB body
 * preview), never bodies or attachments. The step's tool refetches by id
 * with the owner's own grant, which also re-checks access at use time.
 *
 * todo: shared mailboxes are deferred.
 */

import { getDataStore } from '@renkei/db';
import type { QueueProducer } from '@renkei/queue';
import { agentDefinitionOf } from './definition';
import { createAgentRun, type CreateAgentRunOptions } from './runs';
import { matchesTriggerEvent } from './trigger-catalog';

export interface AgentEventInput {
  /** example: source 'microsoft', type 'mail.received', as the catalog names them. */
  source: string;
  type: string;
  /** security: only this subject's agents fire. */
  ownerSubject: string;
  /** invariant: becomes trigger.* variables; keys must match the catalog's provides. */
  payload: Record<string, unknown>;
  /**
   * invariant: the delivery's queue-row id. It is the firing-lock fallback
   * for event types whose payload carries no stable identifier of its own.
   */
  eventId?: string;
}

/**
 * why: payload-derived where the payload has a stable id. Duplicate webhook
 * registrations produce distinct queue rows, and this is what makes the
 * SAME message delivered twice still count as one firing. The queue-row id
 * fallback still deduplicates replays of one delivery.
 */
function dedupeKeyFor(event: AgentEventInput): string | null {
  const payload = event.payload;
  const messageId = typeof payload.messageId === 'string' ? payload.messageId : '';
  if (messageId) return `msg:${messageId}`;
  const meetingUuid = typeof payload.meetingUuid === 'string' ? payload.meetingUuid : '';
  if (meetingUuid) return `meeting:${meetingUuid}`;
  // invariant: a batch reaches each of its states once, and a trigger listens
  // to one event type, so the batch id alone names the firing.
  const batchId = typeof payload.batchId === 'string' ? payload.batchId : '';
  if (batchId) return `batch:${batchId}`;
  // invariant: a deployment or health change names itself (@renkei/ci-blocks changes.ts).
  const changeId = typeof payload.changeId === 'string' ? payload.changeId : '';
  if (changeId) return `change:${changeId}`;
  return event.eventId ? `event:${event.eventId}` : null;
}

export interface FanOutResult {
  started: string[];
  /**
   * invariant: triggers that WOULD have fired but for their own filters.
   *
   * why: "no run" has two very different causes that look the same from
   * outside: nothing was listening, or something was listening and the
   * filter turned this event away. Only the second means a person wrote a
   * rule, and only the second is worth reading when an agent that should
   * have run did not.
   */
  filtered: number;
}

export async function fanOutAgentEvents(
  producer: QueueProducer,
  event: AgentEventInput,
  options: CreateAgentRunOptions = {}
): Promise<FanOutResult> {
  const store = getDataStore();
  const triggers = await store.agents.listEventTriggers({
    source: event.source,
    type: event.type,
    ownerSubject: event.ownerSubject,
  });

  const dedupeKey = dedupeKeyFor(event);
  const eventId = `${event.source}/${event.type}`;
  const started: string[] = [];
  let filtered = 0;
  for (const trigger of triggers) {
    const config: { match?: unknown } =
      typeof trigger.config === 'object' &&
      trigger.config !== null &&
      !Array.isArray(trigger.config)
        ? trigger.config
        : {};
    // why: the filter comes before the firing lock and before any run row
    // exists, so a filtered-out event costs this comparison and nothing else.
    // The rules live in trigger-filters.ts so the builder that renders a
    // filter and the worker that applies it cannot drift.
    if (!matchesTriggerEvent(eventId, config.match, event.payload)) {
      // why: counted, not just skipped. A filter working correctly and one that
      // is quietly wrong both look like an agent that did not run, so the one
      // number that separates them has to leave this loop.
      filtered += 1;
      continue;
    }
    // invariant: one run per (trigger, source event), across every worker
    // process. Whoever wins this INSERT creates the run; a lost conflict means
    // another process (or a replay of this delivery, or a duplicate webhook
    // registration's second delivery) already did.
    if (dedupeKey) {
      const claimed = await store.agentTriggerFirings.claim(trigger.triggerId, dedupeKey);
      if (!claimed) continue;
    }

    const result = await createAgentRun(
      producer,
      {
        agentId: trigger.agentId,
        ownerSubject: trigger.ownerSubject,
        definition: agentDefinitionOf({ instructions: trigger.instructions, tools: trigger.tools }),
        llmModelId: trigger.llmModelId,
        triggerId: trigger.triggerId,
        triggerKind: 'event',
        initialState: event.payload,
      },
      options
    );
    if (result.ok) {
      started.push(result.val.runId);
      if (dedupeKey) {
        await store.agentTriggerFirings.setRun(trigger.triggerId, dedupeKey, result.val.runId);
      }
      await store.agents.markTriggerFired(trigger.triggerId);
    } else {
      // why: release the claim so a redelivery may retry what a cap or outage
      // refused. Mirrors createAgentRun's own "better no trace than a phantom"
      // cleanup.
      if (dedupeKey) {
        await store.agentTriggerFirings.release(trigger.triggerId, dedupeKey);
      }
      // why: a refused run (cap, cycle) is the trigger's news to carry, never
      // the pipeline's to fail on.
      await store.agents.markTriggerFailed(
        trigger.triggerId,
        result.err.message ?? `The run could not be started (${result.err.type}).`
      );
    }
  }
  return { started, filtered };
}
