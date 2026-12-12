/**
 * For a test whose code under test waits on a timer it is not about: the
 * Graph and Webex rate limiters, whose token buckets refill on the clock
 * (200 ms a call once a bucket is empty), or a code checkout's clone poll
 * (2 s a look). The test runs on Jest's fake timers and hands the call to
 * `settle`, which moves the fake clock from one timer to the next until
 * the call is done: the timers still fire in order and the deadlines still
 * hold, only the waiting is not real.
 */

/** Await `work`, running the fake clock forward whenever it waits on a timer. */
export async function settle<T>(work: Promise<T>): Promise<T> {
  let done = false;
  work.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    }
  );
  while (!done) await jest.advanceTimersToNextTimerAsync();
  return work;
}
