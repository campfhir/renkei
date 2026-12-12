/**
 * The agents worker inside another process: the agent_jobs consumer
 * (./consumer.ts — the run engine, the action executor, drafting and
 * optimization) running on the host's event loop. For the browser
 * suite's app servers (apps/web/lib/embedded-workers.ts), where one server
 * is the whole app a spec drives and the consumer claims, the moment they
 * are enqueued, what that server's routes put on the queue; for nothing in a real
 * deployment, which runs this worker as its own process (index.ts).
 *
 * Only the consumer: no schedule, approval, retention or janitor sweep.
 * The loop waits on the store's queue notify rather than polling, when
 * the host passes one.
 */

import type { LoopWake } from '@renkei/worker-loop';
import { createAgentJobsConsumer } from './consumer';

export interface EmbeddedWorker {
  /** Stop claiming; resolves once the message in hand has wound down. */
  stop(): Promise<void>;
}

export function startEmbeddedAgentsWorker(options: {
  /** The host web app's own base URL: tools run through its MCP endpoint. */
  webBaseUrl: string;
  wake?: LoopWake;
}): EmbeddedWorker {
  const consumer = createAgentJobsConsumer({
    webBaseUrl: options.webBaseUrl.replace(/\/+$/, ''),
    wake: options.wake,
  });
  const running = consumer.loop.run();
  return {
    stop: async () => {
      consumer.stop();
      await running;
    },
  };
}
