/**
 * why: the rules are in model tests beside the components
 * (app/(app)/chat/_components/): artifacts-index.model.test.ts,
 * artifact-dialogs.model.test.ts, artifact-bulk-dialogs.model.test.ts,
 * artifacts-card.model.test.ts, artifact-ocr-panel.model.test.ts,
 * share-modal.model.test.ts and composer.model.test.ts. What the server
 * answers is tested on Postgres (lib/chat/artifact-library-query.test.ts,
 * app/api/chat/artifacts/[artifactId]/impact/route.test.ts). This spec is
 * for what only a browser shows (docs/artifacts-design.md).
 *
 * invariant: digests come from the org's default model: the stand-in, put
 * on the roster as the default and left there, with the summary switch on.
 * A staged file's own text scripts the digest it gets ([[stub-script]],
 * e2e/llm-stub.mjs). OCR is the sandbox stub's Mistral route, configured
 * through the admin connector route and left on.
 */

import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { LLM_STUB_PICTURE } from './constants';
import { createPerson, type Person } from './support/person';
import { scripted, stubScript, toolStep } from './support/stub-model';
import { createChat, send } from './support/chat';
import { digestsReady, upload } from './support/digests';
import { reviewShot } from './support/screens';

// why: staging turns on org-wide switches (summaries, OCR, the default model).
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');

const BLOBS =
  (process.env.BLOB_STORE_PROVIDER ?? 'local') === 'local'
    ? (process.env.BLOB_STORE_LOCAL_DIR ?? path.join(RESULTS, 'blobs'))
    : null;
const SEALED_MAGIC = Buffer.from('renc3b\0', 'latin1');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
/** why: a first visit compiles the page on the dev server; a real upload extracts text. */
const COLD = { timeout: 30_000 };

const digest = (summary: string, keywords: string[]) =>
  stubScript([
    { oneShot: true, tools: [{ name: 'artifact_digest', input: { summary, keywords } }] },
  ]);

const GUIDE_TEXT =
  '# Postgres schema guide\n\nMonetary columns are numeric(12,4). Round half to even at the boundary, never in storage.\n\n' +
  digest('A Postgres schema guide: how monetary columns are typed and where rounding happens.', [
    'postgres',
    'schema',
    'monetary columns',
    'rounding',
    'numeric',
  ]);
const REPORT_TEXT = '# Rounding analysis\n\nThree call sites round per line; one rounds once.\n';
const MANUAL_TEXT =
  'Vendor SDK manual. Retries are exponential with jitter.\n\n' +
  digest('The vendor SDK manual: retries are exponential with jitter.', [
    'vendor sdk',
    'retries',
    'jitter',
  ]);
const CSV_TEXT = 'id,amount\n1,10.00\n';

interface Staged {
  modelId: string;
  spaceId: string;
  spaceName: string;
  chatId: string;
  plainChatId: string;
  csvId: string;
  guideId: string;
  reportId: string;
  manualId: string;
  friend: Person;
  friendEmail: string;
  /** invariant: indexed by n (1–30), and filled only when asked for; older than the rest. */
  backlog: string[];
}

