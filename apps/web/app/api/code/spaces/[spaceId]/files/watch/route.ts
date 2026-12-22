/**
 * What changes in the checkout, as it happens, for the code pane: the
 * sandbox worker's text/event-stream (apps/worker-sandbox files-watch.ts)
 * relayed until the browser goes. Any member may look, as with the tree.
 *
 * Following a checkout neither wakes its sandbox nor keeps it awake. With
 * no checkout yet, or its sandbox asleep, the answer is 204, which tells
 * an EventSource to stop asking; the pane asks again when something
 * happens (use-checkout-watch.ts). A sandbox suspended under an open
 * stream goes silent rather than hanging up, so a stream with not even a
 * ping for a while is ended here.
 *
 * `runtime = 'nodejs'`: a stream held open for as long as the pane is.
 */

import type { NextRequest } from 'next/server';
import { clientFailure, sandboxWorkspacesEnabled, sbWorkspaceWatch } from '@renkei/sandbox-client';
import { jsonError } from '@/lib/chat/route-support';
import { relayWhileHeard } from '@/lib/code/relay-stream';
import { codeSpaceContext } from '@/lib/code/route-access';
import { codeSpaceTarget } from '@/lib/code/scope';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { onShutdown } from '@/lib/shutdown';

export const runtime = 'nodejs';

/** Three of the worker's pings. */
const SILENCE_MS = 45_000;

const nothingToFollow = () => new Response(null, { status: 204 });

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; chatId?: string }> }
): Promise<Response> {
  const { spaceId, chatId } = await params;
  const ready = await codeSpaceContext(request, spaceId, { chatId });
  if (!ready.ok) return ready.response;
  const { session, space, workspaceId } = ready.context;
  if (!workspaceId || !(await sandboxWorkspacesEnabled())) return nothingToFollow();

  const controller = new AbortController();
  const end = () => controller.abort();
  request.signal.addEventListener('abort', end, { once: true });
  const events = await sbWorkspaceWatch(
    codeSpaceTarget(spaceId),
    { id: workspaceId },
    controller.signal
  );
  if (!events.ok) {
    const { err } = events;
    // Asleep, still cloning, or gone: nothing to follow for now.
    if (err.kind === 'op' && (err.status === 404 || err.status === 409)) return nothingToFollow();
    if (request.signal.aborted) return nothingToFollow();
    const failure = clientFailure(err);
    logger.warn(
      '{actor} cannot follow the files of "{space}" as they change ({status}: {error}); the code pane reads them again when a turn ends',
      {
        component: 'api/code/spaces/files/watch',
        ...who(session),
        space: space.name,
        spaceId,
        chatId,
        status: failure.status,
        error: 'message' in err && err.message ? err.message : failure.message,
      }
    );
    return jsonError(failure.status, 'watch', failure.message);
  }
  const unsubscribeShutdown = onShutdown(end);
  controller.signal.addEventListener('abort', unsubscribeShutdown, { once: true });
  return new Response(relayWhileHeard(events.val, SILENCE_MS, end), {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
