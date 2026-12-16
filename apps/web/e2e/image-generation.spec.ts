/**
 * why: the pictures are really drawn. The scripted stand-in chat model
 * (e2e/support/stub-model.ts) calls chat_generate_image, and the app's own tool
 * asks the stand-in image model (llm-stub.mjs's Images endpoint) and keeps what
 * it answers in the blob store.
 *
 * why: what the card and the Preferences section decide is in node. The caption
 * for each state of a call, no outline while waiting for permission, the error
 * and the notices, and the KB/MB line are
 * app/(app)/chat/_components/image-card.model.test.ts and
 * file-caption.model.test.ts. The outline's shape for a `size` or an
 * `aspectRatio` is lib/chat/image-size.test.ts (`skeletonRatio`). The picker's
 * options, Save on or off and what it sends are
 * app/(app)/preferences/image-model-form.model.test.ts. This file keeps what
 * only a browser shows.
 *
 * invariant: the person's message steers the stand-in image model
 * (llm-stub.mjs). `[refuse 1024x1024]` refuses a square, and `[slow]` holds a
 * picture back so the call can be seen waiting.
 *
 * invariant: the image models are the organization's roster, and the empty
 * Preferences section needs the org to genuinely have none. So the spec runs
 * serially, on one project, and removes every model it adds. The organization's
 * usage totals hold every picture this server has drawn, so they are asserted
 * as at least this spec's own.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { addStubModel, removeModel, scripted } from './support/stub-model';
import { createChat, readChat, send, settled, startTurn } from './support/chat';
import { createPerson, type Person } from './support/person';
import { APP_BASE_URL } from './constants';
import { reviewShot } from './support/screens';

const MOBILE_VIEWPORT = { width: 390, height: 844 };
// why: the roster and the image tool take an operator to stage.
test.use({ roles: ['renkei-user', 'renkei-operator'] });
test.describe.configure({ mode: 'serial' });

const PROMPT = 'generate a picture of a cute polarbear [refuse 1024x1024]';
const GIF_PROMPT = 'make a gif of a red ball rolling across the sky';

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      name
    ),
    fullPage: true,
  });
}

let added: string[] = [];
let tag = '';

test.beforeEach(async ({ page, person: _person }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'One space: the image roster is the org’s.');
  // why: each test has the model draw for real, and the pages compile on first
  // sight.
  test.slow();
  added = [];
  tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  // why: the roster's image models are this spec's alone, so one a run cut
  // short left behind is taken off first, through the same route.
  const roster = await page.request.get('/api/admin/llm-models');
  const { models: listed }: { models: { id: string; label: string }[] } = await roster.json();
  for (const left of listed.filter((entry) => ['Painter', 'Fox'].includes(entry.label))) {
    await removeModel(page.request, left.id);
  }
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'desktop-light') return;
  for (const id of added) await removeModel(page.request, id);
});

async function model(
  request: APIRequestContext,
  options: Parameters<typeof addStubModel>[2]
): Promise<string> {
  const id = await addStubModel(request, tag, options);
  added.push(id);
  return id;
}

async function models(request: APIRequestContext): Promise<string> {
  await model(request, { label: 'Painter', image: { apiSurface: 'images', model: 'gpt-image-1' } });
  return model(request, { label: `Chatty ${tag}` });
}

const draw = (input: Record<string, unknown>) => ({ name: 'chat_generate_image', input });

async function doneChat(request: APIRequestContext): Promise<string> {
  const chatModel = await models(request);
  const asked = scripted(PROMPT, [
    {
      text: 'Here is your polar bear.',
      tools: [
        draw({ filename: 'cute_polar_bear.png', size: '1536x1024', quality: 'high' }),
        draw({ filename: 'second.png', aspectRatio: '1:1' }),
      ],
    },
    { text: 'The second one could not be drawn.' },
  ]);
  const chatId = await createChat(request, { llmModelId: chatModel, title: 'Polar bear' });
  // why: drawing acts, so the turn asks first. It is allowed once, as the card
  // would.
  await send(request, chatId, asked, chatModel, { allow: true });
  return chatId;
}

async function pictureOf(request: APIRequestContext, chatId: string, name: string) {
  const artifact = (await readChat(request, chatId)).chat.artifacts.find(
    (file) => file.filename === name
  );
  if (!artifact) throw new Error(`No ${name} in the chat.`);
  const bytes = await (await request.get(`/api/chat/attachments/${artifact.id}`)).body();
  return { id: artifact.id, size: bytes.length };
}

test('a picture the model drew is shown inline in its call, with its own icon, and a refused call says why', async ({
  page,
}, testInfo) => {
  const chatId = await doneChat(page.request);

  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Polar bear' })).toBeVisible();

  const cards = page.getByTestId('image-card').filter({ visible: true });
  await expect(cards).toHaveCount(2);
  const drawn = cards.nth(0);
  await expect(drawn).toHaveAttribute('data-state', 'done');

  const picture = drawn.getByRole('img', { name: 'cute_polar_bear.png' });
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1536);
  await expect(drawn.getByTestId('image-card-picture')).toBeVisible();

  const caption = drawn.getByTestId('file-caption');
  await expect(caption).toContainText('cute_polar_bear.png');
  const pictureBox = await drawn.getByTestId('image-card-picture').boundingBox();
  const captionBox = await caption.boundingBox();
  expect(captionBox?.y ?? 0).toBeGreaterThanOrEqual(
    (pictureBox?.y ?? 0) + (pictureBox?.height ?? 0) - 1
  );
  const fromCaption = page.waitForEvent('download');
  await caption.getByRole('link', { name: 'Download cute_polar_bear.png' }).click();
  expect((await fromCaption).suggestedFilename()).toBe('cute_polar_bear.png');

  await drawn.getByRole('button', { name: 'Preview image' }).click();
  const preview = page.getByTestId('image-preview');
  await expect(preview).toBeVisible();
  const big = preview.getByTestId('image-preview-picture');
  await expect.poll(() => big.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1536);

  const fitted = await big.boundingBox();
  const viewport = page.viewportSize();
  if (!fitted || !viewport) throw new Error('The preview is not on screen.');
  expect(fitted.width).toBeLessThanOrEqual(viewport.width);
  expect(fitted.y + fitted.height).toBeLessThanOrEqual(viewport.height);
  const download = preview.getByTestId('image-preview-download');
  await expect(download).toHaveAttribute('download', 'cute_polar_bear.png');
  await expect(download).toHaveAttribute('href', /\/chat\/attachments\/[0-9a-f-]{36}$/);
  const saved = page.waitForEvent('download');
  await download.click();
  expect((await saved).suggestedFilename()).toBe('cute_polar_bear.png');
  await shot(page, testInfo, 'image-preview.png');

  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);

  await expect(drawn.locator('xpath=ancestor::details')).toHaveCount(0);
  await expect(drawn.locator('figcaption svg path').first()).toHaveAttribute('d', /^M4 5h16v14H4z/);

  const refused = cards.nth(1);
  await expect(refused).toHaveAttribute('data-state', 'failed');
  await expect(refused.getByTestId('image-card-error')).toContainText('safety system refused');
  await expect(refused.getByRole('img')).toHaveCount(0);
  await shot(page, testInfo, 'image-card-done.png');

  await page.setViewportSize(MOBILE_VIEWPORT);
  const box = await picture.boundingBox();
  expect(box?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  await shot(page, testInfo, 'image-card-done-mobile.png');

  await drawn.getByRole('button', { name: 'Preview image' }).click();
  const phonePreview = page.getByTestId('image-preview');
  await expect(phonePreview).toBeVisible();
  for (const target of [
    phonePreview.getByTestId('image-preview-picture'),
    phonePreview.getByTestId('image-preview-download'),
    phonePreview.getByRole('button', { name: 'Close' }),
  ]) {
    const at = await target.boundingBox();
    if (!at) throw new Error('A preview control is not on screen.');
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
    expect(at.y + at.height).toBeLessThanOrEqual(MOBILE_VIEWPORT.height);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await shot(page, testInfo, 'image-preview-mobile.png');
  await phonePreview.getByRole('button', { name: 'Close' }).click();
  await expect(phonePreview).toHaveCount(0);
});

test('installed to the iOS home screen, Download opens the file over the app instead of trapping it', async ({
  page,
}, testInfo) => {
  const chatId = await doneChat(page.request);
  // vendor: iOS WebKit's marker for a home-screen (standalone) launch; nothing
  // else sets it.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  });
  await page.setViewportSize(MOBILE_VIEWPORT);

  const chatUrl = `/chat/${chatId}`;
  await page.goto(chatUrl);
  const drawn = page.getByTestId('image-card').filter({ visible: true }).nth(0);
  await expect(drawn).toHaveAttribute('data-state', 'done');
  await drawn.getByRole('button', { name: 'Preview image' }).click();
  const preview = page.getByTestId('image-preview');
  await expect(preview).toBeVisible();

  // why: on iOS standalone the file goes to a window of its own (a closable
  // in-app browser sheet). An in-place navigation would take over the app's
  // only webview.
  const opened = page.context().waitForEvent('page');
  await preview.getByTestId('image-preview-download').click();
  const sheet = await opened;
  await expect.poll(() => sheet.url()).toMatch(/\/chat\/attachments\/[0-9a-f-]{36}$/);
  await sheet.close();

  expect(new URL(page.url()).pathname).toBe(chatUrl);
  await expect(preview).toBeVisible();
  await shot(page, testInfo, 'image-preview-ios-standalone.png');
  await preview.getByRole('button', { name: 'Close' }).click();
  await expect(preview).toHaveCount(0);
});

test('installed to the iOS home screen with file sharing, Download opens the share sheet with the picture', async ({
  page,
}, testInfo) => {
  const chatId = await doneChat(page.request);
  const picture = await pictureOf(page.request, chatId, 'cute_polar_bear.png');
  const fetchedAhead = page
    .waitForResponse(
      (response) =>
        response.url().endsWith(`/api/chat/attachments/${picture.id}`) &&
        response.request().resourceType() === 'fetch'
    )
    .then((response) => response.body());

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    const shared: { name: string; type: string; size: number }[] = [];
    Reflect.set(window, '__shared', shared);
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data: ShareData) => Boolean(data.files?.length),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        for (const file of data.files ?? []) {
          shared.push({ name: file.name, type: file.type, size: file.size });
        }
      },
    });
  });
  await page.setViewportSize(MOBILE_VIEWPORT);

  const chatUrl = `/chat/${chatId}`;
  await page.goto(chatUrl);
  const drawn = page.getByTestId('image-card').filter({ visible: true }).nth(0);
  await expect(drawn).toHaveAttribute('data-state', 'done');
  await drawn.getByRole('button', { name: 'Preview image' }).click();
  const preview = page.getByTestId('image-preview');
  await expect(preview).toBeVisible();

  // why: the picture was fetched when the preview opened, so the tap goes
  // straight to the share sheet: no new window, no navigation.
  let opened = 0;
  page.context().on('page', () => opened++);
  await fetchedAhead;
  await preview.getByTestId('image-preview-download').click();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__shared').length)).toBe(1);
  const shared = await page.evaluate(() => Reflect.get(window, '__shared'));
  expect(shared[0]).toEqual({ name: 'cute_polar_bear.png', type: 'image/png', size: picture.size });
  expect(opened).toBe(0);
  expect(new URL(page.url()).pathname).toBe(chatUrl);
  await expect(preview).toBeVisible();
  await shot(page, testInfo, 'image-preview-ios-share.png');
});

async function waitingChat(
  request: APIRequestContext,
  chatModel: string,
  input: Record<string, unknown>,
  { parked }: { parked: boolean }
): Promise<{ chatId: string; turnId: string }> {
  const chatId = await createChat(request, {
    llmModelId: chatModel,
    title: 'Waiting for a picture',
  });
  const turnId = await startTurn(
    request,
    chatId,
    scripted('generate a picture of a cute polarbear [slow]', [
      { text: 'Drawing it now.', tools: [draw(input)] },
      { text: 'There it is.' },
    ]),
    chatModel
  );
  let toolUseId = '';
  await expect
    .poll(
      async () => {
        const ask = (await readChat(request, chatId)).chat.activeTurn?.pendingPermission;
        toolUseId = ask?.toolUseId ?? '';
        return ask?.name ?? null;
      },
      { timeout: 30_000 }
    )
    .toBe('chat_generate_image');
  if (!parked) {
    const decided = await request.post(`/api/chat/chats/${chatId}/turns/${turnId}/permission`, {
      data: { toolUseId, decision: 'once' },
    });
    expect(decided.ok(), await decided.text()).toBe(true);
  }
  return { chatId, turnId };
}

async function stop(request: APIRequestContext, waiting: { chatId: string; turnId: string }) {
  // why: tidying only. A dropped keep-alive connection here proves nothing
  // either way.
  await request
    .post(`/api/chat/chats/${waiting.chatId}/turns/${waiting.turnId}/cancel`)
    .catch(() => undefined);
}

test('a call waiting on permission is parked; once approved it is an outline drawn in the shape asked for', async ({
  page,
}, testInfo) => {
  test.slow();
  const portrait = { filename: 'bear.png', size: '1024x1536' };
  const landscape = { filename: 'bear.png', size: '1536x1024' };
  const chatModel = await models(page.request);
  const card = page.getByTestId('image-card').filter({ visible: true });

  const parked = await waitingChat(page.request, chatModel, portrait, { parked: true });
  await page.goto(`/chat/${parked.chatId}`);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Waiting for a picture' })
  ).toBeVisible();
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-state', 'waiting');
  await expect(page.getByRole('group', { name: 'Permission needed' })).toBeVisible();
  await shot(page, testInfo, 'image-card-waiting-no-outline.png');
  await stop(page.request, parked);

  const drawing = await waitingChat(page.request, chatModel, portrait, { parked: false });
  await page.goto(`/chat/${drawing.chatId}`);
  await expect(card).toHaveAttribute('data-state', 'pending');
  const skeleton = card.getByTestId('image-card-skeleton');
  await expect(skeleton).toBeVisible();
  await expect(card).toHaveAttribute('data-ratio', '0.667');
  const tall = await skeleton.boundingBox();
  expect((tall?.width ?? 0) / (tall?.height ?? 1)).toBeCloseTo(2 / 3, 1);
  await shot(page, testInfo, 'image-card-generating-portrait.png');
  await stop(page.request, drawing);

  // why: a ratio instead of pixels, or nothing asked, is skeletonRatio's
  // (lib/chat/image-size.test.ts).

  const phone = await waitingChat(page.request, chatModel, landscape, { parked: false });
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto(`/chat/${phone.chatId}`);
  await expect(card).toHaveAttribute('data-state', 'pending');
  const narrow = await card.getByTestId('image-card-skeleton').boundingBox();
  expect(narrow?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  expect((narrow?.width ?? 0) / (narrow?.height ?? 1)).toBeCloseTo(1.5, 1);
  await shot(page, testInfo, 'image-card-generating-mobile.png');
  await stop(page.request, phone);
});

test('an animated GIF plays inline once it is made', async ({ page }, testInfo) => {
  test.slow();
  const chatModel = await models(page.request);

  const chatId = await createChat(page.request, { llmModelId: chatModel, title: 'Bouncing ball' });
  const gif = scripted(GIF_PROMPT, [
    {
      text: 'Here is your animation.',
      tools: [draw({ filename: 'ball.gif', aspectRatio: '16:9', frames: 4 })],
    },
    { text: 'It loops.' },
  ]);
  await send(page.request, chatId, gif, chatModel, { allow: true });
  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Bouncing ball' })).toBeVisible();
  const card = page.getByTestId('image-card').filter({ visible: true });
  await expect(card).toHaveAttribute('data-state', 'done');
  await expect(card).toHaveAttribute('data-kind', 'animation');
  const picture = card.getByRole('img', { name: 'ball.gif' });
  await expect(picture).toBeVisible();
  // vendor: an image element is visible (it has its box) before the file
  // arrives, and until then its natural size is 0 by 0. So the ratio is read
  // once the picture has loaded.
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  const [width, height] = await picture.evaluate((img: HTMLImageElement) => [
    img.naturalWidth,
    img.naturalHeight,
  ]);
  expect(width / height).toBeCloseTo(16 / 9, 1);
  await expect(card.getByTestId('file-caption')).toContainText('ball.gif');

  // vendor: a canvas cannot tell whether it plays, since drawImage always
  // paints an animated image's first frame. So two screenshots are compared.
  const before = await picture.screenshot();
  await expect
    .poll(async () => (await picture.screenshot()).equals(before), { timeout: 5_000 })
    .toBe(false);
  await shot(page, testInfo, 'image-card-animation.png');

  await card.getByRole('button', { name: 'Preview image' }).click();
  const preview = page.getByTestId('image-preview');
  await expect(preview).toBeVisible();
  await expect(preview.getByTestId('image-preview-download')).toHaveAttribute(
    'download',
    'ball.gif'
  );
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);

  await page.setViewportSize(MOBILE_VIEWPORT);
  const box = await picture.boundingBox();
  expect(box?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await shot(page, testInfo, 'image-card-animation-mobile.png');
});

test('Preferences offers the org’s image models, saves the person’s pick, and is silent with none', async ({
  page,
}, testInfo) => {
  await model(page.request, { label: `Chatty ${tag}` });
  await page.goto(`/preferences/models`);
  await expect(page.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Image generation' })).toHaveCount(0);

  const painterId = await model(page.request, {
    label: 'Painter',
    image: { apiSurface: 'images', model: 'gpt-image-1' },
  });
  await model(page.request, { label: 'Fox', image: { apiSurface: 'flux', model: 'FLUX.2-flex' } });
  await page.reload();
  const select = page.getByLabel('Preferred image model');
  await expect(select).toBeVisible();
  await expect(select).toHaveValue('');
  await expect(select.locator('option').first()).toHaveText('Organization default (Fox)');
  const section = page.locator('section', { has: select });

  await select.selectOption({ label: 'Painter · gpt-image-1' });
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(section.getByText('Saved.')).toBeVisible();
  await shot(page, testInfo, 'preferences-image-model.png');

  await page.reload();
  await expect(page.getByLabel('Preferred image model')).toHaveValue(painterId);
  const stored = await page.request.get('/api/preferences');
  expect((await stored.json()).image).toEqual({ modelId: painterId });

  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.reload();
  await expect(page.getByLabel('Preferred image model')).toBeVisible();
  await shot(page, testInfo, 'preferences-image-model-mobile.png');
});

const TWO = scripted('two pictures, please', [
  { tools: [draw({ filename: 'one.png' }), draw({ filename: 'two.png' })] },
  { text: 'Both drawn.' },
]);
const ONE = scripted('one picture, please', [
  { tools: [draw({ filename: 'three.png' })] },
  { text: 'Drawn.' },
]);

/**
 * invariant: each picture is billed 61 tokens in and 4,160 out (llm-stub.mjs's
 * Images usage).
 */
