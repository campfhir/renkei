/**
 * The event dispatcher inside another process: the events-queue consumer
 * with every handler index.ts registers, running on the host's event
 * loop. For the browser suite's app servers
 * (apps/web/lib/embedded-workers.ts), where one server is the whole app a
 * spec drives and the consumer claims, the moment they are enqueued, what
 * that server's routes put on the queue; for nothing in a real deployment, which runs this
 * worker as its own process (index.ts).
 *
 * Only the events consumer: no provider sweeps, no embedding (ingest) or
 * batch-jobs worker. The loop waits on the store's queue notify rather
 * than polling, when the host passes one.
 */

import { wakeOnSignal, type LoopWake } from '@renkei/worker-loop';
import { eventsQueue } from './queue';
import { handlerFor } from './handlers';
import { registerConnectorHandlers } from './connector-handlers';
import { createEventLoop } from './loop';

export interface EmbeddedWorker {
  /** Stop claiming; resolves once the event in hand has wound down. */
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
