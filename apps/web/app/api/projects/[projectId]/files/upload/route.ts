/**
 * Add a file to a project that keeps its files in SharePoint: the raw
 * bytes as the body, the name in the query (as the library's upload
 * takes them). The file goes into the project's folder as the person
 * adding it; a project with no folder answers 409 and the file goes to
 * their library instead (`PUT /api/chat/attachments`).
 */

import { after, type NextRequest } from 'next/server';
import { getOrgSettings } from '@renkei/settings';
import { jsonError } from '@/lib/chat/route-support';
import { uploadFile } from '@/lib/projects/acting';
import { deferDescribe } from '@/lib/projects/describe-file';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export const runtime = 'nodejs';

const DEFAULT_MAX_BYTES = 20_971_520;

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;

  const url = new URL(request.url);
  const filename = url.searchParams.get('filename') ?? 'file';
  const contentType =
    url.searchParams.get('contentType') ??
    request.headers.get('content-type') ??
    'application/octet-stream';

  const settings = await getOrgSettings();
  const maxBytes = settings.ok ? settings.val.maxAttachmentBytes : DEFAULT_MAX_BYTES;
  const tooLarge = () =>
    jsonError(413, 'too-large', `Files are limited to ${Math.round(maxBytes / 1_048_576)} MB.`);
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > maxBytes) return tooLarge();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) return jsonError(400, 'empty', 'The file is empty.');
  // A body cut short on its way in is not the file the person sent.
  if (declared > 0 && bytes.byteLength !== declared)
    return jsonError(400, 'incomplete', 'The upload was cut short. Try again.');
  if (bytes.byteLength > maxBytes) return tooLarge();

  const done = await uploadFile(actorOf(ready), { filename, contentType, bytes });
  // What it is about is written after the answer, from the bytes in hand.
  if (done.ok)
    deferDescribe(ready.session.subject, projectId, after, new Map([[done.fileId, bytes]]));
  return answer(done, (done) => ({ ok: true, fileId: done.fileId, filename: done.filename }), 201);
}
