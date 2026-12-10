/**
 * A machine on the line: the Renkei CLI holds this open for as long as it
 * runs in a local code project's folder (lib/code/local/machine.ts).
 *
 * A POST, answered with a `text/event-stream`: the body says what the
 * machine is called and which folder it was started in
 * (`{ label, root, sendsQueue }`: `sendsQueue` true from the CLI's full
 * screen, which sends the chats' queue when a reply ends, so the page
 * holds back while it is connected), and the answer stays open. Down it
 * come
 *
 *  - `machine` — once, first: the id the CLI answers calls under;
 *  - `call` — a tool call to run there: `{ id, chatId, tool, input }`;
 *  - `cancel` — a call it was handed is given up (Stop, or its time ran
 *    out): `{ id }`. Whatever is running for it is to be killed.
 *
 * Answers go up as their own requests (`…/machines/[machineId]/calls/[callId]`).
 * One stream per person and project: connecting again takes the machine
 * over, and the stream before it closes. While the stream is open the
 * person's chats in the project have their code_* tools; when it closes,
 * the machine is gone and calls still in flight are refused.
 *
 * `runtime = 'nodejs'`: a stream held open for hours is not what the edge
 * runtime's budget is built for.
 */

import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { asRecord, isString } from '@renkei/guards';
import { resolveProjectAccess } from '@/lib/chat/access';
import { getProjectRow } from '@/lib/chat/projects';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import {
  MACHINE_POLL_MS,
  callCipher,
  onWake,
  type MachineCallEvent,
} from '@/lib/code/local/machine';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { onShutdown } from '@/lib/shutdown';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

const PING_MS = 15_000;
const LABEL_MAX = 120;
const ROOT_MAX = 1024;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  if (!isUuid(projectId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveProjectAccess(session.subject, projectId);
  const project = access ? await getProjectRow(projectId) : null;
  if (!project?.local) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = asRecord(await readJsonBody(request));
  const label = isString(body.label) ? body.label.trim() : '';
  const root = isString(body.root) ? body.root.trim() : '';
  if (!label || label.length > LABEL_MAX) {
    return jsonError(400, 'label', 'Say what the machine is called.');
  }
  if (!root || root.length > ROOT_MAX) {
    return jsonError(400, 'root', 'Say which folder the project is in.');
  }

  const store = getDataStore().codeMachines;
  const connection = randomUUID();
  const machine = await store.connect({
    projectId,
    subject: session.subject,
    label,
    root,
    connection,
    sendsQueue: body.sendsQueue === true,
    now: new Date(),
  });
  const attrs = { component: 'web/code/local', ...who(session), projectId, machine: label };
  logger.info('{actor} connected the machine "{machine}" to a local code project', attrs);

  const encoder = new TextEncoder();
  let closed = false;
  let close = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(
              event ? `event: ${event}\ndata: ${JSON.stringify(data)}\n\n` : ': ping\n\n'
            )
          );
        } catch {
          close();
        }
      };

      // One look at a time: a wake during a look asks for one more after it.
      let looking = false;
      let again = false;
      const look = async () => {
        if (closed) return;
        if (looking) {
          again = true;
          return;
        }
        looking = true;
        try {
          do {
            again = false;
            // Another stream took the machine over, or its row is gone.
            if (!(await store.touch(machine.id, connection, new Date()))) return close();
            for (const id of await store.takeCanceled(machine.id)) send('cancel', { id });
            for (const call of await store.claimCalls(machine.id, new Date())) {
              // The chat's own content, opened for its owner, who is on
              // this line; or the project's, for a call its page made.
              const cipher = await callCipher(session.subject, machine, call);
              if (!cipher) {
                await store.cancelCall(call.id, new Date());
                continue;
              }
              const opened: unknown = JSON.parse(cipher.open(call.input));
              send('call', {
                id: call.id,
                chatId: call.chatId,
                tool: call.tool,
                input: asRecord(opened),
              } satisfies MachineCallEvent);
            }
          } while (again && !closed);
        } catch (error) {
          logger.error(
            'the machine "{machine}" of {actor} could not be handed its calls; its stream was closed: {error}',
            { ...attrs, error: error instanceof Error ? error.message : String(error) }
          );
          close();
        } finally {
          looking = false;
        }
      };

      const poll = setInterval(() => void look(), MACHINE_POLL_MS);
      const ping = setInterval(() => send('', null), PING_MS);
      const unsubscribeWake = onWake(machine.id, () => void look());
      const unsubscribeShutdown = onShutdown(() => close());
      close = () => {
        if (closed) return;
        closed = true;
        clearInterval(poll);
        clearInterval(ping);
        unsubscribeWake();
        unsubscribeShutdown();
        request.signal.removeEventListener('abort', close);
        void store.disconnect(machine.id, connection, new Date()).catch(() => {});
        logger.info('the machine "{machine}" of {actor} disconnected', attrs);
        try {
          controller.close();
        } catch {
          // Already closed from the other end.
        }
      };
      request.signal.addEventListener('abort', close, { once: true });

      send('machine', { id: machine.id });
      void look();
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
