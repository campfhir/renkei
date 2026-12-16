/**
 * vendor: Playwright's request context reads a response whole, so the
 * event stream is Node's own fetch with the browser's cookies.
 */

import type { Page } from '@playwright/test';
import { APP_BASE_URL } from '../constants';

export interface MachineCall {
  id: string;
  /** invariant: null for the page's own call (a code pane's reads). */
  chatId: string | null;
  tool: string;
  input: Record<string, unknown>;
}

export interface ConnectedMachine {
  id: string;

  nextCall(): Promise<MachineCall>;
  /**
   * why: the page's own calls before a turn's (the code pane reading the
   * folder as a local chat opens) are turned away with an error, for a test
   * about a turn and not about the pane.
   */
  nextTurnCall(): Promise<MachineCall>;
  /** invariant: resolves to the HTTP status. */
  answer(call: MachineCall, text: string, isError?: boolean): Promise<number>;
  /** invariant: resolves to the HTTP status. */
  changed(): Promise<number>;

  disconnect(): void;
}

export async function connectMachine(
  page: Page,
  spaceId: string,
  machine: { label: string; root: string }
): Promise<ConnectedMachine> {
  const cookies = await page.context().cookies(APP_BASE_URL);
  const headers = {
    'content-type': 'application/json',
    cookie: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
  };
  const line = new AbortController();
  const response = await fetch(`${APP_BASE_URL}/api/code/local/spaces/${spaceId}/machine`, {
    method: 'POST',
    headers,
    body: JSON.stringify(machine),
    signal: line.signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`the machine could not connect: ${response.status} ${await response.text()}`);
  }

  const calls: MachineCall[] = [];
  const waiting: ((call: MachineCall) => void)[] = [];
  let announce: (id: string) => void = () => {};
  const announced = new Promise<string>((resolve) => (announce = resolve));
  const read = async (body: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    let buffered = '';
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      buffered += decoder.decode(value, { stream: true });
      for (;;) {
        const end = buffered.indexOf('\n\n');
        if (end < 0) break;
        const frame = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        const event = /^event: (.*)$/m.exec(frame)?.[1];
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        if (!event || !data) continue;
        if (event === 'machine') announce(JSON.parse(data).id);
        if (event === 'call') {
          const call: MachineCall = JSON.parse(data);
          const next = waiting.shift();
          if (next) next(call);
          else calls.push(call);
        }
      }
    }
  };
  // why: the read ends with the line. An aborted read is the disconnect, not a failure.
  void read(response.body).catch(() => {});

  const id = await announced;
  const nextCall = (): Promise<MachineCall> => {
    const ready = calls.shift();
    return ready ? Promise.resolve(ready) : new Promise((resolve) => waiting.push(resolve));
  };
  const answer = async (call: MachineCall, text: string, isError = false) =>
    (
      await fetch(`${APP_BASE_URL}/api/code/local/machines/${id}/calls/${call.id}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text, isError }),
      })
    ).status;
  return {
    id,
    nextCall,
    nextTurnCall: async () => {
      for (;;) {
        const call = await nextCall();
        if (call.chatId !== null) return call;
        await answer(call, 'This machine does not answer the page in this test.', true);
      }
    },
    answer,
    changed: async () =>
      (
        await fetch(`${APP_BASE_URL}/api/code/local/machines/${id}/changes`, {
          method: 'POST',
          headers,
        })
      ).status,
    disconnect: () => line.abort(),
  };
}
