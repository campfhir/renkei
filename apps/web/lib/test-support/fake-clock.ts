/**
 * Every Graph call goes through the process-wide rate limiter in
 * @renkei/connector-microsoft, whose token buckets refill on the clock. A
 * test file that makes more calls than a bucket holds (ten for one grant)
 * would wait real time between them, 200 ms a call, for nothing the test is
 * about. A file that runs on Jest's fake timers hands each call to
 * `settle`, which moves the fake clock from one timer to the next until the
 * call is done: the limiter still paces the calls, in order and at its
 * rate, only the time it makes them wait is not real.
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
