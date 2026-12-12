/**
 * The background workers a UI flow waits on, for the browser suite's
 * server (RENKEI_E2E=1 on its own database: @renkei/db's
 * e2eDatabaseActive): the agents worker's agent_jobs consumer — the run
 * engine and the action executor (apps/worker-agents/src/embedded.ts) —
 * and the event dispatcher (apps/worker/src/embedded.ts), started inside
 * this process so one server is the whole app a spec drives. Each loop
 * waits on the queue's in-process notify (@renkei/db's queueSignal),
 * which this process's routes wake when they enqueue, so a run starts the
 * moment "Run now" enqueues it.
 *
 * Only the consumers: no sweeps, ingest or schedule loops. Tools run
 * through this server's own MCP endpoint, at RENKEI_WEB_INTERNAL_URL
 * (playwright.config.ts names it) or this server's own port.
 *
 * Only instrumentation.ts calls this, and only on the suite's database. A
 * deployment runs each worker as its own process and never reaches this
 * module.
 */

import { e2eDatabaseActive, queueSignal } from '@renkei/db';
import { startEmbeddedAgentsWorker } from '@renkei/worker-agents/embedded';
import { startEmbeddedEventDispatcher } from '@renkei/worker/embedded';
import { logger } from '@/lib/logger';

// register() re-runs on a dev recompile: one set of consumers per process.
// eslint-disable-next-line @typescript-eslint/consistent-type-assertions
const globalMarks = globalThis as unknown as { __renkeiEmbeddedWorkersStarted?: boolean };

function webBaseUrl(): string {
  const configured = process.env.RENKEI_WEB_INTERNAL_URL?.trim();
  return configured || `http://127.0.0.1:${process.env.PORT ?? 3000}`;
}

export function startEmbeddedWorkers(): void {
  if (globalMarks.__renkeiEmbeddedWorkersStarted) return;
  if (!e2eDatabaseActive()) {
    throw new Error("The in-process workers run on the browser suite's own database only");
  }
  globalMarks.__renkeiEmbeddedWorkersStarted = true;

  const url = webBaseUrl();
  startEmbeddedAgentsWorker({ webBaseUrl: url, wake: queueSignal('agent_jobs') });
  startEmbeddedEventDispatcher({ wake: queueSignal('events') });
  logger.warn(
    "the in-process agents worker and event dispatcher are running on the browser suite's database, reaching the web app at {url}",
    {
      component: 'web/embedded-workers',
      url,
    }
  );
}
