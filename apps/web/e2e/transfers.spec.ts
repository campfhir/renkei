/**
 * A stored file put into a code project's checkout in the background,
 * end to end on the real server (docs/streaming-uploads-design.md,
 * "Transfers"): a file uploaded in parts, a transfer started through the
 * project's route, the worker's handler — in the server's own process
 * here (lib/embedded-workers.ts) — opening it from the store and handing
 * it to the (stubbed) sandbox worker in pieces, and the checkout's tree
 * showing it. What only this shows is the whole path: route, queue,
 * handler, key, store and sandbox together — and then the list on the
 * Artifacts page, where one press each of Pause, Resume and Cancel
 * reaches the server and is drawn, at a desk's width and a phone's.
 *
 * What a press does to a transfer in each state is
 * `lib/transfers/transfers.model.test.ts`'s; how the handler slices,
 * resumes, pauses and fails is
 * `apps/worker/src/handlers/file-transfers.test.ts`'s.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { createPerson } from './support/person';
import { removeModel } from './support/stub-model';
import { setUpCode, stageCodeProject } from './support/code-host';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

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
    const mine = await (await page.request.get('/api/transfers')).json();
    expect(mine.transfers.map((row: { id: string }) => row.id)).toContain(transfer.id);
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

    // ── The list on the Artifacts page: the finished one, and one that
    //    cannot land (the stub's worker is "restarting" for this path),
    //    paused, resumed and cancelled by its buttons ──
    const stuck = await page.request.post(transfersOf, {
      data: { artifactId, path: `worker-away/ledger-${tag}.txt` },
    });
    expect(stuck.status()).toBe(202);
    const stuckId = String((await stuck.json()).transfer.id);
    const statusOf = async () =>
      (await (await page.request.get(`/api/transfers/${stuckId}`)).json()).transfer.status;

    await page.goto('/chat/artifacts');
    await hydrated(page);
    const list = page.getByRole('main').getByRole('region', { name: 'Transfers' });
    const done = list.getByRole('listitem').filter({ hasText: `data/ledger-${tag}.txt` });
    await expect(done.getByText('Done', { exact: true })).toBeVisible();
    await expect(done.getByRole('button')).toHaveCount(0);

    const row = list.getByRole('listitem').filter({ hasText: `worker-away/ledger-${tag}.txt` });
    await row.getByRole('button', { name: /^Pause/ }).click();
    await expect(row.getByText('Paused', { exact: true })).toBeVisible();
    expect(await statusOf()).toBe('paused');

    await row.getByRole('button', { name: /^Resume/ }).click();
    await expect(row.getByRole('button', { name: /^Pause/ })).toBeVisible();
    expect(['queued', 'running']).toContain(await statusOf());

    await row.getByRole('button', { name: /^Cancel/ }).click();
    await expect(row.getByText('Cancelled', { exact: true })).toBeVisible();
    await expect(row.getByRole('button')).toHaveCount(0);
    expect(await statusOf()).toBe('cancelled');

    // A phone's width: the list still fits the page.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row.getByText('Cancelled', { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    await reviewShot(page, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        'transfers-phone.png'
      ),
    });

    // ── The project's own transfers sit above its file tree, in the chat ──
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const inPane = page.getByRole('main').getByRole('region', { name: 'Transfers' });
    await expect(
      inPane.getByRole('listitem').filter({ hasText: `data/ledger-${tag}.txt` })
    ).toContainText('Done');
    await expect(
      inPane.getByRole('listitem').filter({ hasText: `worker-away/ledger-${tag}.txt` })
    ).toContainText('Cancelled');
    const scoped = await (
      await page.request.get(`/api/transfers?projectId=${randomUUID()}`)
    ).json();
    expect(scoped.transfers).toEqual([]);
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('a large file someone shared is copied in the background into a file of one’s own', async ({
  page,
  request,
  person,
}, testInfo) => {
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  // The largest upload is the organization's: raised past the direct
  // limit and left there, written the same by whoever runs this.
  const raised = await page.request.put('/api/admin/org-settings', {
    data: { maxUploadBytes: 64 * MIB },
  });
  expect(raised.ok(), await raised.text()).toBe(true);

  // A file a megabyte over what is copied while a person waits.
  const content = Buffer.alloc(21 * MIB, `renkei copy ${tag}\n`);
  const owner = await createPerson(request, { displayName: 'Olive Owner' });
  const started = await request.post('/api/uploads', {
    headers: owner.headers,
    data: {
      filename: `survey-${tag}.bin`,
      contentType: 'application/octet-stream',
      sizeBytes: content.byteLength,
      keep: true,
    },
  });
  expect(started.status(), await started.text()).toBe(201);
  const { upload } = await started.json();
  for (let index = 0; index < upload.partCount; index += 1) {
    const part = await request.put(`/api/uploads/${upload.id}/parts/${index}`, {
      data: content.subarray(index * upload.partBytes, (index + 1) * upload.partBytes),
      headers: { ...owner.headers, 'Content-Type': 'application/octet-stream' },
    });
    expect(part.status()).toBe(200);
  }
  const completed = await request.post(`/api/uploads/${upload.id}/complete`, {
    headers: owner.headers,
  });
  expect(completed.status()).toBe(201);
  const sourceId = String((await completed.json()).attachment.id);
  const shared = await request.post(`/api/chat/artifacts/${sourceId}/grants`, {
    headers: owner.headers,
    data: { granteeSubject: person.subject, role: 'viewer', expiresAt: null },
  });
  expect(shared.ok(), await shared.text()).toBe(true);

  // The owner has it already; the person it is shared with gets a transfer, not a wait.
  const own = await request.post(`/api/chat/artifacts/${sourceId}/copy`, {
    headers: owner.headers,
    data: {},
  });
  expect(own.status()).toBe(400);
  const copy = await page.request.post(`/api/chat/artifacts/${sourceId}/copy`, {
    data: { filename: `mine-${tag}.bin` },
  });
  expect(copy.status(), await copy.text()).toBe(202);
  const { transfer } = await copy.json();
  expect(transfer).toMatchObject({
    filename: `survey-${tag}.bin`,
    sizeBytes: content.byteLength,
    destination: `your artifacts as mine-${tag}.bin`,
  });
  await expect
    .poll(
      async () => (await (await page.request.get(`/api/transfers/${transfer.id}`)).json()).transfer,
      { timeout: 120_000 }
    )
    .toMatchObject({ status: 'done', offsetBytes: content.byteLength, reason: null });

  // The copy is theirs, under its new name, and reads back as the bytes that went up.
  await page.goto(`/chat/artifacts?q=${encodeURIComponent(`mine-${tag}`)}`);
  await hydrated(page);
  const row = page
    .getByRole('main')
    .getByRole('region', { name: 'Artifacts' })
    .getByText(`mine-${tag}.bin`);
  await expect(row).toBeVisible();
  const library = await (
    await page.request.get(`/api/chat/artifacts?q=${encodeURIComponent(`mine-${tag}`)}`)
  ).json();
  const mine = library.artifacts.find(
    (item: { filename: string }) => item.filename === `mine-${tag}.bin`
  );
  expect(mine).toMatchObject({ sizeBytes: content.byteLength });
  const served = await page.request.get(`/api/chat/attachments/${mine.id}`);
  expect(served.status()).toBe(200);
  expect((await served.body()).equals(content)).toBe(true);
  // It is its owner's whatever becomes of the original.
  expect(mine.id).not.toBe(sourceId);
});
