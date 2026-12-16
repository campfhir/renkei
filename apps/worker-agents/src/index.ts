/**
 * why: every agent run, an LLM loop with tool calls against the web app's
 * own MCP endpoint, executes in this process, so a slow model can never
 * sit in front of a webhook reply or an embedding job.
 *
 * invariant: there is no in-process state a replica could disagree on, so
 * scaling is adding containers. Claims are row-locked, ordering key
 * `agent:{agentId}` keeps one agent's runs serial across any number of
 * instances, the schedule sweep advances rows under an optimistic lock,
 * and the retention and janitor sweeps are idempotent.
 *
 * invariant: RENKEI_WEB_INTERNAL_URL is the base URL this process reaches
 * the web app on. Tools are executed through its MCP endpoint, as the run
 * owner.
 */

import { checkDataStore, closeDataStore } from '@renkei/db';
import { developmentDelegateKeyRefusal } from '@renkei/delegate-client';
import {
  agentJobsQueue,
  createSettledRetentionSweep,
  SETTLED_RETENTION_SWEEP_MS,
} from '@renkei/queue';
import { schedulePeriodicSweep } from '@renkei/worker-loop';
import { createAgentJobsConsumer } from './consumer';
import { createDraftSweep, DRAFT_SWEEP_INTERVAL_MS } from './draft-sweep';
import {
  createChatRetentionSweep,
  createChatTurnJanitor,
  CHAT_JANITOR_INTERVAL_MS,
  CHAT_RETENTION_INTERVAL_MS,
} from './chat-sweep';
import { createOptimizationSweep, OPTIMIZATION_SWEEP_INTERVAL_MS } from './optimization-sweep';
import { createScheduleSweep } from './schedule-sweep';
import { createBriefingSweep, BRIEFING_SWEEP_MS } from './briefing-sweep';
import { createApprovalSweep, APPROVAL_SWEEP_MS } from './approval-sweep';
import { createDeadRunSweep, DEAD_RUN_SWEEP_MS } from './dead-run-sweep';
import {
  createUsageRetentionSweep,
  createNotificationRetentionSweep,
  createRetentionSweep,
  createStuckRunJanitor,
  createChatPresenceSweep,
} from './maintenance';
import { createMemoryCompactionSweep, MEMORY_COMPACTION_SWEEP_MS } from './memory-compaction';
import { logger, attachPersistentLogging } from './logger';
import { watchLogLevel } from '@renkei/settings';

// why: 30s keeps a scheduled agent's mean lateness near 15s, the "runs when
// I said it would" feel. The sweep is one indexed select and optimistic
// updates, so halving the interval is cheap.
const SCHEDULE_SWEEP_MS = 30_000;
const RETENTION_SWEEP_MS = 60 * 60_000;
const JANITOR_SWEEP_MS = 10 * 60_000;

const queue = agentJobsQueue();

function webBaseUrl(): string {
  const raw = process.env.RENKEI_WEB_INTERNAL_URL?.trim();
  if (!raw) {
    // why: refusing to boot beats consuming runs that can only fail. Without
    // the web URL there is no tool execution at all.
    throw new Error('RENKEI_WEB_INTERNAL_URL is required (e.g. http://web:3000)');
  }
  return raw.replace(/\/+$/, '');
}