async function usage(request: APIRequestContext, outside: APIRequestContext): Promise<Person> {
  const chatModel = await models(request);
  const mine = await createChat(request, { llmModelId: chatModel, title: 'Two pictures' });
  await send(request, mine, TWO, chatModel, { allow: true });
  const other = await createPerson(outside, { displayName: `Another Person ${tag}` });
  const theirs = await outside.post(`${APP_BASE_URL}/api/chat/chats`, {
    headers: other.headers,
    data: { llmModelId: chatModel },
  });
  expect(theirs.status(), await theirs.text()).toBe(201);
  const { chatId } = await theirs.json();
  const asked = await outside.post(`${APP_BASE_URL}/api/chat/chats/${chatId}/turns`, {
    headers: other.headers,
    data: { text: ONE, llmModelId: chatModel },
  });
  expect(asked.status(), await asked.text()).toBe(202);
  // why: their ask is theirs to answer, so it is allowed from their side.
  await expect
    .poll(
      async () => {
        const view = await outside.get(`${APP_BASE_URL}/api/chat/chats/${chatId}`, {
          headers: other.headers,
        });
        const turn = (await view.json()).chat.activeTurn;
        if (turn?.pendingPermission) {
          await outside.post(
            `${APP_BASE_URL}/api/chat/chats/${chatId}/turns/${turn.id}/permission`,
            {
              headers: other.headers,
              data: { toolUseId: turn.pendingPermission.toolUseId, decision: 'once' },
            }
          );
        }
        return turn === null;
      },
      { timeout: 60_000 }
    )
    .toBe(true);
  await settled(request, mine);
  return other;
}

