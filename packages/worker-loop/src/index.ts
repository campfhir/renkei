/**
 * why: the loop is serial on purpose: one claimed message, fully handled,
 * then the next. Isolation between message classes comes from separate
 * queues and processes, and concurrency from running more loop instances
 * (row-locked claims and ordering keys make that safe), never from
 * in-process fan-out.
 *
 * why: the logger is injected because each worker app has its own
 * bored-logs instance stamped with its own package identity, and this
 * package must not choose one for them.
 */

export interface LoopLogger {
  debug(message: string, attrs?: Record<string, unknown>): void;
  warn(message: string, attrs?: Record<string, unknown>): void;
  error(message: string, attrs?: Record<string, unknown>): void;
}

/** invariant: these fields match @renkei/queue's rows. */
export interface LoopMessage {
  id: string;
  source: string;
  type: string;
  attempts: number;
}

export type LoopDisposition = { status: 'retry'; delaySeconds: number } | { status: 'dead' };

/**
 * invariant: nothing returned means the work was done; 'skipped' means the
 * handler decided there was nothing to do (no grant, a stale notification,
 * a feature switched off). Both are acks, recorded apart so the admin's
 * event monitor can tell the two.
 */
export type HandlerResolution = void | 'skipped';

/**
 * why: a handler stopping on purpose partway through a message (the
 * process is shutting down and the work reached a checkpoint it can be
 * resumed from) throws this so the loop hands the message back untouched
 * (`release`: pending again, no attempt spent) instead of failing it. The
 * next consumer then picks it up at once rather than after a retry backoff
 * or, worse, a lease expiry.
 */
export class MessageReleased extends Error {
  constructor(reason = 'the consumer is stopping') {
    super(reason);
    this.name = 'MessageReleased';
  }
}

/**
 * why: quick when draining a backlog, relaxed when idle. The idle delay
 * bounds per-hop latency for push-driven work: an event crosses up to
 * three queue hops (intake, domain lane, agent job), so 1s keeps the
 * webhook-to-agent-run feel well under the ~30s target while costing only a
 * few indexed single-row claim queries per second across all consumers.
 */
const BUSY_DELAY_MS = 100;
const IDLE_DELAY_MS = 1_000;
const CLAIM_TIMEOUT_MS = 5 * 60_000;
const HEARTBEAT_MS = 5 * 60_000;

export interface EventLoopDeps<M extends LoopMessage> {
  claim: () => Promise<M | null>;
  complete: (message: M, outcome?: 'processed' | 'skipped') => Promise<void>;
  fail: (message: M, error: string) => Promise<LoopDisposition>;
  /**
   * invariant: called when a handler threw MessageReleased. Omitted, a
   * released message is failed like any other error: a queue without the
   * operation still makes progress, just more slowly.
   */
  release?: (message: M) => Promise<void>;
  /**
   * invariant: false means the lease is already lost. Omitted (or without
   * `extendEveryMs`), the lease is never renewed.
   *
   * why: called every `extendEveryMs` while a handler runs, so a handler
   * that is slow but alive keeps its claim instead of having another
   * consumer reclaim the message and run it a second time beside it.
   */
  extend?: (message: M) => Promise<boolean>;
  /** invariant: well inside the queue's lease. */
  extendEveryMs?: number;
  /**
   * why: the loop stops renewing, and stops waiting, once a handler has
   * held one message this long. A handler that hangs then loses its lease
   * like a dead consumer's would, so the message is reclaimed (and, once
   * its attempts are spent, dead-lettered) rather than held, and its
   * ordering key with it, for as long as the process lives. The loop goes
   * on to claim the next message instead of sitting behind the hung one.
   *
   * invariant: should the handler settle after all, its outcome is still
   * put to the queue, which applies it only while this delivery holds the
   * lease. Default: no cap.
   */
  maxHoldMs?: number;
  /**
   * why: a query on a connection the network dropped without a word hangs
   * for good. Past this the loop stops waiting on the claim and claims
   * again, on a fresh connection.
   *
   * invariant: a message the late claim then yields is handed back
   * untouched (`release`). Default: five minutes; 0 waits for ever.
   */
  claimTimeoutMs?: number;
  /**
   * why: the debug line, saying the loop is alive and what it has done
   * since it last said so, tells a consumer that is idle from one that is
   * stuck.
   *
   * invariant: default five minutes; 0 says nothing.
   */
  heartbeatMs?: number;
  handlerFor: (
    message: Pick<M, 'source' | 'type'>
  ) => ((message: M) => Promise<HandlerResolution>) | undefined;
  logger: LoopLogger;
  busyDelayMs?: number;
  idleDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** why: distinguishes the processes' log lines. */
  label?: string;
}