async function stage(
  page: Page,
  request: APIRequestContext,
  person: Person,
  testInfo: TestInfo,
  options: { backlog?: boolean } = {}
): Promise<Staged> {
  const modelId = await digestsReady(request);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const backlog: string[] = [];
  if (options.backlog) {
    // why: oldest first, so backlog-01 is the newest of them.
    for (let n = 30; n >= 1; n -= 1) {
      const name = `backlog-${String(n).padStart(2, '0')}.txt`;
      backlog[n] = await upload(page.request, { name, type: 'text/plain', body: 'backlog note' });
    }
  }
  const spaceName = `Billing API (${tag})`;
  const space = await page.request.post('/api/spaces', {
    data: { name: spaceName, description: 'Invoices and refunds.' },
  });
  expect(space.status(), await space.text()).toBe(201);
  const { spaceId } = await space.json();

  const guideId = await upload(page.request, {
    name: 'schema-guide.md',
    type: 'text/markdown',
    body: GUIDE_TEXT,
  });
  const attached = await page.request.post(`/api/spaces/${spaceId}/artifacts`, {
    data: { artifactId: guideId, mode: 'on_demand' },
  });
  expect(attached.ok(), await attached.text()).toBe(true);

  const chatId = await createChat(page.request, {
    llmModelId: modelId,
    spaceId,
    title: 'Fix invoice rounding',
  });
  const wrote = await send(
    page.request,
    chatId,
    scripted('Write up the rounding analysis.', [
      toolStep('chat_write_file', { filename: 'rounding-analysis.md', content: REPORT_TEXT }),
      { text: 'Written.' },
    ]),
    modelId,
    { allow: true }
  );
  const reportId = wrote.chat.artifacts.find(
    (file) => file.filename === 'rounding-analysis.md'
  )?.id;
  if (!reportId) throw new Error(`no report in ${JSON.stringify(wrote.chat.artifacts)}`);

  const plainChatId = await createChat(page.request, {
    llmModelId: modelId,
    title: 'Reconcile March invoices',
  });
  const csvId = await upload(
    page.request,
    { name: 'march-invoices.csv', type: 'text/csv', body: CSV_TEXT },
    { chatId: plainChatId }
  );

  const friendEmail = `priya-${tag}@example.test`;
  const friend = await createPerson(request, { displayName: 'Priya Friend', email: friendEmail });
  const manualId = await upload(
    request,
    { name: 'vendor-sdk-manual.txt', type: 'text/plain', body: MANUAL_TEXT },
    {},
    friend.headers
  );
  const shared = await request.post(`/api/chat/artifacts/${manualId}/grants`, {
    headers: friend.headers,
    data: { granteeSubject: person.subject, role: 'viewer', expiresAt: null },
  });
  expect(shared.ok(), await shared.text()).toBe(true);
  // why: the digests the staged files script land after their uploads answer.
  await expect
    .poll(async () => {
      const library = await (await page.request.get('/api/chat/artifacts?all=1')).json();
      const items: { id: string; digestStatus: string }[] = library.artifacts;
      return [guideId, manualId].every((id) =>
        items.some((item) => item.id === id && item.digestStatus === 'done')
      );
    }, COLD)
    .toBe(true);
  return {
    modelId,
    spaceId,
    spaceName,
    chatId,
    plainChatId,
    csvId,
    guideId,
    reportId,
    manualId,
    friend,
    friendEmail,
    backlog,
  };
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

async function digestStatusOf(
  page: Page,
  filename: string
): Promise<{ id: string; status: string } | null> {
  const library = await (await page.request.get('/api/chat/artifacts?all=1')).json();
  const items: { id: string; filename: string; digestStatus: string }[] = library.artifacts;
  const item = items.find((entry) => entry.filename === filename);
  return item ? { id: item.id, status: item.digestStatus } : null;
}

/** invariant: a stored blob's key ends in its artifact's id. */
async function storedBytes(artifactId: string): Promise<Buffer> {
  if (!BLOBS) throw new Error('no local blob store to read');
  const files = await readdir(BLOBS, { recursive: true });
  const found = files.find((file) => file.endsWith(artifactId));
  if (!found) throw new Error(`no blob for ${artifactId} under ${BLOBS}`);
  return readFile(path.join(BLOBS, found));
}

test('the library: the real page lists what each person holds, and a file opens to its details', async ({
  page,
  request,
  person,
}, testInfo) => {
  const f = await stage(page, request, person, testInfo);

  await page.goto('/chat/artifacts');
  await expect(page.getByRole('heading', { name: 'Artifacts' })).toBeVisible();
  const list = page.getByRole('region', { name: 'Artifacts' });

  await expect(list.getByText(/generated in “Fix invoice rounding”/)).toBeVisible();
  await expect(list.getByText(/shared by Priya Friend/)).toBeVisible();
  await expect(list.getByText(/uploaded in “Reconcile March invoices”/)).toBeVisible();
  await shot(page, testInfo, 'artifacts-01-library');

  await list.getByRole('button', { name: /schema-guide\.md/ }).click();
  const details = page.getByRole('complementary', { name: 'Selected artifact' });
  await expect(details.getByRole('link', { name: f.spaceName })).toBeVisible();

  const about = details.getByRole('region', { name: 'About this file' });
  await expect(about.getByText(/A Postgres schema guide/)).toBeVisible();
  await expect(about.getByRole('list', { name: 'Keywords' })).toBeVisible();
  await shot(page, testInfo, 'artifacts-02-details');
});

test('the library: the list scrolls in its own box, the filters and the pager staying put, and ticks carry across pages', async ({
  page,
  request,
  person,
}, testInfo) => {
  test.slow();
  const staged = await stage(page, request, person, testInfo, { backlog: true });
  // why: short enough that a page of rows is taller than the box it scrolls in.
  await page.setViewportSize({ width: 1280, height: 640 });

  await page.goto('/chat/artifacts');
  const list = page.getByRole('region', { name: 'Artifacts' });
  const pager = list.getByRole('navigation', { name: 'Pages' });
  await expect(pager.getByText('1–25 of 34')).toBeVisible();

  const rows = list.getByRole('list');
  const box = await rows.evaluate((element) => ({
    scrolls: element.scrollHeight > element.clientHeight,
    overflow: getComputedStyle(element).overflowY,
  }));
  expect(box.scrolls).toBe(true);
  expect(box.overflow).toBe('auto');
  await expect(pager).toBeInViewport();
  await expect(page.getByRole('group', { name: 'Show' })).toBeInViewport();
  const pageScroll = await page.evaluate(
    () => document.documentElement.scrollHeight - document.documentElement.clientHeight
  );
  expect(pageScroll).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'artifacts-17-paged');

  await list.getByRole('button', { name: 'Select', exact: true }).click();
  const bar = list.getByRole('toolbar', { name: 'Selected artifacts' });
  const pageBox = bar.getByRole('checkbox', { name: 'Select all on this page' });
  await expect(pageBox).toBeInViewport();
  await list.getByLabel('Select backlog-01.txt').check();
  await expect(bar.getByText('1 selected', { exact: true })).toBeVisible();
  await pager.getByRole('button', { name: 'Next page' }).click();
  await expect(pager.getByText('26–34 of 34')).toBeVisible();
  await expect(bar.getByText('1 selected · 0 on this page')).toBeVisible();
  await list.getByLabel('Select backlog-30.txt').check();
  await expect(bar.getByText('2 selected · 1 on this page')).toBeVisible();
  await shot(page, testInfo, 'artifacts-18-picked-across-pages');

  await bar.getByRole('button', { name: 'Delete…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete 2 files?' });
  await dialog.getByRole('button', { name: 'Delete 2' }).click();
  await expect(dialog).toBeHidden();
  await expect(pager.getByText('26–32 of 32')).toBeVisible();
  await expect(bar.getByText('Tap files to select')).toBeVisible();
  await expect(list.getByLabel('Select backlog-30.txt')).toHaveCount(0);

  // why: the delete above ran as a job on the server and left nothing on
  // screen. One that fails stays, naming the file, until it is closed, so a
  // failure is asked for through the toolbar's own route, for a file already
  // gone.
  const again = await page.request.post('/api/chat/artifacts/bulk', {
    data: { action: 'delete', artifactIds: [staged.backlog[30]] },
  });
  expect(again.status(), await again.text()).toBe(202);
  await page.reload();
  const failed = page
    .getByRole('list', { name: 'Bulk jobs' })
    .getByRole('alert')
    .filter({ hasText: '1 of 1 file could not be deleted' });
  await expect(failed).toBeVisible();
  await expect(failed.getByText('A file: No such file')).toBeVisible();
  await shot(page, testInfo, 'artifacts-19-bulk-job-failed');
  await failed.getByRole('button', { name: 'Dismiss' }).click();
  await expect(failed).toBeHidden();
});

