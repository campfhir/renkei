/**
 * why: for the browser suite's app servers
 * (apps/web/lib/embedded-workers.ts), where one server is the whole app a
 * spec drives and the consumer claims what that server's routes enqueue the
 * moment they do. A real deployment runs this worker as its own process
 * (index.ts).
 *
 * invariant: only the events consumer: no provider sweeps, no embedding
 * (ingest) or batch-jobs worker. When the host passes a wake, the loop waits
 * on the store's queue notify rather than polling.
 */

import { wakeOnSignal, type LoopWake } from '@renkei/worker-loop';
import { eventsQueue } from './queue';
import { handlerFor } from './handlers';
import { registerConnectorHandlers } from './connector-handlers';
import { createEventLoop } from './loop';

export interface EmbeddedWorker {
  /** invariant: resolves once the event in hand has wound down. */
  stop(): Promise<void>;
}

export function startEmbeddedEventDispatcher(options: { wake?: LoopWake } = {}): EmbeddedWorker {
  registerConnectorHandlers();
  const claim = () => eventsQueue.consumer.claim();
  const loop = createEventLoop({
    ...(options.wake ? wakeOnSignal(options.wake, claim) : { claim }),
    complete: (event, outcome) => eventsQueue.consumer.complete(event, outcome),
    fail: (event, error) => eventsQueue.consumer.fail(event, error),
    handlerFor,
    label: 'worker/loop',
  });
  const running = loop.run();
  return {
    stop: async () => {
      loop.stop();
      await running;
    },
  };
}
