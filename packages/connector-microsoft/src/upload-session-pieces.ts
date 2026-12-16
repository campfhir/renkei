/**
 * why: upload-session.ts sends a whole buffer in one go. This is the same
 * session for a file that is never held whole, worked a piece at a time by
 * a caller that may stop between pieces and come back in another process
 * (the transfer worker, apps/worker/src/handlers/file-transfers.ts).
 *
 * security: the uploadUrl is pre-authorized (upload-session.ts's header).
 * Whoever holds it can write the file, so a caller that keeps it between
 * pieces keeps it sealed. Pieces go to it with plain `fetch` and no
 * Authorization header.
 *
 * vendor: every piece but the last must be a multiple of 320 KiB, and
 * Graph takes at most 60 MiB in one PUT. Graph is the truth of how far the
 * file has got: a piece that starts anywhere else is answered 416. A
 * session Graph no longer knows (expired after days idle, or cancelled)
 * answers 404, and the file starts again in a new one.
 */

import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AuthedFetch } from '@renkei/delegate-client';
import { isRecord, isString } from '@renkei/guards';
import { graphRequest, type GraphRequestOptions } from './client';
import { graphErrorDetail } from './fetch';

/** why: 96 × 320 KiB (30 MiB) is a piece Graph takes in one PUT, held in memory once. */
export const UPLOAD_SESSION_PIECE_BYTES = 96 * 320 * 1024;

/** why: sized for a 30 MiB piece on a slow uplink. */
const PIECE_TIMEOUT_MS = 5 * 60_000;
const ASK_TIMEOUT_MS = 30_000;

export type SessionPieceAnswer =
  /** invariant: written; the session now holds `offset` bytes. */
  | { kind: 'taken'; offset: number }
  /** invariant: that was the last piece, and the file is in the drive as `item`. */
  | { kind: 'done'; item: Record<string, unknown> }
  /** invariant: not written; the session holds `offset` bytes, so the next piece starts there. */
  | { kind: 'moved'; offset: number }
  /** invariant: Graph no longer knows the session. */
  | { kind: 'gone' }
  | { kind: 'failed'; status: number; message: string };

export async function graphOpenUploadSession(
  auth: AuthedFetch,
  createSessionPath: string,
  createSessionBody: unknown,
  options?: GraphRequestOptions
): Promise<Result<string, 'GRAPH_API_ERROR'>> {
  const session = await graphRequest(auth, createSessionPath, {
    method: 'POST',
    body: JSON.stringify(createSessionBody),
    lane: options?.lane,
  });
  if (!session.ok) return session;
  const uploadUrl = isRecord(session.val) ? session.val.uploadUrl : undefined;
  if (!isString(uploadUrl) || !uploadUrl) {
    return {
      ok: false,
      err: { type: 'GRAPH_API_ERROR', message: 'createUploadSession returned no uploadUrl' },
    };
  }
  return ok(uploadUrl);
}

/** example: nextExpectedRanges of ["26-"] or ["26-99"] gives 26, the first byte the session has not got. */
function nextExpected(body: unknown): number | null {
  const ranges = isRecord(body) ? body.nextExpectedRanges : null;
  const first: unknown = Array.isArray(ranges) ? ranges[0] : null;
  if (!isString(first)) return null;
  const start = Number.parseInt(first, 10);
  return Number.isSafeInteger(start) && start >= 0 ? start : null;
}

export async function graphSessionOffset(
  uploadUrl: string
): Promise<
  { kind: 'at'; offset: number } | { kind: 'gone' } | { kind: 'failed'; message: string }
> {
  let response: Response;
  try {
    response = await fetch(uploadUrl, { signal: AbortSignal.timeout(ASK_TIMEOUT_MS) });
  } catch (error) {
    return { kind: 'failed', message: `upload session unreachable: ${words(error)}` };
  }
  if (response.status === 404) return { kind: 'gone' };
  if (!response.ok) {
    return { kind: 'failed', message: `upload session answered ${response.status}` };
  }
  const offset = nextExpected(await response.json().catch(() => null));
  return offset === null
    ? { kind: 'failed', message: 'upload session did not say where it is' }
    : { kind: 'at', offset };
}

export async function graphSendSessionPiece(
  uploadUrl: string,
  piece: { offset: number; total: number; bytes: Uint8Array<ArrayBuffer> }
): Promise<SessionPieceAnswer> {
  const end = piece.offset + piece.bytes.byteLength;
  let response: Response;
  try {
    response = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Length': String(piece.bytes.byteLength),
        'Content-Range': `bytes ${piece.offset}-${end - 1}/${piece.total}`,
      },
      body: piece.bytes,
      signal: AbortSignal.timeout(PIECE_TIMEOUT_MS),
    });
  } catch (error) {
    // why: the session is left open, so the piece may be sent again.
    return { kind: 'failed', status: 502, message: `upload session unreachable: ${words(error)}` };
  }
  if (response.status === 404) return { kind: 'gone' };
  if (response.status === 416) {
    // vendor: a 416 means Graph has these bytes already, or wants earlier
    // ones. The session is asked where it is.
    const asked = await graphSessionOffset(uploadUrl);
    if (asked.kind === 'at') return { kind: 'moved', offset: asked.offset };
    if (asked.kind === 'gone') return asked;
    return { kind: 'failed', status: 502, message: asked.message };
  }
  if (!response.ok) {
    const detail = await graphErrorDetail(response);
    return {
      kind: 'failed',
      status: response.status,
      message: `upload session piece answered ${response.status}${detail ? `: ${detail}` : ''}`,
    };
  }
  const body: unknown = await response.json().catch(() => null);
  // vendor: 200/201 carry the created item; 202 says what the session still wants.
  if (response.status !== 202) return { kind: 'done', item: isRecord(body) ? body : {} };
  return { kind: 'taken', offset: nextExpected(body) ?? end };
}

/** why: best-effort, so a failed DELETE is ignored. */
export async function graphCancelUploadSession(uploadUrl: string): Promise<void> {
  await fetch(uploadUrl, { method: 'DELETE', signal: AbortSignal.timeout(ASK_TIMEOUT_MS) }).catch(
    () => undefined
  );
}

function words(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