test('the library: a real upload lands, reads back, is sealed at rest, and gets its digest', async ({
  page,
  request,
  person,
}, testInfo) => {
  await stage(page, request, person, testInfo);

  await page.goto('/chat/artifacts');
  await page
    .getByRole('main')
    .getByLabel('Upload artifacts')
    .setInputFiles({
      name: 'api-style-guide.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# API style guide\n\nMoney fields are snake_case and numeric.\n'),
    });
  const list = page.getByRole('region', { name: 'Artifacts' });
  await expect(list.getByText('api-style-guide.md')).toBeVisible();

  await expect(page).toHaveURL(/\/chat\/artifacts(\?.*)?$/);
  await list.getByText('api-style-guide.md').click();
  const details = page.getByRole('complementary', { name: 'Selected artifact' });
  await expect(details.getByText('Ready to read')).toBeVisible();
  const href =
    (await details.getByRole('link', { name: 'api-style-guide.md' }).getAttribute('href')) ?? '';
  expect(href).toMatch(/\/api\/chat\/attachments\//);
  const served = await page.request.get(href);
  expect(served.ok()).toBe(true);
  expect(await served.text()).toContain('Money fields are snake_case');

  expect(served.headers()['accept-ranges']).toBe('bytes');
  const etag = served.headers().etag;
  const part = await page.request.get(href, {
    headers: { Range: 'bytes=2-16', 'If-Range': etag },
  });
  expect(part.status()).toBe(206);
  expect(part.headers()['content-range']).toBe('bytes 2-16/60');
  expect(await part.text()).toBe('API style guide');
  const past = await page.request.get(href, { headers: { Range: 'bytes=60-' } });
  expect(past.status()).toBe(416);
  expect(past.headers()['content-range']).toBe('bytes */60');

  await expect
    .poll(async () => (await digestStatusOf(page, 'api-style-guide.md'))?.status, COLD)
    .toBe('done');
  const uploaded = await digestStatusOf(page, 'api-style-guide.md');
  if (BLOBS && uploaded) {
    // security: at rest the store holds the file sealed under the artifact's
    // key: the envelope's magic in front, none of the text anywhere in it.
    const atRest = await storedBytes(uploaded.id);
    expect(atRest.subarray(0, SEALED_MAGIC.byteLength).equals(SEALED_MAGIC)).toBe(true);
    expect(atRest.includes(Buffer.from('snake_case'))).toBe(false);
  }
  await page.goto(`/chat/artifacts?artifact=${uploaded?.id ?? ''}`);
  const about = details.getByRole('region', { name: 'About this file' });
  await expect(about.getByText('Stub summary: # API style guide')).toBeVisible();
  await expect(
    about.getByRole('list', { name: 'Keywords' }).getByRole('button', { name: 'money' })
  ).toBeVisible();

  await details.getByRole('button', { name: 'Rename' }).hover();
  await shot(page, testInfo, 'artifacts-10-hover-details');
});

