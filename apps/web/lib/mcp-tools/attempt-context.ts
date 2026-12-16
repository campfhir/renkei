/**
 * why: the attempt cannot live on MCPToolContext. Tool handlers close over one
 * context built when the handler was registered, and handlers are cached and
 * shared: the cache key covers the caller, their scopes and the agent id, all
 * fixed for the life of a token. The attempt number changes on every retry of
 * every step. In the key it would mint a fresh handler (and re-register every
 * tool) per attempt. As a mutable field on the shared context it would race,
 * because two runs of the same agent hit the same cached handler and tool
 * handlers await between reading and using it. AsyncLocalStorage scopes the
 * value to one request's async execution, survives awaits, and is invisible to
 * every other in-flight request sharing the handler.
 *
 * invariant: anything reading this must cope with `undefined`. A human calling
 * the same tool from Claude is not on an attempt at all.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export interface AttemptInfo {
  /** invariant: counts from 1. */
  attempt: number;

  maxAttempts: number;
}

const storage = new AsyncLocalStorage<AttemptInfo>();

export const ATTEMPT_HEADER = 'x-renkei-attempt';
export const ATTEMPT_MAX_HEADER = 'x-renkei-attempt-max';

/**
 * security: the value is advisory context for a tool's own behaviour, never an
 * authorization input, so a caller that can forge headers gains nothing here.
 *
 * invariant: both headers present and sane, or undefined. A half-parsed
 * `{attempt: 3, maxAttempts: NaN}` would read as truth downstream, so the pair
 * is taken or neither is.
 */
export function attemptFromHeaders(headers: Headers): AttemptInfo | undefined {
  const attempt = Number(headers.get(ATTEMPT_HEADER));
  const maxAttempts = Number(headers.get(ATTEMPT_MAX_HEADER));
  if (!Number.isInteger(attempt) || attempt < 1) return undefined;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) return undefined;
  if (attempt > maxAttempts) return undefined;
  return { attempt, maxAttempts };
}

export function withAttempt<T>(info: AttemptInfo | undefined, work: () => T): T {
  return info ? storage.run(info, work) : work();
}

/** invariant: undefined when the caller is not an agent on a step, such as a person. */
export function currentAttempt(): AttemptInfo | undefined {
  return storage.getStore();
}

/**
 * why: one place, so every tool that mentions a retry says it the same way, in
 * the builder's "tries" vocabulary and not a third spelling.
 */
export function retryNote(): string | undefined {
  const info = currentAttempt();
  if (!info || info.attempt < 2) return undefined;
  return `(try ${info.attempt} of ${info.maxAttempts} — the previous try did not succeed.)`;
}
