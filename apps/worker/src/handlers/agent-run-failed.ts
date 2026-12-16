/**
 * invariant: each channel is independently gated: `runFailed.email` for the
 * Outlook mail, `runFailed.webex` for the WebEx note-to-self. A channel that
 * isn't connected is skipped silently either way. The run page shows the
 * failure regardless, so notification is reach, never the record.
 *
 * why: never throws on delivery. A notification retrying through the queue
 * would re-mail the owner every backoff. Only missing prerequisites (db
 * down) throw for redelivery.
 */

import { getDataStore } from '@renkei/db';
import { effectiveDelivery, getNotificationPrefs } from '@renkei/user-prefs';
import type { ClaimedEvent } from '../queue';
import type { EventHandler } from '../handlers';
import { deliverToOwnerChannels } from './owner-channels';
import { registrationUrl } from './feed-url';
import { logger } from '../logger';
import { whichAgentOf } from '../log-actor';

interface FailedPayload {
  runId: string;
  agentId: string;
  ownerSubject: string;
  errorKind: string | null;
}

function parsePayload(event: ClaimedEvent): FailedPayload | null {
  const payload: unknown = event.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const record: {
    runId?: unknown;
    agentId?: unknown;
    ownerSubject?: unknown;
    errorKind?: unknown;
  } = payload;
  if (typeof record.runId !== 'string' || typeof record.agentId !== 'string') return null;
  if (typeof record.ownerSubject !== 'string') return null;
  return {
    runId: record.runId,
    agentId: record.agentId,
    ownerSubject: record.ownerSubject,
    errorKind: typeof record.errorKind === 'string' ? record.errorKind : null,
  };
}

/**
 * why: a local copy. The worker cannot import apps/web's run-labels, and six
 * literals beat a shared package.
 */
function friendlyErrorKind(errorKind: string): string {
  switch (errorKind) {
    case 'step_failed':
      return 'a step failed';
    case 'config':
      return 'a setup problem';
    case 'timeout':
      return 'it ran out of time';
    case 'llm_auth':
      return 'an AI model sign-in problem';
    case 'llm_error':
      return 'an AI model error';
    case 'llm_rate_limit':
      return 'the AI model was busy';
    case 'guard':
      return 'a safety guard stopped it';
    default:
      return errorKind;
  }
}

export function createAgentRunFailedHandler(): EventHandler {
  return async (event) => {
    const payload = parsePayload(event);
    if (!payload) {
      logger.warn(
        'an agents/run.failed event arrived with a malformed payload; nobody was notified and it was dropped',
        { component: 'worker/agent-notify' }
      );
      return;
    }
    const store = getDataStore();

    // why: cheapest check first. Nothing on either channel means no grant
    // lookups and no Graph/WebEx calls.
    //
    // invariant: resolved through the agent's own override when it set one, same
    // as every other run event.
    const prefs = await getNotificationPrefs(payload.ownerSubject);
    const wanted = effectiveDelivery(prefs, payload.agentId, 'runFailed');
    if (!wanted.email && !wanted.webex) return;

    const [agent, run, base] = await Promise.all([
      store.agents.find(payload.agentId),
      store.agentRuns.findRunError(payload.runId),
      registrationUrl(),
    ]);

    const agentName = agent?.name ?? 'Your bot';
    const reason =
      run?.error ??
      (payload.errorKind ? friendlyErrorKind(payload.errorKind) : 'an unknown problem');
    const link = base ? `${base}/agents/${payload.agentId}/runs/${payload.runId}` : null;
    const bodyText = `Your bot “${agentName}” stopped on a failure: ${reason}${link ? `\n\nSee the run: ${link}` : ''}`;

    await deliverToOwnerChannels({
      ownerSubject: payload.ownerSubject,
      email: wanted.email,
      webex: wanted.webex,
      heading: `Bot “${agentName}” failed`,
      body: bodyText,
      log: {
        component: 'worker/agent-notify',
        ...(await whichAgentOf({
          agentId: payload.agentId,
          agentName: agent?.name,
          ownerSubject: payload.ownerSubject,
        })),
        runId: payload.runId,
      },
    });
  };
}