test('a space page: the Artifacts card, and attaching from the library', async ({
  page,
  request,
  person,
}, testInfo) => {
  const f = await stage(page, request, person, testInfo);

  await page.goto(`/spaces/${f.spaceId}?tab=knowledge`);
  const card = page.getByRole('region', { name: 'Artifacts' });
  await expect(card.getByText('schema-guide.md')).toBeVisible();
  await expect(card.getByText('1 attached')).toBeVisible();
  await shot(page, testInfo, 'artifacts-05-space-card');

  // todo: the library picker's rules (attach-artifacts-modal.tsx) have not
  // moved into a model yet.
  await card.getByRole('button', { name: 'Attach from library…' }).click();
  const picker = page.getByRole('dialog');
  await picker.getByRole('button', { name: 'Generated in chats' }).click();
  await picker.getByLabel('Attach rounding-analysis.md').check();
  await picker.getByRole('button', { name: /^Attach 1$/ }).click();
  await expect(card.getByText('rounding-analysis.md')).toBeVisible();
  await expect(card.getByText('2 attached')).toBeVisible();
  await expect(card.getByText(/generated in/)).toBeVisible();
});

test('phone: the library and the space card fit the viewport', async ({
  page,
  request,
  person,
}, testInfo) => {
  const f = await stage(page, request, person, testInfo);
  await page.setViewportSize(MOBILE_VIEWPORT);

  await page.goto('/chat/artifacts');
  const list = page.getByRole('region', { name: 'Artifacts' });
  await expect(list.getByText('schema-guide.md')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Artifacts' })).toBeVisible();
  await shot(page, testInfo, 'artifacts-07-phone-library');

  await list.getByRole('button', { name: /schema-guide\.md/ }).click();
  const details = page.getByRole('complementary', { name: 'Selected artifact' });
  await expect(details).toBeVisible();
  await expect(page.getByRole('heading', { name: 'schema-guide.md' })).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Close details' })).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'artifacts-19-phone-details');
  await page.getByRole('button', { name: 'Back to artifacts' }).click();
  await expect(list.getByText('schema-guide.md')).toBeVisible();
  await expect(details).toHaveCount(0);
  await list.getByRole('button', { name: /schema-guide\.md/ }).click();
  await expect(details).toBeVisible();

  await details.getByRole('button', { name: 'Share…' }).click();
  await expect(page.getByRole('dialog').getByText(/Sharing lets a person use it/)).toBeVisible();
  await shot(page, testInfo, 'artifacts-12-phone-share');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await details.getByRole('button', { name: 'Delete' }).click();
  await expect(
    page.getByRole('dialog').getByText('Deleting removes the file for everyone')
  ).toBeVisible();
  await shot(page, testInfo, 'artifacts-13-phone-delete');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await page.goto(`/spaces/${f.spaceId}?tab=knowledge`);
  const card = page.getByRole('region', { name: 'Artifacts' });
  await expect(card.getByText('schema-guide.md')).toBeVisible();
  await expect(card.getByRole('radio', { name: 'On demand' })).toBeVisible();
  await shot(page, testInfo, 'artifacts-08-phone-space');
  await card.getByRole('button', { name: 'Attach from library…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Generated in chats' }).click();
  await expect(page.getByRole('dialog').getByText('rounding-analysis.md')).toBeVisible();
  await shot(page, testInfo, 'artifacts-14-phone-picker');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await page.goto(`/chat/${f.chatId}`);
  await expect(
    page.getByRole('textbox', { name: 'Message' }).filter({ visible: true })
  ).toBeVisible();
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });

  const kept = page.waitForRequest(
    (sent) => sent.method() === 'POST' && new URL(sent.url()).pathname === '/api/uploads'
  );
  const transfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File(['# Retries\n\nExponential, with jitter.'], 'retry-policy.md', {
        type: 'text/markdown',
      })
    );
    return transfer;
  });
  await page
    .getByRole('textbox', { name: 'Message' })
    .filter({ visible: true })
    .dispatchEvent('drop', { dataTransfer: transfer });
  const chooser = page
    .getByRole('group', { name: 'Where should the files go?' })
    .filter({ visible: true });
  await expect(chooser).toBeVisible();
  await shot(page, testInfo, 'artifacts-15-phone-chooser');
  await chooser.getByRole('button', { name: 'Add' }).click();
  expect((await kept).postDataJSON()).toMatchObject({
    filename: 'retry-policy.md',
    keep: true,
    spaceId: f.spaceId,
  });
  await expect(page.getByRole('link', { name: 'retry-policy.md' })).toBeVisible();
  await page.getByRole('button', { name: 'Files, prompts and voice' }).click();
  await expect(
    page.getByRole('menuitemcheckbox', { name: 'Keep uploads in artifacts' })
  ).toBeChecked();
  const row = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(row).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'artifacts-16-phone-remembered');
});