test('My usage and Organization usage count the pictures in KB/MB/GB with their tokens', async ({
  page,
  person,
  request,
}, testInfo) => {
  await usage(page.request, request);

  await page.goto(`/utilization`);
  const mine = page.getByRole('main').getByTestId('image-usage-card');
  await expect(mine).toBeVisible();
  await expect(mine.getByTestId('image-usage-count')).toHaveText('2');
  await expect(mine.getByTestId('image-usage-bytes')).toHaveText(/^[\d.]+ (KB|MB)$/);
  await expect(mine.getByTestId('image-usage-tokens')).toContainText('122 tokens in');
  await expect(mine.getByTestId('image-usage-tokens')).toContainText('8.3k tokens out');

  const mySurfaces = page.locator('section', {
    has: page.getByRole('heading', { name: 'Tokens by surface' }),
  });
  const myImages = mySurfaces.getByRole('listitem').filter({ hasText: 'Images' });
  await expect(myImages).toContainText('8.4k');
  await expect(myImages).toContainText('(122 in · 8.3k out)');
  await shot(page, testInfo, 'usage-images-mine.png');

  await page.goto(`/admin/usage`);
  const org = page.getByRole('main').getByTestId('image-usage-card');
  await expect(org).toBeVisible();
  expect(Number(await org.getByTestId('image-usage-count').innerText())).toBeGreaterThanOrEqual(3);
  await expect(org.getByTestId('image-usage-bytes')).toHaveText(/^[\d.]+ (KB|MB|GB)$/);

  const surfaces = page.locator('section', {
    has: page.getByRole('heading', { name: 'Tokens by surface' }),
  });
  const surfaceImages = surfaces.getByRole('listitem').filter({ hasText: 'Images' });
  await expect(surfaceImages).toHaveText(/^Images\s*[\d.]+k/);
  await expect(surfaceImages).toContainText(/\([\d.,k]+ in · [\d.,k]+ out\)/);
  const board = page.locator('section', {
    has: page.getByRole('heading', { name: 'Top image creators' }),
  });
  await expect(board).toBeVisible();
  const myRow = board.locator('li', { hasText: person.displayName });
  // why: the fixture names every person alike, so one of those rows is this
  // one, with its two.
  await expect(myRow.filter({ hasText: /[\d.]+ (KB|MB) · 2 images/ }).first()).toBeVisible();
  // why: every person this server has seen draw is on the board, most first, so
  // more than one. Somebody else's one picture can fall below the cut once
  // earlier runs have drawn more, so it is not looked for.
  expect(await board.locator('li').count()).toBeGreaterThan(1);
  await shot(page, testInfo, 'usage-images-org.png');

  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.reload();
  await expect(page.getByRole('main').getByTestId('image-usage-card')).toBeVisible();
  await shot(page, testInfo, 'usage-images-org-mobile.png');
});

