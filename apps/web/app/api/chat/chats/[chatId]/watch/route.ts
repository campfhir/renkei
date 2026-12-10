/**
 * A chat, watched: one `text/event-stream` GET for a client that wants to
 * hear of what it did not start (lib/chat/watch.ts). The Renkei CLI holds
 * it for the chat on its screen, so a message sent from the page runs in
 * the terminal too, and the queue behind a turn shows there.
 *
 * Down it come `turn` (`{ turnId }`, null when none is running) and, for
 * the owner, `queue` (`{ queue }`): each once at the start and then when
 * it changes; and `thread`, when the thread has grown since the last
 * look, for a reply that began and ended between two of them; and, for a
 * local code project's chat, `machine` (`{ machine }`, null while the
 * watcher's machine is not connected), at the start and when it changes,
 * which the page uses to send or hold its messages. The turn
 * itself is followed on its own stream (`…/turns/[turnId]/stream`).
 *
 * The chat's rows are read every second, as the turn stream's snapshot
 * path reads them: the turn may be running in another process, and the
 * queue is written by whichever page the person has open.
 *
 * `runtime = 'nodejs'`: a stream held open for hours is not what the edge
 * runtime's budget is built for.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { resolveChatAccess } from '@/lib/chat/access';
import { loadQueuedSends } from '@/lib/chat/queued-sends';
import { getProjectRow } from '@/lib/chat/projects';
import { getChatRow } from '@/lib/chat/store';
import { connectedMachine, machineView } from '@/lib/code/local/machine';
import { chatRequestContext } from '@/lib/chat/route-support';
import { getActiveTurn } from '@/lib/chat/turns';
import { NOTHING_WATCHED, watchEvents } from '@/lib/chat/watch';
import { onShutdown } from '@/lib/shutdown';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

const POLL_MS = 1_000;
const PING_MS = 15_000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  if (!isUuid(chatId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const access = await resolveChatAccess(ready.context.session.subject, chatId);
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // Only the owner sends, so only the owner has a queue to hear of.
  const owner = access.role === 'owner';
  const subject = ready.context.session.subject;
  // A local code project's chat also says whether the watcher's machine is connected.
  const project = access.chat.projectId ? await getProjectRow(access.chat.projectId) : null;
  const localProjectId = project?.local ? project.id : null;

  const encoder = new TextEncoder();
  let closed = false;
  let close = () => {};

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          close();
        }
      };

      let told = NOTHING_WATCHED;
      let looking = false;
      const look = async () => {
        if (closed || looking) return;
        looking = true;
        try {
          const [turn, queue, chat, machine] = await Promise.all([
            getActiveTurn(chatId),
            owner ? loadQueuedSends(chatId) : Promise.resolve([]),
            getChatRow(chatId),
            localProjectId
              ? connectedMachine(localProjectId, subject).then(machineView)
              : Promise.resolve(undefined),
          ]);
          // The chat was deleted while it was watched.
          if (!chat) return close();
          const next = watchEvents(told, {
            turnId: turn?.id ?? null,
            queue,
            threadAt: chat.lastMessageAt?.toISOString() ?? null,
            machine,
          });
          told = next.told;
          for (const event of next.events) {
            if (event.type === 'queue' && !owner) continue;
            write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
          }
        } catch {
          // The rows could not be read: the client connects again and is told afresh.
          close();
        } finally {
          looking = false;
        }
      };

      const poll = setInterval(() => void look(), POLL_MS);
      const ping = setInterval(() => write(': ping\n\n'), PING_MS);
      const unsubscribeShutdown = onShutdown(() => close());
      close = () => {
        if (closed) return;
        closed = true;
        clearInterval(poll);
        clearInterval(ping);
        unsubscribeShutdown();
        try {
          controller.close();
        } catch {
          // Already closed from the other end.
        }
      };
      request.signal.addEventListener('abort', close, { once: true });
      await look();
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Disables response buffering on nginx-fronted deployments.
      'X-Accel-Buffering': 'no',
    },
  });
}
