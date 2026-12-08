/**
 * One turn, from this terminal: the prompt goes up as it would from the
 * page (`POST /api/chat/chats/:id/turns`), the turn runs on the server,
 * and its stream is followed here until it ends. The model's file and
 * command calls come back to this machine on its own line (machine.ts);
 * this only watches, answers what the turn asks the person, and passes on
 * a Stop.
 */

import { isString } from '@renkei/guards';
import type { Api } from './api';
import { Transcript, type PermissionAsk, type Printed } from './transcript';

export type PermissionDecision = 'once' | 'chat' | 'always' | 'deny';

export interface TurnIo {
  print(item: Printed): void;
  /** The turn waits on the person: may this tool run? */
  decide(ask: PermissionAsk): Promise<PermissionDecision>;
}

export type TurnEnd =
  | { started: true; status: string; error: string | null }
  | { started: false; status: number; error: string };

const RECONNECT_MS = 1_000;

export async function runTurn(
  api: Api,
  chatId: string,
  text: string,
  io: TurnIo,
  /** Aborts when the person stops the turn (Ctrl-C). */
  stop: AbortSignal
): Promise<TurnEnd> {
  const sent = await api.request('POST', `/api/chat/chats/${chatId}/turns`, { text });
  if (!sent.ok || !isString(sent.body.turnId)) {
    return {
      started: false,
      status: sent.status,
      error: sent.error || 'The message was not taken.',
    };
  }
  const turn = `/api/chat/chats/${chatId}/turns/${sent.body.turnId}`;
  // Stop is the server's to carry out: the turn ends there, and its end arrives on the stream.
  const onStop = () => void api.request('POST', `${turn}/cancel`).catch(() => {});
  stop.addEventListener('abort', onStop, { once: true });

  const transcript = new Transcript();
  const watching = new AbortController();
  let lastEventId: string | null = null;
  try {
    for (;;) {
      try {
        const events = api.stream('GET', `${turn}/stream`, {
          lastEventId,
          signal: watching.signal,
        });
        for await (const event of events) {
          if (event.id) lastEventId = event.id;
          const parsed: unknown = JSON.parse(event.data);
          for (const item of transcript.take(parsed)) {
            if (item.kind === 'end')
              return { started: true, status: item.status, error: item.error };
            io.print(item);
            if (item.kind === 'ask') {
              // Answered beside the stream: the turn's own events keep arriving meanwhile.
              void io.decide(item.ask).then((decision) =>
                api.request('POST', `${turn}/permission`, {
                  toolUseId: item.ask.toolUseId,
                  decision,
                })
              );
            }
          }
        }
      } catch {
        // The line dropped: the turn is still running there. Pick it up again.
      }
      await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
    }
  } finally {
    watching.abort();
    stop.removeEventListener('abort', onStop);
  }
}
