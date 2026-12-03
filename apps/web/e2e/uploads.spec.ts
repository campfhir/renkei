/**
 * An upload in parts, end to end on the real server
 * (docs/streaming-uploads-design.md): started, sent a part at a time in
 * any order, resumed from what is in, completed into a file that
 * downloads as the bytes that went up. The parts go through the one
 * route the request proxy does not run on, which is the thing a model
 * test cannot show; how a file is cut into parts is
 * `lib/uploads/plan.test.ts`'s.
 *
 * The suite's server cuts uploads into megabyte parts
 * (`RENKEI_UPLOAD_PART_BYTES`, e2e/server-env.ts).
 */

import { randomBytes } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { createPerson, signIn } from './support/person';
import { hydrated } from './support/settle';

const MIB = 1_048_576;

interface UploadView {
  id: string;
  partBytes: number;
  partCount: number;
  parts: number[];
  status: string;
}

async function start(
  request: APIRequestContext,
  file: { filename: string; contentType: string; sizeBytes: number }
): Promise<UploadView> {
  const started = await request.post('/api/uploads', { data: file });
  expect(started.status()).toBe(201);
  const body: { upload: UploadView } = await started.json();
  return body.upload;
}

const putPart = (request: APIRequestContext, uploadId: string, index: number, bytes: Buffer) =>
  request.put(`/api/uploads/${uploadId}/parts/${index}`, {
    data: bytes,
    headers: { 'Content-Type': 'application/octet-stream' },
  });

test('a file goes up in parts, in any order, and comes down the same @smoke', async ({
  page,
  person,
}) => {
  expect(person.subject).toBeTruthy();
  const content = randomBytes(2 * MIB + 4321);
  const upload = await start(page.request, {
    filename: 'scan.bin',
    contentType: 'application/octet-stream',
    sizeBytes: content.byteLength,
  });
  expect(upload).toMatchObject({ partBytes: MIB, partCount: 3, parts: [], status: 'open' });
  const part = (index: number) => content.subarray(index * MIB, (index + 1) * MIB);

  // The last part first, then the first: parts go in any order.
  expect((await putPart(page.request, upload.id, 2, part(2))).status()).toBe(200);
  expect((await putPart(page.request, upload.id, 0, part(0))).status()).toBe(200);

  // With a part missing nothing completes, and a part of the wrong
  // length is refused and stores nothing.
  const early = await page.request.post(`/api/uploads/${upload.id}/complete`);
  expect(early.status()).toBe(409);
  expect((await early.json()).code).toBe('parts-missing');
  const short = await putPart(page.request, upload.id, 1, part(1).subarray(0, 1000));
  expect(short.status()).toBe(400);
  expect((await short.json()).code).toBe('part-size');
  expect((await page.request.get(`/api/uploads/${upload.id}/parts/7`)).status()).toBe(405);
  expect((await putPart(page.request, upload.id, 7, part(1))).status()).toBe(404);

  // What an uploader resuming after a break asks: which parts are in.
  const resumed = await page.request.get(`/api/uploads/${upload.id}`);
  expect((await resumed.json()).upload.parts).toEqual([0, 2]);

  // The missing part, and one sent again: a retry replaces, it does not add.
  expect((await putPart(page.request, upload.id, 1, part(1))).status()).toBe(200);
  expect((await putPart(page.request, upload.id, 0, part(0))).status()).toBe(200);

  const completed = await page.request.post(`/api/uploads/${upload.id}/complete`);
  expect(completed.status()).toBe(201);
  const { attachment } = await completed.json();
  expect(attachment).toMatchObject({ filename: 'scan.bin', sizeBytes: content.byteLength });

  // It is in the person's library, and downloads as what went up: whole,
  // and by a range that crosses from one part into the next.
  const library = await page.request.get('/api/chat/artifacts');
  expect(JSON.stringify(await library.json())).toContain(attachment.id);
  const whole = await page.request.get(`/api/chat/attachments/${attachment.id}`);
  expect(whole.status()).toBe(200);
  expect((await whole.body()).equals(content)).toBe(true);
  const across = await page.request.get(`/api/chat/attachments/${attachment.id}`, {
    headers: { Range: `bytes=${MIB - 10}-${MIB + 9}` },
  });
  expect(across.status()).toBe(206);
  expect((await across.body()).equals(content.subarray(MIB - 10, MIB + 10))).toBe(true);

  // Completed is completed: no more parts, no second file.
  expect((await putPart(page.request, upload.id, 1, part(1))).status()).toBe(409);
  expect((await page.request.post(`/api/uploads/${upload.id}/complete`)).status()).toBe(409);
});

