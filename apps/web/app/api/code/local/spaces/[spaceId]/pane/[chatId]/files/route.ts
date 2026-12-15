/**
 * A local chat's code pane on one file, or a folder, of the space on its
 * owner's machine (lib/code/local/pane.ts), answered as a repository's
 * `…/files` answers the same pane:
 *
 *  - GET `?path=` — the file: its text, `etag` (its SHA-256), language.
 *  - PUT `?path=` — save the body there. With `If-Match` only over the
 *    file as it was read: changed on the machine since, 409 `conflict`
 *    with what is there now. Without, over whatever is there (or new).
 *  - POST `{ path, kind }` — a new empty file or folder.
 *  - PATCH `{ from, to }` — rename or move; never over one that is there.
 *  - DELETE `?path=` — remove a file, or a folder and all in it.
 *
 * 409 `machine-offline` while no machine of theirs is connected.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { asRecord } from '@renkei/guards';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { languageForPath } from '@/lib/code/language';
import { FILE_MAX_BYTES, pagePath } from '@/lib/code/local/files';
import { paneCreate, paneDelete, paneMove, paneRead, paneWrite } from '@/lib/code/local/pane';
import { paneError, paneRequest, type PaneParams } from '@/lib/code/local/pane-route';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

function pathOf(request: NextRequest): string | null {
  const path = pagePath(request.nextUrl.searchParams.get('path'));
  return path ? path : null;
}

export async function GET(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const path = pathOf(request);
  if (!path) return jsonError(400, 'invalid', 'Say which file.');
  const read = await paneRead(ready.target, path);
  if (!read.ok) return paneError(read.err);
  const file = read.val;
  const shown = !file.binary && !file.tooLarge;
  return NextResponse.json({
    path,
    text: shown ? file.content : '',
    binary: file.binary,
    truncated: file.tooLarge,
    sizeBytes: file.size,
    totalLines: shown && file.content ? file.content.split('\n').length : 0,
    etag: file.sha256,
    language: languageForPath(path),
    source: 'checkout',
    editable: shown,
  });
}

export async function PUT(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const { session, target } = ready;
  const path = pathOf(request);
  if (!path) return jsonError(400, 'invalid', 'Say where the file goes.');
  const search = request.nextUrl.searchParams;
  const content = await request.text();
  if (
    Buffer.byteLength(content) > FILE_MAX_BYTES ||
    (search.has('offset') &&
      (search.get('offset') !== '0' || search.get('total') !== String(Buffer.byteLength(content))))
  ) {
    return jsonError(
      413,
      'too-large',
      `Files over ${FILE_MAX_BYTES / 1_048_576} MB are not sent to your machine from the page; copy them into the folder there.`
    );
  }
  // No If-Match: over whatever is there now, or a new file.
  let base = request.headers.get('if-match');
  if (base === null) {
    const now = await paneRead(target, path);
    if (now.ok) base = now.val.sha256;
    else if (now.err.code === 'not-found') base = '';
    else return paneError(now.err);
  }
  const written = await paneWrite(target, { path, content, base });
  if (!written.ok) {
    if (written.err.code === 'conflict') {
      const now = await paneRead(target, path);
      return NextResponse.json(
        {
          error: written.err.message,
          code: 'conflict',
          etag: now.ok ? now.val.sha256 : '',
          text: now.ok && !now.val.binary && !now.val.tooLarge ? now.val.content : null,
        },
        { status: 409 }
      );
    }
    if (written.err.code !== 'machine-offline') {
      logger.warn(
        '{actor} saved {path} from a local chat’s code pane, but their machine did not write it; nothing changed there: {error}',
        {
          component: 'web/code/local',
          ...who(session),
          ...target,
          path,
          error: written.err.message,
        }
      );
    }
    return paneError(written.err);
  }
  logger.info('{actor} saved {path} on their machine from a local chat’s code pane', {
    component: 'web/code/local',
    ...who(session),
    ...target,
    path,
    bytes: written.val.size,
  });
  return NextResponse.json({
    file: { path, sizeBytes: written.val.size, etag: written.val.sha256 },
  });
}

export async function POST(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const body = asRecord(await readJsonBody(request));
  const path = pagePath(body.path);
  if (!path) return jsonError(400, 'invalid', 'Say where the new file goes.');
  const made = await paneCreate(ready.target, { path, kind: body.kind === 'dir' ? 'dir' : 'file' });
  if (!made.ok) return paneError(made.err);
  return NextResponse.json({ ...made.val, created: true });
}

export async function PATCH(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const body = asRecord(await readJsonBody(request));
  const from = pagePath(body.from);
  const to = pagePath(body.to);
  if (!from || !to) return jsonError(400, 'invalid', 'Say what to rename, and to what.');
  const moved = await paneMove(ready.target, { from, to });
  if (!moved.ok) return paneError(moved.err);
  return NextResponse.json(moved.val);
}

export async function DELETE(request: NextRequest, context: PaneParams): Promise<Response> {
  const ready = await paneRequest(request, context);
  if (!ready.ok) return ready.response;
  const path = pathOf(request);
  if (!path) return jsonError(400, 'invalid', 'Say which file or folder to remove.');
  const removed = await paneDelete(ready.target, path);
  if (!removed.ok) return paneError(removed.err);
  logger.info('{actor} removed {path} on their machine from a local chat’s code pane', {
    component: 'web/code/local',
    ...who(ready.session),
    ...ready.target,
    path,
  });
  return NextResponse.json({ ...removed.val, deleted: true });
}