test('the Tokens chart shows images by colour beside chat and bots, hour by hour and day by day', async ({
  page,
  request,
}, testInfo) => {
  await usage(page.request, request);
  const main = page.getByRole('main');

  const imageBars = main.locator('[role="img"] [title*="Images"]');
  const imageTitle = /Images [\d,]+ \(\d+ images?, [\d.]+ (KB|MB|GB)\)/;

  await page.goto(`/admin/usage`);
  await expect(main.getByTestId('image-usage-card')).toBeVisible();

  await expect(main.getByRole('button', { name: 'Images', exact: true })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Tokens', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  const legend = main.locator('figure').getByText('Images', { exact: true });
  await expect(legend).toBeVisible();
  await expect(legend.locator('span').first()).toHaveClass(/bg-pink-500/);

  await expect(imageBars).toHaveCount(1);
  await expect(imageBars).toHaveAttribute('title', imageTitle);
  await expect(imageBars.locator('div.bg-pink-500')).toHaveCount(1);
  await shot(page, testInfo, 'usage-tokens-chart-images-daily.png');

  await main.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(imageBars.first()).toHaveAttribute('title', imageTitle);
  await expect(main.locator('figure').getByText('Today, by hour')).toBeVisible();
  await shot(page, testInfo, 'usage-tokens-chart-images-hourly.png');

  await main.getByRole('button', { name: 'Bot tasks', exact: true }).click();
  await expect(main.locator('[title*="Images"]')).toHaveCount(0);

  await page.goto(`/utilization`);
  await expect(main.getByTestId('image-usage-card')).toBeVisible();
  await expect(main.getByRole('button', { name: 'Images', exact: true })).toHaveCount(0);
  await expect(imageBars).toHaveCount(1);
  await expect(imageBars).toHaveAttribute('title', imageTitle);

  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto(`/admin/usage`);
  await expect(main.getByTestId('image-usage-card')).toBeVisible();
  await expect(imageBars).toHaveCount(1);
  await shot(page, testInfo, 'usage-tokens-chart-images-mobile.png');
});
