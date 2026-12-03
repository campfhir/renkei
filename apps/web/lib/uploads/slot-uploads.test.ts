/**
 * An upload slot's file sent in parts: the bearer claims the slot once
 * and proves each part; a file the slot cannot take this way spends it
 * with why; finishing stores the file and starts its copy to where the
 * slot says, and the slot ends with what happened in words.
 */

const uploads = { startUpload: jest.fn(), storePart: jest.fn(), completeUpload: jest.fn() };
jest.mock('./uploads', () => ({
  startUpload: (...args: unknown[]) => uploads.startUpload(...args),
  storePart: (...args: unknown[]) => uploads.storePart(...args),
  completeUpload: (...args: unknown[]) => uploads.completeUpload(...args),
}));
const transfers = { startShareTransfer: jest.fn(), startDriveTransfer: jest.fn() };
jest.mock('@/lib/transfers/transfers', () => ({
  startShareTransfer: (...args: unknown[]) => transfers.startShareTransfer(...args),
  startDriveTransfer: (...args: unknown[]) => transfers.startDriveTransfer(...args),
}));
jest.mock('@renkei/settings', () => ({
  getOrgSettings: jest.fn(async () => ({ ok: true, val: { maxAttachmentBytes: 100 } })),
}));
jest.mock('@/lib/logger', () => ({
  logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import { createMemoryDataStore, registerDataStore, resetDataStore } from '@renkei/db';
import { hashUploadToken } from '@/lib/mcp-tools/upload-slots';
import { finishSlotUpload, startSlotUpload, storeSlotPart } from './slot-uploads';

const SLOT = '00000000-0000-4000-8000-000000000001';
const UPLOAD = '00000000-0000-4000-8000-000000000002';
const ARTIFACT = '00000000-0000-4000-8000-000000000003';
const TOKEN = 'token-abc';

let store: ReturnType<typeof createMemoryDataStore>;

async function seedSlot(extra: Record<string, unknown> = {}): Promise<void> {
  await store.seed({
    upload_slots: [
      {
        id: SLOT,
        token_hash: hashUploadToken(TOKEN),
        subject: 'ann',
        account_id: 'acct-1',
        kind: 'fileshare-file',
        destination: { shareId: 's1', path: '/in' },
        filename: 'scan.tiff',
        content_type: 'image/tiff',
        max_bytes: '5000000000000',
        expires_at: new Date(Date.now() + 60_000),
        status: 'pending',
        result: null,
        completed_at: null,
        created_at: new Date(),
        ...extra,
      },
    ],
  });
}

const plan = { id: UPLOAD, partBytes: 64, partCount: 4, sizeBytes: 250 };
const stored = { row: { id: ARTIFACT, sizeBytes: 250, ownerSubject: 'ann' } };
const transfer = { id: 't1', destination: '/in/scan.tiff on Scans' };

beforeEach(() => {
  store = createMemoryDataStore();
  registerDataStore(store);
  for (const mock of [...Object.values(uploads), ...Object.values(transfers)]) mock.mockReset();
  uploads.startUpload.mockResolvedValue({ ok: true, val: plan });
  uploads.storePart.mockResolvedValue({ ok: true, val: { index: 1 } });
  uploads.completeUpload.mockResolvedValue({ ok: true, val: stored });
  transfers.startShareTransfer.mockResolvedValue({ ok: true, val: transfer });
  transfers.startDriveTransfer.mockResolvedValue({ ok: true, val: transfer });
});
afterEach(() => resetDataStore());

const slot = () => store.uploadSlots.get(SLOT);

describe('starting', () => {
  it('claims the slot with its bearer and starts an upload for the person it was minted for', async () => {
    await seedSlot();
    const started = await startSlotUpload(SLOT, TOKEN, 250);

    expect(started).toMatchObject({ ok: true, val: plan });
    expect(uploads.startUpload).toHaveBeenCalledWith(
      { subject: 'ann' },
      { filename: 'scan.tiff', contentType: 'image/tiff', sizeBytes: 250, keep: true }
    );
    expect(await slot()).toMatchObject({
      status: 'receiving',
      destination: { shareId: 's1', path: '/in', uploadId: UPLOAD },
    });
  });

  it('is single-use, and a wrong bearer or an expired slot reads as one answer', async () => {
    await seedSlot();
    expect(await startSlotUpload(SLOT, 'wrong', 250)).toMatchObject({
      ok: false,
      refusal: { status: 410 },
    });
    expect((await startSlotUpload(SLOT, TOKEN, 250)).ok).toBe(true);
    expect(await startSlotUpload(SLOT, TOKEN, 250)).toMatchObject({
      ok: false,
      refusal: { status: 410 },
    });
    expect(uploads.startUpload).toHaveBeenCalledTimes(1);
  });

  it('spends the slot with why for a file over what it was minted for', async () => {
    await seedSlot({ max_bytes: '200' });
    expect(await startSlotUpload(SLOT, TOKEN, 250)).toMatchObject({
      ok: false,
      refusal: { status: 413, message: "The file exceeds this upload's 200 B limit." },
    });
    expect(await slot()).toMatchObject({ status: 'failed' });
    expect(uploads.startUpload).not.toHaveBeenCalled();
  });

  it('does not take in parts a file for a form destination, or one small enough for one request', async () => {
    await seedSlot({ kind: 'jira-attachment' });
    expect(await startSlotUpload(SLOT, TOKEN, 250)).toMatchObject({
      ok: false,
      refusal: { status: 413 },
    });
    store = createMemoryDataStore();
    registerDataStore(store);
    await seedSlot();
    expect(await startSlotUpload(SLOT, TOKEN, 100)).toMatchObject({
      ok: false,
      refusal: { status: 400, code: 'one-request' },
    });
    expect(uploads.startUpload).not.toHaveBeenCalled();
  });

  it('spends the slot when the upload cannot start', async () => {
    await seedSlot();
    uploads.startUpload.mockResolvedValue({
      ok: false,
      refusal: { status: 503, code: 'uploads-off', message: 'File storage is not set up.' },
    });
    expect((await startSlotUpload(SLOT, TOKEN, 250)).ok).toBe(false);
    expect(await slot()).toMatchObject({ status: 'failed', result: 'File storage is not set up.' });
  });
});

describe('a part', () => {
  it('goes to the slot’s upload on the bearer, and nowhere without it', async () => {
    await seedSlot();
    await startSlotUpload(SLOT, TOKEN, 250);

    expect(await storeSlotPart(SLOT, 'wrong', 1, 64, null)).toMatchObject({
      ok: false,
      refusal: { status: 410 },
    });
    expect(uploads.storePart).not.toHaveBeenCalled();
    expect((await storeSlotPart(SLOT, TOKEN, 1, 64, null)).ok).toBe(true);
    expect(uploads.storePart).toHaveBeenCalledWith({ subject: 'ann' }, UPLOAD, 1, 64, null);
  });

  it('is refused for a slot that has not been started', async () => {
    await seedSlot();
    expect((await storeSlotPart(SLOT, TOKEN, 0, 64, null)).ok).toBe(false);
  });
});

describe('finishing', () => {
  it('stores the file and starts its copy to the share folder; the slot says so', async () => {
    await seedSlot();
    await startSlotUpload(SLOT, TOKEN, 250);
    const finished = await finishSlotUpload(SLOT, TOKEN);

    expect(finished).toMatchObject({ ok: true, val: { ok: true, transfer } });
    expect(transfers.startShareTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'ann' }),
      { artifactId: ARTIFACT, shareId: 's1', folder: '/in' }
    );
    expect(await slot()).toMatchObject({
      status: 'completed',
      result: expect.stringContaining('being copied to /in/scan.tiff on Scans'),
    });
    // The slot is done: nothing more is taken on its bearer.
    expect((await storeSlotPart(SLOT, TOKEN, 0, 64, null)).ok).toBe(false);
  });

  it('copies to a drive folder with the slot’s Microsoft account', async () => {
    await seedSlot({
      kind: 'sharepoint-document',
      destination: { driveId: 'd1', parentItemId: 'p1', ifNameTaken: 'replace' },
    });
    await startSlotUpload(SLOT, TOKEN, 250);
    await finishSlotUpload(SLOT, TOKEN);
    expect(transfers.startDriveTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'ann' }),
      {
        artifactId: ARTIFACT,
        accountId: 'acct-1',
        driveId: 'd1',
        parentItemId: 'p1',
        ifNameTaken: 'replace',
      }
    );
  });

  it('leaves the slot receiving while parts are missing', async () => {
    await seedSlot();
    await startSlotUpload(SLOT, TOKEN, 250);
    uploads.completeUpload.mockResolvedValue({
      ok: false,
      refusal: { status: 409, code: 'parts', message: 'Parts are missing.' },
    });
    expect((await finishSlotUpload(SLOT, TOKEN)).ok).toBe(false);
    expect((await slot())?.status).toBe('receiving');
    expect(transfers.startShareTransfer).not.toHaveBeenCalled();
  });

  it('keeps the file and fails the slot with why when the copy cannot start', async () => {
    await seedSlot();
    await startSlotUpload(SLOT, TOKEN, 250);
    transfers.startShareTransfer.mockResolvedValue({
      ok: false,
      refusal: {
        status: 409,
        code: 'not-connected',
        message: 'That share is not connected for you.',
      },
    });
    const finished = await finishSlotUpload(SLOT, TOKEN);
    expect(finished).toMatchObject({ ok: true, val: { ok: false, transfer: null } });
    expect(await slot()).toMatchObject({
      status: 'failed',
      result: expect.stringContaining('among your artifacts, but its copy could not be started'),
    });
  });
});
