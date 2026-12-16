/**
 * invariant: runs anywhere: browser, edge runtime or Node. No imports, and
 * only web standards (setTimeout/clearTimeout, AbortSignal/EventTarget,
 * Promise, Date.now). A `node:` import, a Node-only timer field or
 * NodeJS.Timeout in a signature would break the browser and edge builds.
 * `ReturnType<typeof setTimeout>` is the portable spelling for a timer
 * handle: `number` under the DOM lib, `Timeout` under Node's.
 */

export interface RetryOptions {
  /** invariant: in milliseconds, for the whole operation, every retry included. */
  timeout?: number;

  /** invariant: retries after the first attempt, so total attempts = 1 + maxRetries. */
  maxRetries?: number;

  backoffStrategy?: 'linear' | 'exponential';

  /**
   * invariant: in milliseconds. Retry n (from 1) waits backoffOffset * n when
   * linear and backoffOffset * 2^(n-1) when exponential.
   */
  backoffOffset?: number;

  signal?: AbortSignal;

  /** invariant: called before the wait that precedes each retry. */
  onRetry?: (attempt: number, error: Error, nextDelayMs: number) => void;
}

export class RetryExhaustedError extends Error {
  constructor(
    message: string,
    readonly lastError: Error,
    readonly attempts: number
  ) {
    super(message);
    this.name = 'RetryExhaustedError';
  }
}

export class OperationAbortedError extends Error {
  constructor(message: string = 'Operation was aborted') {
    super(message);
    this.name = 'OperationAbortedError';
  }
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const {
    timeout = 180_000,
    maxRetries = 2,
    backoffStrategy = 'exponential',
    backoffOffset = 1_000,
    signal,
    onRetry,
  } = options;

  if (signal?.aborted) {
    throw new OperationAbortedError();
  }

  const startTime = Date.now();
  const totalAttempts = 1 + maxRetries;
  let lastError: Error | null = null;

  for (let attemptNumber = 0; attemptNumber < totalAttempts; attemptNumber++) {
    const elapsed = Date.now() - startTime;
    if (elapsed >= timeout) {
      throw new RetryExhaustedError(
        `Operation timed out after ${elapsed}ms (timeout: ${timeout}ms) and ${attemptNumber} attempt${attemptNumber === 1 ? '' : 's'}`,
        lastError || new Error('Unknown error'),
        attemptNumber
      );
    }

    if (signal?.aborted) {
      throw new OperationAbortedError();
    }

    const remainingTime = timeout - elapsed;
    const attemptTimeout = Math.min(60_000, remainingTime);

    // invariant: both the timer and the abort listener must be torn down once
    // the attempt settles. A surviving timer keeps the Node event loop alive for
    // its full duration (60s on a default-timeout call, on every success),
    // and a surviving listener accumulates on a signal the caller reuses.
    let attemptTimer: ReturnType<typeof setTimeout> | undefined;
    let attemptAbortHandler: (() => void) | undefined;

    try {
      const result = await new Promise<T>((resolve, reject) => {
        attemptTimer = setTimeout(
          () => reject(new Error(`Attempt ${attemptNumber + 1} exceeded ${attemptTimeout}ms`)),
          attemptTimeout
        );

        // why: racing the signal is what makes abort responsive during an
        // attempt. Without it an abort sits unnoticed until the attempt
        // finishes on its own, up to the full 60s cap.
        if (signal) {
          attemptAbortHandler = () => reject(new OperationAbortedError());
          signal.addEventListener('abort', attemptAbortHandler, { once: true });
        }

        fn().then(resolve, reject);
      });

      return result;
    } catch (error) {
      // why: an abort is the caller's decision, not a failure to retry against.
      if (error instanceof OperationAbortedError) throw error;

      lastError = error instanceof Error ? error : new Error(String(error));

      if (attemptNumber === totalAttempts - 1) {
        throw new RetryExhaustedError(
          `Operation failed after ${totalAttempts} attempt${totalAttempts === 1 ? '' : 's'}: ${lastError.message}`,
          lastError,
          totalAttempts
        );
      }

      const nextRetryNumber = attemptNumber + 1;
      const delay =
        backoffStrategy === 'exponential'
          ? backoffOffset * Math.pow(2, nextRetryNumber - 1)
          : backoffOffset * nextRetryNumber;

      const elapsedWithDelay = elapsed + delay;
      if (elapsedWithDelay >= timeout) {
        throw new RetryExhaustedError(
          `Cannot retry after ${timeout}ms timeout (would need to wait ${delay}ms, elapsed: ${elapsed}ms)`,
          lastError,
          attemptNumber + 1
        );
      }

      if (onRetry) {
        onRetry(attemptNumber + 1, lastError, delay);
      }

      await new Promise<void>((resolve, reject) => {
        let abortHandler: (() => void) | undefined;

        const timeoutHandle = setTimeout(() => {
          // why: the wait finished without an abort. Drop the listener, or it
          // outlives every retry on a caller-owned signal.
          if (abortHandler) signal?.removeEventListener('abort', abortHandler);
          resolve();
        }, delay);

        if (signal) {
          abortHandler = () => {
            clearTimeout(timeoutHandle);
            reject(new OperationAbortedError());
          };
          signal.addEventListener('abort', abortHandler, { once: true });
        }
      });
    } finally {
      if (attemptTimer !== undefined) clearTimeout(attemptTimer);
      if (attemptAbortHandler) signal?.removeEventListener('abort', attemptAbortHandler);
    }
  }

  // invariant: should never be reached.
  throw new RetryExhaustedError(
    `Unexpected error in retry logic`,
    lastError || new Error('Unknown error'),
    totalAttempts
  );
}
