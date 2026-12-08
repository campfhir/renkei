/**
 * Talking to the Renkei web app as the signed-in person: JSON requests
 * and event streams, on the session this machine was given (store.ts).
 */

import { asRecord, isString } from '@renkei/guards';
import { createSseParser, type SseEvent } from './sse';

export interface Answer {
  status: number;
  ok: boolean;
  body: Record<string, unknown>;
  /** What the server said went wrong, in its own words; '' when it said nothing. */
  error: string;
}

export interface Api {
  server: string;
  request(method: string, path: string, body?: unknown): Promise<Answer>;
  /**
   * An event stream, read until it ends or `signal` aborts. A refusal
   * (not signed in, no such project) throws `StreamRefused` before the
   * first event.
   */
  stream(
    method: string,
    path: string,
    options: { body?: unknown; lastEventId?: string | null; signal: AbortSignal }
  ): AsyncGenerator<SseEvent>;
}

export class StreamRefused extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return asRecord(parsed);
  } catch {
    return {};
  }
}

export function createApi(server: string, session: string): Api {
  const base = server.replace(/\/+$/, '');
  const headers = (extra: Record<string, string> = {}) => ({
    cookie: `renkei_session=${session}`,
    ...extra,
  });
  return {
    server: base,
    async request(method, path, body) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: headers(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const parsed = await bodyOf(response);
      return {
        status: response.status,
        ok: response.ok,
        body: parsed,
        error: isString(parsed.error) ? parsed.error : '',
      };
    },
    async *stream(method, path, options) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: headers({
          accept: 'text/event-stream',
          ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(options.lastEventId ? { 'last-event-id': options.lastEventId } : {}),
        }),
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: options.signal,
      });
      if (!response.ok || !response.body) {
        const parsed = await bodyOf(response);
        throw new StreamRefused(
          response.status,
          isString(parsed.error) ? parsed.error : `the server answered ${response.status}`
        );
      }
      const parser = createSseParser();
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        yield* parser.feed(decoder.decode(value, { stream: true }));
      }
    },
  };
}
