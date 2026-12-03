/**
 * A Graph upload session worked a piece at a time, by a caller that may
 * stop between pieces and come back in another process (the transfer
 * worker, apps/worker/src/handlers/file-transfers.ts). upload-session.ts
 * sends a whole buffer in one go; this is the same session for a file
 * that is never held whole:
 *
 *   graphOpenUploadSession    createUploadSession → the session's uploadUrl
 *   graphSendSessionPiece     one Content-Range PUT; the session's own
 *                             count of what it holds is the answer
 *   graphSessionOffset        where the session expects the next byte
 *   graphCancelUploadSession  DELETE, so Graph holds no dangling session
 *
 * The uploadUrl is PRE-AUTHORIZED (upload-session.ts's header): whoever
 * holds it can write the file, so a caller that keeps it between pieces
 * keeps it sealed. Pieces go to it with plain `fetch` and no
 * Authorization header. Every piece but the last is a multiple of
 * 320 KiB (UPLOAD_SESSION_PIECE_BYTES is one); Graph takes at most 60 MiB
 * in one PUT.
 *
 * Graph is the truth of how far the file has got: a piece that starts
 * anywhere else is answered 416, and `moved` then says where the session
 * really is. A session Graph no longer knows (expired after days idle,
 * or cancelled) answers 404: `gone`, and the file starts again in a new
 * one.
 */

import { ok } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import type { AuthedFetch } from '@renkei/delegate-client';
import { isRecord, isString } from '@renkei/guards';
import { graphRequest, type GraphRequestOptions } from './client';
import { graphErrorDetail } from './fetch';

/** 96 × 320 KiB (30 MiB): a piece Graph takes in one PUT, held in memory once. */
export const UPLOAD_SESSION_PIECE_BYTES = 96 * 320 * 1024;

/** A 30 MiB piece on a slow uplink. */
const PIECE_TIMEOUT_MS = 5 * 60_000;
const ASK_TIMEOUT_MS = 30_000;

export type SessionPieceAnswer =
  /** Written; the session now holds `offset` bytes. */
  | { kind: 'taken'; offset: number }
  /** That was the last piece: the file is in the drive as `item`. */
  | { kind: 'done'; item: Record<string, unknown> }
  /** Not written: the session holds `offset` bytes, so the next piece starts there. */
  | { kind: 'moved'; offset: number }
  /** Graph no longer knows the session. */
  | { kind: 'gone' }
  | { kind: 'failed'; status: number; message: string };

/** Opens a session and answers its uploadUrl. */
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

/** The first byte the session has not got, from a body's nextExpectedRanges (["26-"], ["26-99"]). */
function nextExpected(body: unknown): number | null {
  const ranges = isRecord(body) ? body.nextExpectedRanges : null;
  const first: unknown = Array.isArray(ranges) ? ranges[0] : null;
  if (!isString(first)) return null;
  const start = Number.parseInt(first, 10);
  return Number.isSafeInteger(start) && start >= 0 ? start : null;
}

/** Where the session expects the next byte; `gone` when Graph no longer knows it. */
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

/** Sends the bytes that start at `offset` of a file `total` long. */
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
    // The session is left open: the piece may be sent again.
    return { kind: 'failed', status: 502, message: `upload session unreachable: ${words(error)}` };
  }
  if (response.status === 404) return { kind: 'gone' };
  if (response.status === 416) {
    // Graph has these bytes already, or wants earlier ones: ask where it is.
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
  // 200/201 carry the created item; 202 says what the session still wants.
  if (response.status !== 202) return { kind: 'done', item: isRecord(body) ? body : {} };
  return { kind: 'taken', offset: nextExpected(body) ?? end };
}

/** Best-effort: Graph drops the session and what it held. */
export async function graphCancelUploadSession(uploadUrl: string): Promise<void> {
  await fetch(uploadUrl, { method: 'DELETE', signal: AbortSignal.timeout(ASK_TIMEOUT_MS) }).catch(
    () => undefined
  );
}

function words(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
