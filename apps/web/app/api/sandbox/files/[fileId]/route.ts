/**
 * A file staged in the signed-in person's scratch space, opened in a
 * browser tab: where a card's "Open the document" link goes
 * (lib/sandbox/staged-file-link.ts). A Mirth channel or alert runs to
 * thousands of lines of XML, which a card cannot show in a form a person
 * can read; the card names the file and links here instead.
 *
 * The person is the session's and nothing in the link changes that: the
 * worker reads the file under their subject, so a link to somebody else's
 * file finds nothing. The scope and the agent in the link only say which
 * of their own scratch spaces it was staged in.
 *
 * Always answered as plain text that the browser may neither sniff nor
 * run: a staged file is whatever a tool or a script wrote, and XML served
 * as XML can carry script.
 */

import type { NextRequest } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { clientFailure, sbReadFile } from '@/lib/sandbox/service-client';
import { stagedFilePlaceOf } from '@/lib/sandbox/staged-file-link';
import { agentRoute } from '@/lib/mcp-tools/sandbox/shared';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export const runtime = 'nodejs';

type Params = { params: Promise<{ fileId: string }> };

const plain = (text: string, status: number): Response =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const session = await getSessionFromRequest(request);
  if (!session) return plain('Not signed in.', 401);
  const { fileId } = await params;
  const place = stagedFilePlaceOf(request.nextUrl.searchParams);
  if (!place) return plain('That link does not name a staged file.', 400);

  const read = await sbReadFile(
    {
      subject: session.subject,
      ...(place.scope ? { scope: place.scope } : {}),
      ...(place.agentId ? { route: agentRoute(place.agentId) } : {}),
    },
    fileId
  );
  if (!read.ok) {
    const failure = clientFailure(read.err);
    if (failure.status >= 500) {
      logger.error(
        '{actor} could not open a staged file: the sandbox answered {status} ({error}); nothing was shown',
        {
          component: 'api/sandbox/files',
          ...who(session),
          fileId,
          status: failure.status,
          error: failure.message,
        }
      );
    }
    return plain(
      failure.status === 404
        ? 'That file is no longer in your scratch space; staged files expire.'
        : failure.message,
      failure.status
    );
  }

  logger.info('{actor} opened the staged file "{filename}"', {
    component: 'api/sandbox/files',
    ...who(session),
    fileId,
    filename: read.val.filename,
  });
  const body = new ArrayBuffer(read.val.bytes.byteLength);
  new Uint8Array(body).set(read.val.bytes);
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(read.val.filename)}`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': 'private, no-store',
    },
  });
}
