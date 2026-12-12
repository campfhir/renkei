/**
 * What happens after a run finishes: chained agents and the failure
 * notification event.
 *
 * Chaining is authorized on the TARGET — agent B runs after agent A only
 * because B's owner attached an "after A" trigger — and guarded in
 * createAgentRun: the child's lineage carries every ancestor agent id, so
 * A→B→A refuses at the second A, and depth stops at the org's ceiling. A
 * refused chain lands on the target trigger's last_error, where its owner
 * looks.
 *
 * Failures become an ordinary `agents/run.failed` event on the interactive
 * queue: notification delivery (owner's Outlook mail, WebEx DM) belongs to
 * the interactive worker, which owns those connector paths.
 *
 * There is deliberately NO automatic thread reply here: an agent that
 * should answer in the triggering room stages that reply itself
 * (webex_send_message with trigger.roomId/messageId), where the owner
 * controls whether and what it says.
 */

import { agentAttrs, getDataStore } from '@renkei/db';
import type { QueueProducer } from '@renkei/queue';
import { agentDefinitionOf, isOrganizationBot } from '@renkei/agents';
import { createAgentRun } from '@renkei/agents/runs';
import type { FinalizedRun } from './engine';
import { logger } from './logger';
import { notifyChatAsker } from './chat-ask-notification';
import { AWAITING_TEAMMATE } from './teammates';

/**
 * A bot that handed part of its task to this one and is waiting for the
 * answer (teammates.ts, the engine's hand-off pause) is woken now, however
 * this run ended: its re-entry reads what this run wrote. A wake that is
 * not queued is not lost: the waiting run's own deadline wakes it.
 */
async function wakeWaitingParent(producer: QueueProducer, run: FinalizedRun): Promise<void> {
  const store = getDataStore();
  const link = await store.agentRuns.findChainLink(run.runId);
  if (!link?.parentRunId) return;
  const parent = await store.agentRuns.findForExecution(link.parentRunId);
  if (!parent || parent.status !== 'waiting' || parent.errorKind !== AWAITING_TEAMMATE) return;
  const enqueued = await producer.enqueue({
    source: `agents:${parent.agentId}`,
    type: 'run',
    payload: { runId: parent.id },
    orderingKey: `agent:${parent.agentId}`,
  });
  if (!enqueued.ok) {
    logger.warn(
      'agent "{agent}" of {owner} finished the task a teammate is waiting on, but that teammate’s run was not woken; it carries on when its wait runs out',
      {
        component: 'worker-agents/finalize',
        ...(await agentAttrs(run.agentId)),
        runId: run.runId,
        waitingRunId: parent.id,
      }
    );
  }
}

export function createFinalizeHook(agentProducer: QueueProducer, eventsProducer: QueueProducer) {
  return async function onFinalized(run: FinalizedRun): Promise<void> {
    // A quiet stop is the run ASKING for invisibility: no notification,
    // no chained agents. History still has it; nothing else. A 'stopped'
    // run (nothing to do) is quiet by construction — and guarded here
    // explicitly too, because nothing was done to notify or chain from.
    // 'canceled' is the same story from the other direction: someone
    // outside the run asked it to stop, so they already know — engine.ts
    // always pairs it with quiet: true, but the status check stays here
    // as a second, explicit guard against ever chaining from one.
    // Whoever asked from a chat hears the answer, a quiet one included:
    // it is the reply to what they asked, not a notice about the agent.
    await notifyChatAsker(run);
    await wakeWaitingParent(agentProducer, run);
    const agent = await agentAttrs(run.agentId);
    if (run.quiet || run.status === 'stopped' || run.status === 'canceled') {
      logger.info(
        'run {runId} of agent "{agent}" of {owner} ended quietly ({status}); nobody is notified and no chained agent starts',
        {
          component: 'worker-agents/finalize',
          ...agent,
          runId: run.runId,
          status: run.status,
        }
      );
      return;
    }

    // The failure notice is mailed from the owner's own mailbox, and the
    // organization's bot has no owner and no mailbox: whoever it worked
    // for has the notice in their feed, and the admins see it on its page.
    if (run.status === 'failed' && isOrganizationBot(run.ownerSubject)) return;

    if (run.status === 'failed') {
      const enqueued = await eventsProducer.enqueue({
        source: 'agents',
        type: 'run.failed',
        payload: {
          runId: run.runId,
          agentId: run.agentId,
          ownerSubject: run.ownerSubject,
          errorKind: run.errorKind,
        },
      });
      if (!enqueued.ok) {
        logger.warn(
          'run {runId} of agent "{agent}" of {owner} failed, but the failure notice was not queued; the owner is not told',
          {
            component: 'worker-agents/finalize',
            ...agent,
            runId: run.runId,
            errorKind: run.errorKind ?? undefined,
          }
        );
      }
      return;
    }

    // The parent run's chain state seeds the children's guards.
    const store = getDataStore();
    const parent = await store.agentRuns.findChainLink(run.runId);
    const parentLineage = Array.isArray(parent?.lineage)
      ? parent.lineage.filter((entry): entry is string => typeof entry === 'string')
      : [];

    const finishedAgent = await store.agents.findRunSettings(run.agentId);

    const chained = await store.agents.listChainTargets(run.agentId);

    for (const trigger of chained) {
      // The chained agent and its owner, for the lines createAgentRun writes.
      const chainedAgent = await agentAttrs(trigger.agentId);
      const produced = [
        ...(run.vars.summary ? [`Its summary: ${run.vars.summary}`] : []),
        ...(run.vars.result ? [`Its result:\n${run.vars.result}`] : []),
      ].join('\n');
      const result = await createAgentRun(
        agentProducer,
        {
          agentId: trigger.agentId,
          ownerSubject: trigger.ownerSubject,
          definition: agentDefinitionOf(trigger),
          llmModelId: trigger.llmModelId,
          triggerId: trigger.triggerId,
          triggerKind: 'agent',
          parentRunId: run.runId,
          lineage: [...parentLineage, run.agentId],
          initialState: {
            parentSummary: `The bot “${finishedAgent?.name ?? run.agentId}” finished successfully.${produced ? `\n${produced}` : ''}`,
          },
        },
        { log: (message, meta) => logger.debug(message, { ...chainedAgent, ...meta }) }
      );
      if (result.ok) {
        await store.agents.markTriggerFired(trigger.triggerId);
      } else {
        await store.agents.markTriggerFailed(
          trigger.triggerId,
          result.err.message ?? `The chained run could not be started (${result.err.type}).`
        );
      }
    }
  };
}