export interface EventLoop {
  /** invariant: true when a message was claimed. */
  processOne(): Promise<boolean>;
  /** invariant: resolves once the current message has wound down. */
  run(): Promise<void>;
  stop(): void;
  /**
   * why: what a long handler polls at its own checkpoints to decide to
   * throw MessageReleased rather than carry on into work the process will
   * not live to finish.
   */
  readonly stopping: boolean;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type Waited<T> =
  { done: true; ok: true; value: T } | { done: true; ok: false; error: unknown } | { done: false };

/**
 * invariant: past the deadline the work itself is left running. No
 * deadline when `ms` is unset or 0.
 *
 * why: the result never rejects (a rejection comes back as `ok: false`),
 * so a caller that gives up on the work is not left holding an unhandled
 * rejection, and one that waits rethrows it.
 */
async function awaitOrAbandon<T>(work: Promise<T>, ms: number | undefined): Promise<Waited<T>> {
  const settled = work.then(
    (value) => ({ done: true, ok: true, value }) as const,
    (error: unknown) => ({ done: true, ok: false, error }) as const
  );
  if (ms === undefined || ms <= 0) return settled;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<{ done: false }>((resolve) => {
    timer = setTimeout(() => resolve({ done: false }), ms);
  });
  try {
    return await Promise.race([settled, deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createEventLoop<M extends LoopMessage>(deps: EventLoopDeps<M>): EventLoop {
  const busyDelayMs = deps.busyDelayMs ?? BUSY_DELAY_MS;
  const idleDelayMs = deps.idleDelayMs ?? IDLE_DELAY_MS;
  const claimTimeoutMs = deps.claimTimeoutMs ?? CLAIM_TIMEOUT_MS;
  const heartbeatMs = deps.heartbeatMs ?? HEARTBEAT_MS;
  const sleep = deps.sleep ?? defaultSleep;
  const component = deps.label ?? 'worker/loop';
  const logger = deps.logger;
  let running = true;

  function keepLease(event: M): () => void {
    const { extend, extendEveryMs } = deps;
    if (!extend || !extendEveryMs || extendEveryMs <= 0) return () => {};
    let renewing = false;
    let stopped = false;
    const timer = setInterval(() => {
      if (renewing || stopped) return;
      renewing = true;
      extend(event)
        .then((held) => {
          if (held || stopped) return;
          stop();
          logger.warn(
            'event {eventId} ({source}/{type}) lost its lease while being handled; another consumer may be running it too',
            {
              component,
              eventId: event.id,
              source: event.source,
              type: event.type,
            }
          );
        })
        .catch((error: unknown) => {
          // why: a database blip; the next tick tries again, well inside the lease.
          logger.warn(
            'the lease on event {eventId} was not renewed this tick; the next tick tries again: {error}',
            {
              component,
              eventId: event.id,
              error: error instanceof Error ? error.message : String(error),
            }
          );
        })
        .finally(() => {
          renewing = false;
        });
    }, extendEveryMs);
    // why: never the reason a stopping process stays up.
    timer.unref?.();
    function stop(): void {
      stopped = true;
      clearInterval(timer);
    }
    return stop;
  }

  function eventFields(event: M): Record<string, unknown> {
    return {
      component,
      eventId: event.id,
      source: event.source,
      type: event.type,
      attempts: event.attempts,
    };
  }

  async function settle(event: M, resolution: HandlerResolution): Promise<'processed' | 'skipped'> {
    const outcome = resolution === 'skipped' ? 'skipped' : 'processed';
    await deps.complete(event, outcome);
    return outcome;
  }

  async function settleError(
    event: M,
    error: unknown
  ): Promise<{ status: 'released' } | LoopDisposition> {
    if (error instanceof MessageReleased && deps.release) {
      await deps.release(event);
      return { status: 'released' };
    }
    return deps.fail(event, error instanceof Error ? error.message : String(error));
  }

  /**
   * why: a handler the loop stopped waiting for must still be heard, not
   * lost. Its outcome goes to the queue as it would have, and the queue
   * applies it only while this delivery still holds the lease (a reclaimed
   * message is the next consumer's).
   */
  function settleLate(event: M, work: Promise<HandlerResolution>): void {
    work
      .then(
        async (resolution) => {
          const outcome = await settle(event, resolution);
          logger.warn(
            'event {eventId} ({source}/{type}) finished ({outcome}) after the loop stopped waiting for it',
            { ...eventFields(event), outcome }
          );
        },
        async (error: unknown) => {
          const done = await settleError(event, error);
          logger.warn(
            'event {eventId} ({source}/{type}) failed after the loop stopped waiting for it and was marked {status}: {error}',
            {
              ...eventFields(event),
              error: error instanceof Error ? error.message : String(error),
              status: done.status,
            }
          );
        }
      )
      .catch((error: unknown) => {
        logger.error(
          'event {eventId} finished after the loop stopped waiting for it, but its outcome could not be put to the queue; the lease decides what happens to it: {error}',
          {
            ...eventFields(event),
            error: error instanceof Error ? error.message : String(error),
          }
        );
      });
  }

  /**
   * why: a claim that never answers was never going to, but a loop that
   * waited on it would never claim again, while the sweeps beside it ran
   * on, and nothing in the log would say so. Abandoning it after
   * `claimTimeoutMs` loses nothing: a message the late claim yields is
   * handed back.
   */
  async function claim(): Promise<M | null> {
    const pending = deps.claim();
    const claimed = await awaitOrAbandon(pending, claimTimeoutMs);
    if (claimed.done) {
      if (claimed.ok) return claimed.value;
      throw claimed.error;
    }
    logger.error(
      'the queue has not answered a claim in {claimTimeoutMs}ms; that claim is abandoned and a new one made on a fresh connection',
      { component, claimTimeoutMs }
    );
    pending
      .then(async (late) => {
        if (!late) return;
        logger.warn(
          'event {eventId} ({source}/{type}) arrived from a claim the loop had given up on; it was handed back untouched',
          eventFields(late)
        );
        if (deps.release) await deps.release(late);
      })
      .catch((error: unknown) => {
        logger.warn(
          'the claim the loop had given up on failed in the end, which changes nothing: {error}',
          {
            component,
            error: error instanceof Error ? error.message : String(error),
          }
        );
      });
    return null;
  }

  async function processOne(): Promise<boolean> {
    const event = await claim();
    if (!event) return false;

    // why: claiming used to be silent on success, so a message that was
    // picked up looked the same in the log as one never claimed at all.
    logger.debug(
      'claimed event {eventId} ({source}/{type}) on attempt {attempts}',
      eventFields(event)
    );

    const handler = deps.handlerFor(event);
    if (!handler) {
      const disposition = await deps.fail(
        event,
        `no handler registered for ${event.source}/${event.type}`
      );
      logger.warn(
        'no handler is registered for {source}/{type}; event {eventId} (attempt {attempts}) was marked {status}',
        { ...eventFields(event), status: disposition.status }
      );
      return true;
    }

    // why: renewed only while the handler runs: settling is the end of the hold.
    const stopRenewing = keepLease(event);
    const work = handler(event);
    const result = await awaitOrAbandon(work, deps.maxHoldMs);
    stopRenewing();
    if (!result.done) {
      // why: held past the cap, the lease is left to lapse so the queue can
      // reclaim the message, and this loop goes on to the next one rather
      // than sitting behind a handler that may never return.
      logger.error(
        'event {eventId} ({source}/{type}) was held past {maxHoldMs}ms; the loop stops waiting for it and renewing its lease, so the queue can reclaim it',
        { ...eventFields(event), maxHoldMs: deps.maxHoldMs }
      );
      settleLate(event, work);
      return true;
    }
    if (result.ok) {
      const outcome = await settle(event, result.value);
      logger.debug('completed event {eventId} ({source}/{type}): {outcome}', {
        component,
        eventId: event.id,
        source: event.source,
        type: event.type,
        outcome,
      });
      return true;
    }
    const error = result.error;
    const done = await settleError(event, error);
    if (done.status === 'released') {
      logger.warn(
        'event {eventId} ({source}/{type}) was released back to the queue on attempt {attempts}, to be picked up at once: {reason}',
        {
          ...eventFields(event),
          reason: error instanceof Error ? error.message : String(error),
        }
      );
      return true;
    }
    logger.error(
      'event {eventId} ({source}/{type}) failed on attempt {attempts} and was marked {status}: {error}',
      {
        ...eventFields(event),
        error: error instanceof Error ? error.message : String(error),
        status: done.status,
        stack: error instanceof Error ? error.stack : undefined,
      }
    );
    return true;
  }

  async function run(): Promise<void> {
    let claims = 0;
    let handled = 0;
    let lastHandledAt: number | null = null;
    let lastBeatAt = Date.now();
    while (running) {
      let hadWork = false;
      try {
        hadWork = await processOne();
      } catch (error) {
        // why: a claim/complete failure here is a database problem, not an
        // event problem; back off and let the loop retry.
        logger.error(
          'the loop itself threw outside any handler; it sleeps a beat and goes on claiming: {error}',
          {
            component,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
          }
        );
      }
      claims += 1;
      if (hadWork) {
        handled += 1;
        lastHandledAt = Date.now();
      }
      if (heartbeatMs > 0 && Date.now() - lastBeatAt >= heartbeatMs) {
        logger.debug(
          'loop alive: {claims} claims, {handled} messages handled since the last line; last message {lastMessageAgoMs}ms ago',
          {
            component,
            claims,
            handled,
            lastMessageAgoMs: lastHandledAt === null ? null : Date.now() - lastHandledAt,
          }
        );
        claims = 0;
        handled = 0;
        lastBeatAt = Date.now();
      }
      await sleep(hadWork ? busyDelayMs : idleDelayMs);
    }
  }

  return {
    processOne,
    run,
    stop: () => {
      running = false;
    },
    get stopping() {
      return !running;
    },
  };
}

/**
 * why: a wake a consumer can wait on instead of its idle poll, for a
 * consumer that shares a process with its producers: the data store's
 * queue notify (@renkei/db's QueueSignal).
 *
 * invariant: `version` moves on every wake.
 */
export interface LoopWake {
  readonly version: number;
  wait(since: number, timeoutMs: number): Promise<void>;
}

/**
 * invariant: an idle sleep returns as soon as something was enqueued since
 * the claim that found nothing (the version read just before it), and
 * otherwise lasts as long as it would have, so a message whose retry delay
 * runs out is still picked up by the poll. The short sleep between busy
 * claims stays a timer.
 */
export function wakeOnSignal<M>(
  wake: LoopWake,
  claim: () => Promise<M | null>,
  busyDelayMs = BUSY_DELAY_MS
): { claim: () => Promise<M | null>; sleep: (ms: number) => Promise<void> } {
  let seen = wake.version;
  return {
    claim: () => {
      seen = wake.version;
      return claim();
    },
    sleep: (ms) => (ms <= busyDelayMs ? defaultSleep(ms) : wake.wait(seen, ms)),
  };
}

/**
 * why: sweeps used to run inline at the front of the poll loop, and a
 * sweep that got stuck wedged event processing right along with it. Each
 * now runs on its own timer, never awaited by the event loop, so the worst
 * a wedged sweep can do is wedge itself.
 *
 * invariant: `tick` schedules its own next run only after the current one
 * settles, so a slow sweep skips a beat rather than piling up concurrent
 * runs of itself. A sweep failure is logged here and never propagates.
 */
export function schedulePeriodicSweep(
  logger: LoopLogger,
  label: string,
  component: string,
  intervalMs: number,
  sweep: () => Promise<void>
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function tick(): Promise<void> {
    logger.debug(`${label} sweep starting`, { component });
    try {
      await sweep();
      logger.debug(`${label} sweep finished`, { component });
    } catch (error) {
      logger.error(
        `the ${label} sweep threw and did not finish this pass; the next pass runs on schedule: {error}`,
        {
          component,
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        }
      );
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  }

  // invariant: the organization's log level (admin → Settings → Data & logs) must be
  // debug for the two lines above to actually show; it defaults to info.
  logger.debug(`${label} sweep scheduled every ${intervalMs}ms`, { component });
  void tick(); // why: first pass at boot, concurrent with event processing starting up
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
