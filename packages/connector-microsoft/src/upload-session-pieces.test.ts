/**
 * An upload session worked a piece at a time: a piece goes out with its
 * range and no Authorization header, Graph's own count of what it holds
 * is the answer, a piece that starts in the wrong place is told where
 * the session is, and a session Graph forgot says so.
 */

jest.mock('./client', () => ({ graphRequest: jest.fn() }));

import type { AuthedFetch } from '@renkei/delegate-client';
import {
  graphCancelUploadSession,
  graphOpenUploadSession,
  graphSendSessionPiece,
  graphSessionOffset,
  UPLOAD_SESSION_PIECE_BYTES,
} from './upload-session-pieces';

const auth: AuthedFetch = Object.assign(
  async (url: string) => {
    throw new Error(`grant fetcher used for ${url}`);
  },
  { grantKey: 'grant-1' }
);
const { graphRequest } = jest.requireMock<{ graphRequest: jest.Mock }>('./client');

const URL = 'https://up.example/session';

interface Call {
  method: string;
  range: string | null;
  auth: string | null;
}
let calls: Call[] = [];
/** What the session answers, per call in order. */
let answers: Response[] = [];

const json = (status: number, body: unknown): Response =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });

beforeEach(() => {
  calls = [];
  answers = [];
  graphRequest.mockReset();
  jest.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
    const headers = new Headers(init?.headers);
    calls.push({
      method: init?.method ?? 'GET',
      range: headers.get('content-range'),
      auth: headers.get('authorization'),
    });
    const next = answers.shift();
    if (!next) throw new Error('no answer staged');
    return next;
  });
});
afterEach(() => jest.restoreAllMocks());

const piece = (offset: number, length: number, total: number) => ({
  offset,
  total,
  bytes: new Uint8Array(length),
});

it('a piece is a multiple of 320 KiB that Graph takes in one PUT', () => {
  expect(UPLOAD_SESSION_PIECE_BYTES % (320 * 1024)).toBe(0);
  expect(UPLOAD_SESSION_PIECE_BYTES).toBeLessThanOrEqual(60 * 1024 * 1024);
});

it('opens a session and answers its upload URL', async () => {
  graphRequest.mockResolvedValue({ ok: true, val: { uploadUrl: URL } });
  const opened = await graphOpenUploadSession(
    auth,
    '/drives/d/items/p:/a.bin:/createUploadSession',
    {
      item: {},
    }
  );
  expect(opened).toMatchObject({ ok: true, val: URL });
  expect(graphRequest.mock.calls[0]?.[2]).toMatchObject({ method: 'POST' });
});

it('a session that names no upload URL is a failure', async () => {
  graphRequest.mockResolvedValue({ ok: true, val: {} });
  expect((await graphOpenUploadSession(auth, '/p', {})).ok).toBe(false);
});

it('sends a piece with its range and no credential, and says what the session holds', async () => {
  answers = [json(202, { nextExpectedRanges: ['100-'] })];
  expect(await graphSendSessionPiece(URL, piece(0, 100, 250))).toEqual({
    kind: 'taken',
    offset: 100,
  });
  expect(calls).toEqual([{ method: 'PUT', range: 'bytes 0-99/250', auth: null }]);
});

it('the last piece answers the item it made', async () => {
  answers = [json(201, { id: 'item-1', name: 'a.bin' })];
  expect(await graphSendSessionPiece(URL, piece(100, 150, 250))).toEqual({
    kind: 'done',
    item: { id: 'item-1', name: 'a.bin' },
  });
  expect(calls[0]?.range).toBe('bytes 100-249/250');
});

it('a piece that starts in the wrong place is told where the session is', async () => {
  answers = [
    json(416, { error: { code: 'invalidRange' } }),
    json(200, { nextExpectedRanges: ['64-249'] }),
  ];
  expect(await graphSendSessionPiece(URL, piece(0, 100, 250))).toEqual({
    kind: 'moved',
    offset: 64,
  });
  expect(calls.map((call) => call.method)).toEqual(['PUT', 'GET']);
});

it('a session Graph forgot says so, on a piece and on a look', async () => {
  answers = [json(404, {}), json(404, {})];
  expect(await graphSendSessionPiece(URL, piece(0, 10, 10))).toEqual({ kind: 'gone' });
  expect(await graphSessionOffset(URL)).toEqual({ kind: 'gone' });
});

it('a refusal carries Graph’s status and words; an unreachable session reads as 502', async () => {
  answers = [json(507, { error: { code: 'quotaLimitReached', message: 'No room.' } })];
  expect(await graphSendSessionPiece(URL, piece(0, 10, 10))).toMatchObject({
    kind: 'failed',
    status: 507,
    message: expect.stringContaining('quotaLimitReached'),
  });
  expect(await graphSendSessionPiece(URL, piece(0, 10, 10))).toMatchObject({
    kind: 'failed',
    status: 502,
  });
});

it('cancelling deletes the session and never throws', async () => {
  answers = [json(204, null)];
  await graphCancelUploadSession(URL);
  await graphCancelUploadSession(URL);
  expect(calls.map((call) => call.method)).toEqual(['DELETE', 'DELETE']);
});
