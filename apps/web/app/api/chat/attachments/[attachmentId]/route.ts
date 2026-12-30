/**
 * Download and delete. A download goes through the app under the
 * caller's session — to whoever may read the artifact (artifact-access.ts:
 * its owner, a person it is shared with, a member of a space holding
 * it, a reader of its chat), opened under the key their access resolves,
 * since the store holds the bytes sealed — as an attachment with the
 * content type forced to something a browser will not execute, unless it
 * is an image, a PDF or plain text it can safely show. The file is sent
 * as a stream, never held whole, and a `Range` request gets just those
 * bytes: that is what lets a browser pause a download, resume it, and
 * pick it up after a dropped connection, each part under a fresh session
 * check. Delete is the
 * owner's and removes the file for everyone; a space editor deleting
 * someone else's file detaches it from the space instead
 * (`?spaceId=`).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { chatRequestContext, jsonError, readBytesError } from '@/lib/chat/route-support';
import { openAttachmentStream } from '@/lib/chat/attachments';
import { parseRange, rangeStillApplies } from '@/lib/http-range';
import { resolveArtifactAccess } from '@/lib/chat/artifact-access';
import { fetchCopyAgain } from '@/lib/chat/artifact-save-back';
import { deleteArtifact, detachFromSpace } from '@/lib/chat/artifact-library';
import { currentVersionOf, earlierVersion } from '@/lib/chat/artifact-versions';

export const runtime = 'nodejs';

const SAFE_INLINE = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> }
): Promise<Response> {
  const { attachmentId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveArtifactAccess(session.subject, attachmentId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  // `?version=` reads the file as it was (artifact-versions.ts); the
  // newest version, like no version at all, is the file as it is now.
  const askedVersion = new URL(request.url).searchParams.get('version');
  let row: Pick<
    typeof access.row,
    'id' | 'blobKey' | 'filename' | 'contentType' | 'sizeBytes' | 'ownerSubject'
  > = access.row;
  let stamp = access.row.updatedAt.getTime().toString(36);
  if (askedVersion !== null) {
    if (!/^[1-9]\d{0,8}$/.test(askedVersion)) return jsonError(404, 'not-found', 'No such version');
    const number = Number(askedVersion);
    const earlier = await earlierVersion(access.row, number);
    if (earlier) {
      row = { ...earlier, id: access.row.id, ownerSubject: access.row.ownerSubject };
      stamp = `v${number}`;
    } else if (number !== (await currentVersionOf(access.row.id))) {
      return jsonError(404, 'not-found', 'No such version');
    }
  }
  // The file as it is now: a replaced file is another one, and a download
  // of the old one does not resume into it.
  const etag = `"${row.id}-${stamp}"`;
  const asked = rangeStillApplies(request.headers.get('if-range'), etag)
    ? parseRange(request.headers.get('range'), row.sizeBytes)
    : 'whole';
  const inline = SAFE_INLINE.test(row.contentType);
  const encodedName = encodeURIComponent(row.filename).replace(/'/g, '%27');
  const headers = {
    'Content-Type': inline ? row.contentType : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    ETag: etag,
  };
  if (asked === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'Content-Range': `bytes */${row.sizeBytes}` },
    });
  }
  const range = asked === 'whole' ? undefined : asked;
  let file = await openAttachmentStream(row, access.cipher, range);
  // The copy of a SharePoint or OneDrive file in an archived chat is gone:
  // it is fetched again, and this request answered from it whole.
  if (!file.ok && file.err.type === 'NOT_FOUND' && askedVersion === null && !range) {
    const again = await fetchCopyAgain(session.subject, attachmentId);
    if (again) {
      row = again.row;
      file = await openAttachmentStream(row, again.cipher);
    }
  }
  if (!file.ok) return readBytesError(file.err.type);
  return new Response(responseBodyOf(file.val.body), {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      'Content-Length': String(file.val.length),
      ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${row.sizeBytes}` } : {}),
    },
  });
}

/**
 * The file's stream as a response body, read only as fast as the client
 * takes it. A file that stops opening half way errors the body, so the
 * response ends short of its Content-Length rather than looking whole.
 */
function responseBodyOf(source: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const chunks = source[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) return controller.close();
      controller.enqueue(next.value);
    },
    async cancel() {
      await chunks.return?.();
    },
  });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> }
): Promise<Response> {
  const { attachmentId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const spaceId = new URL(request.url).searchParams.get('spaceId');
  const access = await resolveArtifactAccess(
    session.subject,
    attachmentId,
    spaceId && isUuid(spaceId) ? spaceId : null
  );
  if (!access) return jsonError(404, 'not-found', 'No such file');
  if (access.role === 'owner' && !spaceId) {
    await deleteArtifact(access.row);
    return NextResponse.json({ ok: true, detached: false });
  }
  const target = spaceId && isUuid(spaceId) ? spaceId : access.spaceId;
  if (!target) return jsonError(404, 'not-found', 'No such file');
  const detached = await detachFromSpace({
    actorSubject: session.subject,
    artifactId: access.row.id,
    spaceId: target,
  });
  if (!detached.ok) {
    return detached.err.type === 'FORBIDDEN'
      ? jsonError(403, 'read-only', 'Only the space’s owner and editors can remove its files.')
      : jsonError(404, 'not-found', 'No such file');
  }
  return NextResponse.json({ ok: true, detached: true });
}
