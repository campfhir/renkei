/**
 * why: at phone width attaching a file, prompt libraries and the speaker fold
 * into one "+" button (composer-tools-menu.tsx), and the Auto switch into the
 * model picker's settings card (model-select.tsx), so the row keeps room for
 * the picker, Stop and Send.
 *
 * why: only what a browser shows is here. The menu's rules are
 * composer-tools-menu.model.test.ts's; the settings card's are
 * model-select.model.test.ts's; the box's placeholder while dictating is
 * composer.model.test.ts's. Opening the voice conversation from the panel is
 * the voice specs'.
 *
 * invariant: the speech vendor is answered at the browser edge, and the
 * microphone is Chromium's fake device.
 */

import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { removeModel } from './support/stub-model';
import { createChat, createCodeSpace, setUpCode } from './support/code-host';
import { VOICE_PREFS, enableVoiceService, mockVendor, shot } from './support/voice';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

test.use({
  // why: the speech service, the code host and the chat's model are an
  // operator's to stage.
  roles: ['renkei-user', 'renkei-operator'],
  permissions: ['microphone'],
  browserName: 'chromium',
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: [
      '--no-sandbox',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  },
});

let chatId = '';
let modelId = '';

test.beforeEach(async ({ page, request, person: _person }, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await enableVoiceService(page.request);
  const prefs = await page.request.patch('/api/preferences', { data: { voice: VOICE_PREFS } });
  expect(prefs.ok(), await prefs.text()).toBe(true);
  modelId = await setUpCode(page, request, tag);
  const spaceId = await createCodeSpace(page.request, {
    name: `Tools menu service (${tag})`,
    repository: 'acme/tools-menu',
    branch: 'main',
    description: 'A code space.',
  });
  chatId = await createChat(page.request, {
    spaceId,
    title: `Which endpoint posts refunds? (${tag})`,
    llmModelId: modelId,
  });
  // why: the code pane opens beside a code chat on a wide screen and narrows
  // its composer, so it is put away.
  await page.goto(`/chat/${chatId}`);
  await hideCode(page);
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toBeVisible();
});

/**
 * why: a built app can hold a hidden copy of the message box in a streamed
 * render.
 */
function composer(page: Page) {
  return page.getByLabel('Message').filter({ visible: true });
}

async function hideCode(page: Page): Promise<void> {
  const hide = page.getByRole('button', { name: 'Hide the code' });
  await expect(composer(page)).toBeVisible({ timeout: 30_000 });
  if (await hide.isVisible()) await hide.click();
}

test.afterEach(async ({ page }) => {
  await removeModel(page.request, modelId);
});

async function openChat(page: Page): Promise<void> {
  await mockVendor(page);
  await page.goto(`/chat/${chatId}`);
  await expect(composer(page)).toBeVisible();
  // why: the dev server's floating "N" badge sits over the composer's left
  // edge at phone width, swallowing clicks and hiding the very buttons under
  // test.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
}

async function expectRowFits(page: Page): Promise<void> {
  const viewport = page.viewportSize() ?? MOBILE_VIEWPORT;
  const box = await composer(page).boundingBox();
  const send = await page.getByRole('button', { name: 'Send' }).boundingBox();
  expect(box).not.toBeNull();
  expect((send?.x ?? 0) + (send?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test('phone: attaching, prompts and voice fold into one two-level menu', async ({
  page,
}, testInfo) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await openChat(page);

  const tools = page.getByRole('button', { name: 'Files, prompts and voice' });
  await expect(tools).toBeVisible();
  await expect(page.getByRole('button', { name: 'Attach a file' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Insert a prompt' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toBeHidden();
  // why: the Auto switch's own chip is not in the row, because it is in the
  // picker's settings.
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Model', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Auto mode/ })).toBeHidden();
  await expectRowFits(page);
  await shot(page, testInfo, 'tools-menu-01-row', false);

  await tools.click();
  const menu = page.getByRole('menu', { name: 'Files, prompts and voice' });
  await expect(menu).toBeVisible();
  await shot(page, testInfo, 'tools-menu-02-first-level', false);
  await menu.getByRole('menuitem', { name: 'Voice' }).click();
  await expect(page.getByRole('combobox').filter({ hasText: 'Sonia' })).toBeVisible();
  const panel = await page.getByRole('menu').boundingBox();
  expect(panel?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((panel?.x ?? 0) + (panel?.width ?? Infinity)).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  await shot(page, testInfo, 'tools-menu-03-voice-level', false);
  await page.getByRole('button', { name: 'Back to tools' }).click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await page.getByRole('button', { name: 'Dictate', exact: true }).click();
  await expect(composer(page)).toHaveAttribute('placeholder', /Speak, then pause/);
  const stop = page.getByRole('button', { name: 'Stop dictating' });
  await expect(stop).toBeVisible();
  await shot(page, testInfo, 'tools-menu-05-dictating', false);
  await stop.click();
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toBeVisible();
  await expect(composer(page)).not.toHaveAttribute('placeholder', /Speak, then pause/);
});

test('phone: the model picker opens the chat settings, and Auto mode switches there', async ({
  page,
}, testInfo) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await openChat(page);

  const picker = page.getByRole('button', { name: 'Model', exact: true });
  await picker.click();
  const settings = page.getByRole('menu', { name: 'Chat settings' });
  await expect(settings).toBeVisible();

  const card = await settings.boundingBox();
  expect(card?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((card?.x ?? 0) + (card?.width ?? Infinity)).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  await shot(page, testInfo, 'tools-menu-07-chat-settings', false);

  const auto = settings.getByRole('menuitemcheckbox', { name: /Auto mode/ });
  const wasOn = (await auto.getAttribute('aria-checked')) === 'true';
  const saved = page.waitForResponse(
    (response) =>
      /\/api\/chat\/chats\/[0-9a-f-]{36}$/.test(response.url()) &&
      response.request().method() === 'PATCH'
  );
  await auto.click();
  expect((await saved).request().postDataJSON()).toEqual({ autoMode: !wasOn });
  await expect(auto).toHaveAttribute('aria-checked', String(!wasOn));
  if (wasOn) await expect(picker).not.toContainText('Auto');
  else await expect(picker).toContainText('Auto');

  await settings.getByRole('menuitem', { name: /Model/ }).click();
  await expect(page.getByRole('menu', { name: 'Model' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to chat settings' }).click();
  await expect(settings).toBeVisible();
  // why: leave the chat as it was found.
  await settings.getByRole('menuitemcheckbox', { name: /Auto mode/ }).click();
  await expect(auto).toHaveAttribute('aria-checked', String(wasOn));
});

test('phone: Escape closes the tools menu', async ({ page }) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await openChat(page);
  await page.getByRole('button', { name: 'Files, prompts and voice' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
});

test('desktop: the separate buttons stay, the merged one is not there', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openChat(page);
  await hideCode(page);
  await expect(page.getByRole('button', { name: 'Insert a prompt' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Files, prompts and voice' })).toBeHidden();
  await shot(page, testInfo, 'tools-menu-06-desktop-row', false);
});
