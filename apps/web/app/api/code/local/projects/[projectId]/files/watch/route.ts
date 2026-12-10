/**
 * A local code project's files, watched by its page (the Files tab and
 * the strip over it): one `text/event-stream` GET. Down it come
 *
 *  - `machine` — `{ machine }`: the viewer's own machine for the project,
 *    `{ label, root, connected }` (what it is called, its folder, and
 *    whether its CLI is on the line), or null when they never connected
 *    one. Sent first, and when it changes.
 *  - `changed` — `{ at }`: the CLI said the folder changed since; the page
 *    reads the folders and the file it shows again. Not sent at the start.
 *
 * The machine's row is read every second, as the machine's own stream
 * reads its calls; a change said in this process wakes it at once.
 * `runtime = 'nodejs'`: a stream held open for hours is not what the edge
 * runtime's budget is built for.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { resolveProjectAccess } from '@/lib/chat/access';
import { getProjectRow } from '@/lib/chat/projects';
import { chatRequestContext } from '@/lib/chat/route-support';
import { filesWatchEvents, NOTHING_SEEN } from '@/lib/code/local/files-watch';
import { MACHINE_POLL_MS, MACHINE_SEEN_WITHIN_MS, onWake } from '@/lib/code/local/machine';
import { onShutdown } from '@/lib/shutdown';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

const PING_MS = 15_000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isUuid(projectId)) return notFound();
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const subject = ready.context.session.subject;
  const access = await resolveProjectAccess(subject, projectId);
  const project = access ? await getProjectRow(projectId) : null;
  if (!project?.local) return notFound();
  const store = getDataStore().codeMachines;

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
      let seen = NOTHING_SEEN;
      let looking = false;
      let unsubscribeWake = () => {};
      const look = async () => {
        if (closed || looking) return;
        looking = true;
        try {
          const machine = await store.getLastForProject(projectId, subject);
          // Woken at once when this process hears the machine's folder changed.
          if (machine && !seen.wakeKey) {
            unsubscribeWake = onWake(`files:${machine.id}`, () => void look());
          }
          const next = filesWatchEvents(
            seen,
            machine,
            new Date(Date.now() - MACHINE_SEEN_WITHIN_MS)
          );
          seen = { ...next.seen, wakeKey: machine ? `files:${machine.id}` : seen.wakeKey };
          for (const event of next.events) {
            write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
          }
        } catch {
          close();
        } finally {
          looking = false;
        }
      };
      const poll = setInterval(() => void look(), MACHINE_POLL_MS);
      const ping = setInterval(() => write(': ping\n\n'), PING_MS);
      const unsubscribeShutdown = onShutdown(() => close());
      close = () => {
        if (closed) return;
        closed = true;
        clearInterval(poll);
        clearInterval(ping);
        unsubscribeWake();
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
      'X-Accel-Buffering': 'no',
    },
  });
}
