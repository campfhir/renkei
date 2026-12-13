/**
 * One file of a local code space, on the viewer's own machine
 * (lib/code/local/files.ts): GET `?path=` reads it — its text, and the
 * checksum a save names; PUT `{ path, content, base }` saves it there,
 * `base` being the checksum it was read with (empty for a new file). A
 * file changed on the machine since is not overwritten: 409 `conflict`.
 * 409 `machine-offline` while no machine of theirs is connected.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { asRecord, isString } from '@renkei/guards';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { FILE_MAX_BYTES, pagePath, readFile, writeFile } from '@/lib/code/local/files';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/uuid';

type Params = { params: Promise<{ spaceId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { spaceId } = await params;
  if (!isUuid(spaceId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const path = pagePath(request.nextUrl.searchParams.get('path'));
  if (!path) return jsonError(400, 'invalid', 'That is not a file in the space.');
  const read = await readFile(ready.context.session.subject, spaceId, path);
  if (!read.ok) return jsonError(read.err.status, read.err.code, read.err.message);
  return NextResponse.json({ path, ...read.val });
}

export async function PUT(request: NextRequest, { params }: Params): Promise<Response> {
  const { spaceId } = await params;
  if (!isUuid(spaceId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = asRecord(await readJsonBody(request));
  const path = pagePath(body.path);
  if (!path) return jsonError(400, 'invalid', 'That is not a file in the space.');
  if (!isString(body.content)) return jsonError(400, 'invalid', 'A save has the file’s text.');
  if (Buffer.byteLength(body.content) > FILE_MAX_BYTES) {
    return jsonError(413, 'too-long', 'The file is too large to save from the page.');
  }
  const written = await writeFile(session.subject, spaceId, {
    path,
    content: body.content,
    base: isString(body.base) ? body.base : '',
  });
  if (!written.ok) {
    if (written.err.code !== 'conflict' && written.err.code !== 'machine-offline') {
      logger.warn(
        '{actor} saved a file of a local code space from its page, but their machine did not write it; nothing changed there: {error}',
        { component: 'web/code/local', ...who(session), spaceId, error: written.err.message }
      );
    }
    return jsonError(written.err.status, written.err.code, written.err.message);
  }
  logger.info('{actor} saved a file of a local code space on their machine from its page', {
    component: 'web/code/local',
    ...who(session),
    spaceId,
    bytes: written.val.size,
  });
  return NextResponse.json({ path, ...written.val });
}