test('a small file is one part, and its text is read as a one-shot upload reads it', async ({
  page,
  person,
}) => {
  expect(person.subject).toBeTruthy();
  const content = Buffer.from('# Release notes\n\nUploads now go up in parts.\n');
  const upload = await start(page.request, {
    filename: 'release-notes.md',
    contentType: 'text/markdown',
    sizeBytes: content.byteLength,
  });
  expect(upload.partCount).toBe(1);
  expect((await putPart(page.request, upload.id, 0, content)).status()).toBe(200);
  const completed = await page.request.post(`/api/uploads/${upload.id}/complete`);
  expect(completed.status()).toBe(201);
  const { attachment } = await completed.json();
  expect(attachment.extractStatus).toBe('done');
  const served = await page.request.get(`/api/chat/attachments/${attachment.id}`);
  expect(await served.text()).toBe(content.toString());
});

test('an upload is its owner’s alone, and one given up takes no more parts', async ({
  page,
  person,
  request,
  browser,
}) => {
  expect(person.subject).toBeTruthy();
  const content = randomBytes(MIB + 5);
  const upload = await start(page.request, {
    filename: 'mine.bin',
    contentType: 'application/octet-stream',
    sizeBytes: content.byteLength,
  });

  // Somebody else is not told there is one.
  const other = await browser.newContext({ reducedMotion: 'reduce' });
  await signIn(other, await createPerson(request, { displayName: 'Somebody Else' }));
  expect((await other.request.get(`/api/uploads/${upload.id}`)).status()).toBe(404);
  expect((await putPart(other.request, upload.id, 0, content.subarray(0, MIB))).status()).toBe(404);
  await other.close();

  // An empty file, and one over the organization's largest upload, never start.
  const empty = await page.request.post('/api/uploads', {
    data: { filename: 'nothing', sizeBytes: 0 },
  });
  expect((await empty.json()).code).toBe('empty');
  const huge = await page.request.post('/api/uploads', {
    data: { filename: 'everything', sizeBytes: 5 * 1024 ** 4 },
  });
  expect(huge.status()).toBe(413);

  expect((await putPart(page.request, upload.id, 0, content.subarray(0, MIB))).status()).toBe(200);
  expect((await page.request.delete(`/api/uploads/${upload.id}`)).status()).toBe(200);
  const late = await putPart(page.request, upload.id, 1, content.subarray(MIB));
  expect(late.status()).toBe(410);
  expect((await page.request.post(`/api/uploads/${upload.id}/complete`)).status()).toBe(410);
});

test('the Artifacts page sends a file in parts, and sends a part that failed again', async ({
  page,
  person,
}) => {
  expect(person.subject).toBeTruthy();
  const content = randomBytes(2 * MIB + 99);

  // The second part's first try is lost on the way, as a dropped
  // connection loses it; every request is noted as it leaves.
  const sent: string[] = [];
  let dropped = false;
  await page.route('**/api/uploads/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/uploads\/[^/]+/, '');
    sent.push(`${request.method()} ${path}`);
    if (path === '/parts/1' && !dropped) {
      dropped = true;
      await route.fulfill({
        status: 502,
        json: { error: 'The file store did not take the part.' },
      });
      return;
    }
    await route.continue();
  });

  await page.goto('/chat/artifacts');
  await hydrated(page);
  await page.getByRole('main').getByLabel('Upload artifacts').setInputFiles({
    name: 'survey.bin',
    mimeType: 'application/octet-stream',
    buffer: content,
  });
  const list = page.getByRole('region', { name: 'Artifacts' });
  await expect(list.getByText('survey.bin')).toBeVisible();
  // What it took of the room one person has is said beside the count of their files.
  await expect(page.getByRole('main').getByText(/1 of yours · \S+ MB of 100 GB/)).toBeVisible();

  // Three parts, the lost one twice, then the completion: one file.
  expect(dropped).toBe(true);
  expect(sent.filter((line) => line === 'PUT /parts/1')).toHaveLength(2);
  expect(sent.filter((line) => line === 'PUT /parts/0')).toHaveLength(1);
  expect(sent.filter((line) => line === 'PUT /parts/2')).toHaveLength(1);
  expect(sent[sent.length - 1]).toBe('POST /complete');

  await list.getByText('survey.bin').click();
  const details = page.getByRole('complementary', { name: 'Selected artifact' });
  const href = (await details.getByRole('link', { name: 'survey.bin' }).getAttribute('href')) ?? '';
  const served = await page.request.get(href);
  expect((await served.body()).equals(content)).toBe(true);
});
