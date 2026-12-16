/**
 * vendor: the simple endpoints top out early (drive PUT :/content at 4MB,
 * message attachment POST at about 3MB). Past that Graph requires
 * createUploadSession and sequential Content-Range PUTs.
 *
 * example: the two variants a caller supplies the path and body for.
 *   drive item:  POST /drives/{driveId}/items/{parentId}:/{name}:/createUploadSession
 *                { item: { '@microsoft.graph.conflictBehavior': … } }
 *   message att: POST /me/messages/{id}/attachments/createUploadSession
 *                { AttachmentItem: { attachmentType: 'file', name, size } }
 *
 * security: the session's uploadUrl is pre-authorized. Chunks are PUT to it
 * with plain `fetch` and no Authorization header (Graph rejects one on some
 * session hosts), so they bypass the grant's fetcher on purpose.
 *
 * why: chunks must be multiples of 320 KiB except the last. 5 MiB (16 × 320
 * KiB) keeps the request count low without long single PUTs.
 */

import { ok, err } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AuthedFetch } from '@renkei/delegate-client';
import { graphRequest, type GraphRequestOptions } from './client';
import { graphErrorDetail } from './fetch';
import { isRecord } from '@renkei/guards';

/** vendor: 16 × 320KiB, since Graph requires non-final chunks be 320KiB multiples. */
export const UPLOAD_SESSION_CHUNK_BYTES = 16 * 320 * 1024;

/** why: a per-chunk budget of minutes, for a 5MiB chunk on a slow uplink. */
const CHUNK_TIMEOUT_MS = 120_000;

export async function graphUploadViaSession(
  auth: AuthedFetch,
  createSessionPath: string,
  createSessionBody: unknown,
  bytes: Uint8Array,
  options?: GraphRequestOptions & { chunkBytes?: number }
): Promise<Result<Record<string, unknown>, 'GRAPH_API_ERROR'>> {
  const session = await graphRequest(auth, createSessionPath, {
    method: 'POST',
    body: JSON.stringify(createSessionBody),
    lane: options?.lane,
  });
  if (!session.ok) return session;
  const uploadUrl = isRecord(session.val) ? session.val.uploadUrl : undefined;
  if (typeof uploadUrl !== 'string' || !uploadUrl) {
    return err('GRAPH_API_ERROR' as const, {
      message: 'createUploadSession returned no uploadUrl',
    });
  }

  const chunkBytes = options?.chunkBytes ?? UPLOAD_SESSION_CHUNK_BYTES;
  const total = bytes.byteLength;
  for (let start = 0; start < total; start += chunkBytes) {
    const end = Math.min(start + chunkBytes, total);
    // why: copied into a plain-ArrayBuffer view. A subarray of a larger
    // buffer would otherwise upload the whole backing store.
    const chunk = new Uint8Array(end - start);
    chunk.set(bytes.subarray(start, end));

    let response: Response;
    try {
      response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(chunk.byteLength),
          'Content-Range': `bytes ${start}-${end - 1}/${total}`,
        },
        body: chunk,
        signal: AbortSignal.timeout(CHUNK_TIMEOUT_MS),
      });
    } catch (error) {
      // why: a best-effort cancel, so Graph does not hold a dangling session.
      await fetch(uploadUrl, { method: 'DELETE' }).catch(() => undefined);
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return err('GRAPH_API_ERROR' as const, {
        message: timedOut
          ? `upload session chunk timed out after ${CHUNK_TIMEOUT_MS}ms`
          : `upload session unreachable: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (!response.ok) {
      const detail = await graphErrorDetail(response);
      await fetch(uploadUrl, { method: 'DELETE' }).catch(() => undefined);
      return err('GRAPH_API_ERROR' as const, {
        message: `upload session chunk answered ${response.status}${detail ? `: ${detail}` : ''}`,
        cause: response.status,
      });
    }
    if (end === total) {
      // vendor: the final PUT answers 200/201 with the created item (drives)
      // or 201 with the attachment. Some variants answer with an empty body.
      const parsed: unknown = await response.json().catch(() => ({}));
      return ok(isRecord(parsed) ? parsed : {});
    }
    // vendor: non-final chunks answer 202 with nextExpectedRanges.
    // Sequential uploads never need to inspect them.
  }
  return err('GRAPH_API_ERROR' as const, { message: 'upload session sent no bytes' });
}
