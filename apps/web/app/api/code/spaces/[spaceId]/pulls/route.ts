/**
 * A code space's pull requests, read with the signed-in person's own
 * grant on whichever host the repository is on (repo-host.ts). `?view=summary`
 * answers just what the space page's card shows — the open count and
 * the most recently updated PR — the full list otherwise, for the Pulls
 * page.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { codeSpaceContext } from '@/lib/code/route-access';
import { hostAdapterFor } from '@/lib/code/repo-host';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await codeSpaceContext(request, spaceId);
  if (!ready.ok) return ready.response;
  const { session, space } = ready.context;
  const origin = await getOrigin(request);
  const adapter = hostAdapterFor(space.repo!.provider, {
    subject: session.subject,
    origin: origin.ok ? origin.val : '',
  });
  if (!adapter)
    return jsonError(409, 'unsupported-host', 'This repository’s host is not supported.');
  const listed = await adapter.listPullRequests(space.repo!.fullName, {
    state: 'open',
    max: 25,
  });
  if (!listed.ok) {
    logger.warn(
      '{actor} opened the pull requests of the space "{space}" ({repository}), but the code host did not list them; the page showed the error: {error}',
      {
        component: 'api/code/spaces/pulls',
        ...who(session),
        spaceId,
        space: space.name,
        repository: space.repo!.fullName,
        error: listed.error,
      }
    );
    return jsonError(502, 'host', listed.error);
  }
  if (request.nextUrl.searchParams.get('view') === 'summary') {
    return NextResponse.json({
      openCount: listed.pullRequests.length,
      hasMore: listed.hasMore,
      mostRecent: listed.pullRequests[0] ?? null,
    });
  }
  return NextResponse.json({ pullRequests: listed.pullRequests, hasMore: listed.hasMore });
}