async function main(): Promise<void> {
  // security: the delegate key is this process's identity to the key
  // service; the compose file's development default is refused in
  // production (docs/delegate-key-design.md, "Callers").
  const delegateKeyRefusal = developmentDelegateKeyRefusal();
  if (delegateKeyRefusal) {
    console.error(`FATAL [worker-agents]: ${delegateKeyRefusal}`);
    process.exit(1);
  }
  await attachPersistentLogging();
  // why: every adapter starts at info, which holds only for the few seconds
  // before the database is reachable. Once it is, the org `logLevel` dial
  // (packages/settings) governs, polled and reapplied here so a saved
  // change takes effect without restarting this process.
  watchLogLevel(logger);

  if (!checkDataStore().ok) throw new Error('Database unavailable at boot');
  const consumer = createAgentJobsConsumer({ webBaseUrl: webBaseUrl() });

  // invariant: every sweep is replica-safe. The schedule advance is
  // optimistically locked, retention and the janitor are idempotent.
  const stopSweeps = [
    schedulePeriodicSweep(
      logger,
      'bot schedules',
      'worker-agents/schedule',
      SCHEDULE_SWEEP_MS,
      createScheduleSweep(queue.producer)
    ),
    // invariant: home briefings come due the same way; the advance is the lock.
    schedulePeriodicSweep(
      logger,
      'home briefings',
      'worker-agents/briefing-sweep',
      BRIEFING_SWEEP_MS,
      createBriefingSweep(queue.producer)
    ),
    // invariant: card claims are optimistically locked and duplicate resume
    // enqueues replay harmlessly.
    schedulePeriodicSweep(
      logger,
      'approval waits',
      'worker-agents/approval-sweep',
      APPROVAL_SWEEP_MS,
      createApprovalSweep(queue.producer)
    ),
    schedulePeriodicSweep(
      logger,
      'bot run retention',
      'worker-agents/retention',
      RETENTION_SWEEP_MS,
      createRetentionSweep()
    ),
    // invariant: the chat turn janitor and the chat retention sweep are both
    // idempotent. Retention deletes bytes before rows.
    schedulePeriodicSweep(
      logger,
      'chat turn janitor',
      'worker-agents/chat-janitor',
      CHAT_JANITOR_INTERVAL_MS,
      createChatTurnJanitor()
    ),
    schedulePeriodicSweep(
      logger,
      'chat retention',
      'worker-agents/chat-retention',
      CHAT_RETENTION_INTERVAL_MS,
      createChatRetentionSweep()
    ),
    schedulePeriodicSweep(
      logger,
      'bot notification retention',
      'worker-agents/notification-retention',
      RETENTION_SWEEP_MS,
      createNotificationRetentionSweep()
    ),
    // why: the run log and token ledger outlive their runs by design (a year);
    // this is the bound on that. Idempotent like the run sweep.
    schedulePeriodicSweep(
      logger,
      'bot usage retention',
      'worker-agents/usage-retention',
      RETENTION_SWEEP_MS,
      createUsageRetentionSweep()
    ),
    schedulePeriodicSweep(
      logger,
      'stuck runs',
      'worker-agents/janitor',
      JANITOR_SWEEP_MS,
      createStuckRunJanitor()
    ),
    // why: the agent_jobs table used to grow for ever, and every by-run lookup
    // in it slowed with it.
    schedulePeriodicSweep(
      logger,
      'bot job retention',
      'worker-agents/job-retention',
      SETTLED_RETENTION_SWEEP_MS,
      createSettledRetentionSweep({
        tables: ['agent_jobs'],
        logger,
        component: 'worker-agents/job-retention',
      })
    ),
    // why: on its own timer, so it runs even when the consumer is stuck.
    // Halting runs that will never finish lets a stalled backlog clear itself.
    schedulePeriodicSweep(
      logger,
      'dead runs',
      'worker-agents/dead-run-sweep',
      DEAD_RUN_SWEEP_MS,
      createDeadRunSweep()
    ),
    // invariant: a fixed age, with no per-tenant policy to read. An idempotent
    // bounded delete like the sweeps above.
    schedulePeriodicSweep(
      logger,
      'chat presence',
      'worker-agents/chat-presence-sweep',
      JANITOR_SWEEP_MS,
      createChatPresenceSweep()
    ),
    // invariant: both halves, the rescue of drafts stranded by a process that
    // died mid-flight and the pruning of old ones, are idempotent.
    schedulePeriodicSweep(
      logger,
      'bot drafts',
      'worker-agents/draft-sweep',
      DRAFT_SWEEP_INTERVAL_MS,
      createDraftSweep()
    ),

    schedulePeriodicSweep(
      logger,
      'bot optimizations',
      'worker-agents/optimization-sweep',
      OPTIMIZATION_SWEEP_INTERVAL_MS,
      createOptimizationSweep()
    ),
    // invariant: replica-safe by construction (equivalent summaries, idempotent
    // deletes); see memory-compaction.ts.
    schedulePeriodicSweep(
      logger,
      'memory compaction',
      'worker-agents/memory-compaction',
      MEMORY_COMPACTION_SWEEP_MS,
      createMemoryCompactionSweep()
    ),
  ];

  const shutdown = (signal: string): void => {
    logger.info('{signal} received, handing the current run back at its next checkpoint', {
      component: 'worker-agents/loop',
      signal,
    });
    consumer.stop();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  logger.info(
    'started {application} {version}; consuming the agent_jobs queue and running the sweeps',
    {
      component: 'worker-agents/loop',
    }
  );
  await consumer.loop.run();
  for (const stop of stopSweeps) stop();
  logger.info('stopped: the queue loop ended and every sweep was stopped', {
    component: 'worker-agents/loop',
  });
  await logger.flush();
  await closeDataStore();
}

void main().catch((error) => {
  console.error('[worker-agents] fatal:', error);
  process.exit(1);
});