/** why: the scan's text says SLOW, so the stub holds the read for a few seconds. */
async function uploadScan(page: Page, name: string): Promise<void> {
  await page
    .getByRole('main')
    .getByLabel('Upload artifacts')
    .setInputFiles({
      name,
      mimeType: 'image/png',
      buffer: Buffer.from(`SLOW ${name} invoice\n`),
    });
  await expect(page.getByRole('region', { name: 'Artifacts' }).getByText(name)).toBeVisible();
}

test('the library: OCR is asked for on a scan, its progress shows while it runs, and its text and summary land', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.slow();
  await digestsReady(request);

  await page.goto('/chat/artifacts');
  const list = page.getByRole('region', { name: 'Artifacts' });
  const details = page.getByRole('complementary', { name: 'Selected artifact' });

  await uploadScan(page, 'scan-d.png');
  await list.getByText('scan-d.png').click();
  await expect(details.getByRole('button', { name: 'Run OCR' })).toBeVisible();
  await shot(page, testInfo, 'ocr-00-offered-in-details');
  await details.getByRole('button', { name: 'Run OCR' }).click();
  await expect(details.getByText(/Reading the scan · \d+ s so far/)).toBeVisible();
  await expect(details.getByRole('progressbar', { name: 'OCR progress' })).toBeVisible();
  await shot(page, testInfo, 'ocr-01-running');

  await expect(details.getByText('Read 2 pages by OCR.')).toBeVisible({ timeout: 60_000 });
  await expect(details.getByRole('button', { name: 'Read again with OCR' })).toBeVisible();

  const textHref =
    (await details.getByRole('link', { name: 'Download the text' }).getAttribute('href')) ?? '';
  const download = await page.request.get(textHref);
  expect(download.headers()['content-type']).toContain('text/plain');
  expect(await download.text()).toContain('Total due: 1,250.00');
  await expect(details.getByText(/Stub summary/)).toBeVisible();
  await shot(page, testInfo, 'ocr-02-done-with-summary');

  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto('/chat/artifacts');
  await page
    .locator('[data-artifact]', { hasText: 'scan-d.png' })
    .getByRole('button')
    .first()
    .click();
  await expect(page.getByRole('button', { name: 'Read again with OCR' })).toBeVisible();
  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(overflows).toBe(false);
  await shot(page, testInfo, 'ocr-04-phone-offer');
});

