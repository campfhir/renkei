/**
 * why: nothing tells this route when a run changes, so it re-reads the run
 * every POLL_MS, but here, once, on the server. The browser holds one
 * long-lived `text/event-stream` GET and receives a message only when the
 * re-read differs from what it already has. This replaced the page polling
 * itself: no client-visible interval, no full-page `router.refresh()`, and
 * the DB load is one query per open run page per tick rather than one per
 * browser tab's own timer racing to reload the entire page.
 *
 * vendor: `runtime = 'nodejs'` because a `ReadableStream` kept open with
 * `setInterval` for minutes at a time is what the edge runtime's short
 * execution budget is not built for.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { resolveAgentAccess } from '@/lib/agents/access-grants';
import { getOwnerRunPageData, type OwnerRunPageData } from '@/lib/agents/run-page-data';
import { isRunSettled } from '@/lib/agents/run-labels';
import { isUuid } from '@/lib/uuid';

export const runtime = 'nodejs';

// why: short enough that a change reads as instant; long enough that a run
// page left open all afternoon costs one query every couple of seconds, not a
// busy loop.
const POLL_MS = 2_000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string; runId: string }> }
): Promise<Response> {
  const { agentId, runId } = await params;
  if (!isUuid(agentId) || !isUuid(runId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const access = await resolveAgentAccess(session.subject, agentId);
  if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const initial = await getOwnerRunPageData(
    access.ownerSubject,
    access.viewerIsOwner,
    agentId,
    runId
  );
  if (!initial) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const encoder = new TextEncoder();
  let closed = false;
  let lastSent = '';
  // why: shared with `cancel()` below, so a client disconnect stops the same
  // timer a settled run's own `close()` does.
  let timer: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // why: already closed from the other end; nothing left to do.
        }
      };

      const send = (data: OwnerRunPageData) => {
        if (closed) return;
        const payload = JSON.stringify(data);
        if (payload === lastSent) {
          // why: nothing changed, so a comment line, not a `run` event. The
          // connection reads as alive to any proxy in front of it without
          // giving the browser a duplicate to parse.
          controller.enqueue(encoder.encode(': ping\n\n'));
          return;
        }
        lastSent = payload;
        controller.enqueue(encoder.encode(`event: run\ndata: ${payload}\n\n`));
        if (isRunSettled(data.run.status)) close();
      };

      send(initial);
      if (closed) return;

      timer = setInterval(() => {
        if (closed) return;
        void getOwnerRunPageData(access.ownerSubject, access.viewerIsOwner, agentId, runId).then(
          (data) => {
            if (data) send(data);
          }
        );
      }, POLL_MS);
    },
    cancel() {
      // vendor: `cancel` runs when the browser navigated away or the
      // EventSource was closed, and the controller is already gone by then.
      // So this is `close()` above minus the `controller.close()` call.
      if (closed) return;
      closed = true;
      clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // vendor: nginx in front of a deployment buffers the response unless
      // told not to, and would hold the whole stream until it ends.
      'X-Accel-Buffering': 'no',
    },
  });
}
