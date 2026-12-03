/**
 * A stored file put into a code project's checkout in the background,
 * end to end on the real server (docs/streaming-uploads-design.md,
 * "Transfers"): a file uploaded in parts, a transfer started through the
 * project's route, the worker's handler — in the server's own process
 * here (lib/memory-workers.ts) — opening it from the store and handing
 * it to the (stubbed) sandbox worker in pieces, and the checkout's tree
 * showing it. What only this shows is the whole path: route, queue,
 * handler, key, store and sandbox together.
 *
 * What a press does to a transfer in each state is
 * `lib/transfers/transfers.model.test.ts`'s; how the handler slices,
 * resumes, pauses and fails is
 * `apps/worker/src/handlers/file-transfers.test.ts`'s.
 */

import { randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { createPerson } from './support/person';
import { removeModel } from './support/stub-model';
import { setUpCode, stageCodeProject } from './support/code-host';

const MIB = 1_048_576;

// The stand-in model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

/** A file in the person's library, sent the way every screen sends one. */
async function uploaded(request: APIRequestContext, name: string, content: Buffer) {
  const started = await request.post('/api/uploads', {
    data: { filename: name, contentType: 'text/plain', sizeBytes: content.byteLength, keep: true },
  });
  expect(started.status()).toBe(201);
  const { upload } = await started.json();
  for (let index = 0; index < upload.partCount; index += 1) {
    const part = await request.put(`/api/uploads/${upload.id}/parts/${index}`, {
      data: content.subarray(index * upload.partBytes, (index + 1) * upload.partBytes),
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    expect(part.status()).toBe(200);
  }
  const completed = await request.post(`/api/uploads/${upload.id}/complete`);
  expect(completed.status()).toBe(201);
  const { attachment } = await completed.json();
  return String(attachment.id);
}

test('a stored file is put into a checkout in the background and shows in its tree', async ({
  page,
  request,
  person,
}, testInfo) => {
  test.setTimeout(240_000);
  expect(person.subject).toBeTruthy();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await setUpCode(page, request, tag);
  try {
    const { projectId, chatIds } = await stageCodeProject(page.request, {
      name: `Transfers project (${tag})`,
      repository: 'acme/billing-service',
      branch: 'main',
      chats: [`Transfers chat (${tag})`],
      clone: true,
      llmModelId: modelId,
    });
    const chatId = chatIds[0];
    // Past two of the megabyte chunks a file is sealed in.
    const content = Buffer.from('renkei transfers\n'.repeat(Math.ceil((2.5 * MIB) / 17)));
    const artifactId = await uploaded(page.request, `ledger-${tag}.txt`, content);
    const transfersOf = `/api/code/projects/${projectId}/chats/${chatId}/transfers`;

    // A path that leaves the checkout, and a file that is not theirs to read, start nothing.
    const outside = await page.request.post(transfersOf, {
      data: { artifactId, path: '../ledger.txt' },
    });
    expect(outside.status()).toBe(400);
    const unknown = await page.request.post(transfersOf, {
      data: { artifactId: randomUUID(), path: 'data/ledger.txt' },
    });
    expect(unknown.status()).toBe(404);

    const started = await page.request.post(transfersOf, {
      data: { artifactId, path: `data/ledger-${tag}.txt` },
    });
    expect(started.status()).toBe(202);
    const { transfer } = await started.json();
    expect(transfer).toMatchObject({
      filename: `ledger-${tag}.txt`,
      sizeBytes: content.byteLength,
      destination: `data/ledger-${tag}.txt in Transfers project (${tag})`,
    });

    // The worker moves it; the row says when it is there.
    await expect
      .poll(
        async () =>
          (await (await page.request.get(`/api/transfers/${transfer.id}`)).json()).transfer,
        { timeout: 60_000 }
      )
      .toMatchObject({ status: 'done', offsetBytes: content.byteLength, reason: null });

    // The checkout holds it, whole.
    const tree = await page.request.get(
      `/api/code/projects/${projectId}/chats/${chatId}/tree?path=data`
    );
    expect(tree.status()).toBe(200);
    expect(JSON.stringify(await tree.json())).toContain(`ledger-${tag}.txt`);
    const file = await page.request.get(
      `/api/code/projects/${projectId}/chats/${chatId}/files?path=${encodeURIComponent(`data/ledger-${tag}.txt`)}`
    );
    expect(file.status()).toBe(200);
    expect((await file.json()).sizeBytes).toBe(content.byteLength);

    // It is in the person's list; a finished one takes no more presses.
    const list = await (await page.request.get('/api/transfers')).json();
    expect(list.transfers.map((row: { id: string }) => row.id)).toContain(transfer.id);
    const late = await page.request.post(`/api/transfers/${transfer.id}`, {
      data: { action: 'cancel' },
    });
    expect(late.status()).toBe(409);
    expect((await late.json()).error).toBe('It has already finished.');
    const nonsense = await page.request.post(`/api/transfers/${transfer.id}`, {
      data: { action: 'delete' },
    });
    expect(nonsense.status()).toBe(400);

    // A transfer is its starter's alone: to anyone else it is not there.
    const other = await createPerson(request, { displayName: 'Somebody Else' });
    const elsewhere = await request.get(`/api/transfers/${transfer.id}`, {
      headers: other.headers,
    });
    expect(elsewhere.status()).toBe(404);
    const theirs = await (await request.get('/api/transfers', { headers: other.headers })).json();
    expect(theirs.transfers).toEqual([]);
  } finally {
    await removeModel(page.request, modelId);
  }
});