test('the library: a photo with no text is described from the picture, OCR finds nothing to read in it, and the usage counts it under Documents', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.slow();
  await digestsReady(request);

  await page.goto('/chat/artifacts');
  const list = page.getByRole('region', { name: 'Artifacts' });
  const details = page.getByRole('complementary', { name: 'Selected artifact' });
  await page
    .getByRole('main')
    .getByLabel('Upload artifacts')
    .setInputFiles({
      name: 'car-street.png',
      mimeType: 'image/png',
      buffer: Buffer.from('NOTEXT a red car on a street\n'),
    });
  await expect(list.getByText('car-street.png')).toBeVisible();
  await list.getByText('car-street.png').click();

  // why: the digest is written in the background after the upload; the page
  // shows it only once reloaded after that.
  await expect
    .poll(async () => (await digestStatusOf(page, 'car-street.png'))?.status, COLD)
    .toBe('done');
  await page.reload();
  await list.getByText('car-street.png').click();
  await expect(details.getByText(LLM_STUB_PICTURE)).toBeVisible();
  await expect(details.getByText('Waiting for OCR')).toHaveCount(0);
  await shot(page, testInfo, 'documents-01-photo-described');

  await details.getByRole('button', { name: 'Run OCR' }).click();
  await expect(details.getByText('No text', { exact: true })).toBeVisible();
  await expect(details.getByText(LLM_STUB_PICTURE)).toBeVisible();
  await shot(page, testInfo, 'documents-02-ocr-finds-no-text');

  await page.goto('/utilization');
  const card = page.getByTestId('document-usage-card').filter({ visible: true });
  await expect(card).toBeVisible();
  await expect(page.getByTestId('document-usage-summaries').filter({ visible: true })).toHaveText(
    '1'
  );
  await expect(page.getByTestId('document-usage-pages').filter({ visible: true })).toHaveText('2');
  await expect(card.getByText(/12 tokens in/)).toBeVisible();

  await expect(
    page.getByText(/1 OCR read, 2 pages · 1 picture described/).filter({ visible: true })
  ).toBeVisible();
  await shot(page, testInfo, 'documents-03-usage-documents-card');
});

declare global {
  interface Window {
    __shared: string[];
  }
}

test('the OCR text goes to the share sheet on the first tap in an iOS home-screen app', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  await digestsReady(request);
  // why: the iOS home-screen app's surface is stubbed: navigator.standalone
  // is set, and share records the file it was given instead of opening a
  // sheet.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    Object.defineProperty(window, '__shared', { value: [], configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', {
      value: async (data: { files: File[] }) => {
        window.__shared.push(...data.files.map((file) => file.name));
      },
      configurable: true,
    });
  });

  await page.goto('/chat/artifacts');
  const list = page.getByRole('region', { name: 'Artifacts' });
  const details = page.getByRole('complementary', { name: 'Selected artifact' });
  await uploadScan(page, 'scan-share.png');
  await list.getByText('scan-share.png').click();
  await details.getByRole('button', { name: 'Run OCR' }).click();
  const text = details.getByRole('link', { name: 'Download the text' });
  await expect(text).toBeVisible();
  // why: the first tap comes straight after the link appears; the text was
  // prefetched when it appeared.
  await text.click();
  await expect.poll(() => page.evaluate(() => window.__shared)).toEqual(['scan-share.txt']);
  await shot(page, testInfo, 'ocr-text-share-first-tap');
});
