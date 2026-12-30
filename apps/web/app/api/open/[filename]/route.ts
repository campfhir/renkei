/**
 * The address a desktop app fetches a file from (lib/chat/open-link.ts).
 * Word, Excel and PowerPoint come without the browser's sign-in, so the
 * `token` in the address is the proof: signed by this deployment, for one
 * person and one file, good for a few minutes. Whether that person may
 * still read the file is asked again here, and the file is opened under
 * the key their access resolves, as a download is. Reading only: the app
 * is told nothing can be saved back, and what it saves it saves elsewhere.
 */

import type { NextRequest } from 'next/server';
import { loadKeyring } from '@renkei/crypto';
import { actorAttrs } from '@renkei/db';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/uuid';
import { jsonError, readBytesError } from '@/lib/chat/route-support';
import { openAttachmentStream } from '@/lib/chat/attachments';
import { resolveArtifactAccess } from '@/lib/chat/artifact-access';
import { fetchCopyAgain } from '@/lib/chat/artifact-save-back';
import { officeContentType } from '@/lib/chat/office-app';
import { openLinkKey, openOpenLink } from '@/lib/chat/open-link';

export const runtime = 'nodejs';

const ALLOWED = 'GET, HEAD, OPTIONS';

async function answer(request: NextRequest, withBody: boolean): Promise<Response> {
  const keyring = loadKeyring('TOKEN_ENCRYPTION_KEY');
  const token = request.nextUrl.searchParams.get('token') ?? '';
  const claim = keyring.ok ? openOpenLink(openLinkKey(keyring.val), token, Date.now()) : null;
  if (!claim || !isUuid(claim.artifactId)) return jsonError(404, 'not-found', 'No such file');
  const access = await resolveArtifactAccess(claim.subject, claim.artifactId);
  if (!access) return jsonError(404, 'not-found', 'No such file');
  // The copy of a SharePoint or OneDrive file in an archived chat is gone: it is fetched again.
  let opened = access;
  let file = withBody ? await openAttachmentStream(access.row, access.cipher) : null;
  if (file && !file.ok && file.err.type === 'NOT_FOUND') {
    opened = (await fetchCopyAgain(claim.subject, claim.artifactId)) ?? access;
    if (opened !== access) file = await openAttachmentStream(opened.row, opened.cipher);
  }
  const { row } = opened;
  const encodedName = encodeURIComponent(row.filename).replace(/'/g, '%27');
  const headers = {
    'Content-Type': officeContentType(row.filename) ?? 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
    'Content-Length': String(row.sizeBytes),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    Allow: ALLOWED,
  };
  if (!file) return new Response(null, { status: 200, headers });
  if (!file.ok) return readBytesError(file.err.type);
  logger.info('{actor} opened "{filename}" in a desktop app', {
    component: 'web/open-link',
    ...(await actorAttrs(claim.subject)),
    filename: row.filename,
    artifactId: row.id,
  });
  const chunks = file.val.body[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) return controller.close();
      controller.enqueue(next.value);
    },
    async cancel() {
      await chunks.return?.();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { ...headers, 'Content-Length': String(file.val.length) },
  });
}

export const GET = (request: NextRequest): Promise<Response> => answer(request, true);
export const HEAD = (request: NextRequest): Promise<Response> => answer(request, false);

/** What the app asks first: what may be done here. Reading, and nothing else. */
export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: { Allow: ALLOWED } });
}
