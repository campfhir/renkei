/**
 * The composer row of a code space at phone width: attaching a file,
 * prompt libraries and the speaker fold into one "+" button with a
 * two-level menu (composer-tools-menu.tsx), and the Auto switch folds into
 * the model picker's settings card (model-select.tsx), so the row keeps
 * room for the picker, Stop and Send. Here only what a browser shows: at
 * phone width the one button stands in for three and the row fits the
 * screen, at desktop width the separate buttons are back, the voice panel
 * fits the phone, Escape closes the menu, one walk through the real menu —
 * Voice and back — then Dictate from its own button on Chromium's fake
 * microphone, and Auto mode switched from the settings card.
 *
 * The menu's rules are composer-tools-menu.model.test.ts's: which items the
 * first level lists, every press starting on the first level, an item
 * closing the menu; the settings card's are model-select.model.test.ts's;
 * the box's placeholder while dictating is composer.model.test.ts's. Opening the
 * voice conversation from the panel is the voice specs'.
 *
 * "Phone width" is a resized Chromium viewport, not a device descriptor.
 * The code space and its chat are the test's own person's
 * (e2e/support/code-host.ts); the speech service and the person's voice
 * are staged as e2e/support/voice.ts stages them, the vendor answered at
 * the browser edge, and the microphone is Chromium's fake device.
 */

import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { removeModel } from './support/stub-model';
import { createChat, createCodeSpace, setUpCode } from './support/code-host';
import { VOICE_PREFS, enableVoiceService, mockVendor, shot } from './support/voice';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

test.use({
  // The speech service, the code host and the chat's model are an operator's to stage.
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
  // The chat offers voice — with the code pane put away, which opens
  // beside a code chat on a wide screen and narrows its composer.
  await page.goto(`/chat/${chatId}`);
  await hideCode(page);
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toBeVisible();
});

/** The message box (a built app can hold a hidden copy of it in a streamed render). */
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
  // The dev server's floating "N" badge sits over the composer's left edge
  // at phone width, swallowing clicks and hiding the very buttons under test.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
}

/** Every control in the composer's bottom row sits inside the screen. */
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

  // One button stands in for four; the separate ones are not on screen.
  const tools = page.getByRole('button', { name: 'Files, tools, prompts and voice' });
  await expect(tools).toBeVisible();
  await expect(page.getByRole('button', { name: 'Attach a file' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Tools', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Insert a prompt' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toBeHidden();
  // The microphone and the model picker are still there beside it; the
  // Auto switch's own chip is not (it is in the picker's settings).
  await expect(page.getByRole('button', { name: 'Dictate', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Model', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Auto mode/ })).toBeHidden();
  await expectRowFits(page);
  await shot(page, testInfo, 'tools-menu-01-row', false);

  // First level, then the voice panel as the second, fitting the phone, and back.
  await tools.click();
  const menu = page.getByRole('menu', { name: 'Files, tools, prompts and voice' });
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

  // Tools opens its dialog, which outlives the menu.
  await tools.click();
  await menu.getByRole('menuitem', { name: 'Tools' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Tools' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Dictate, from its own button in the row: one tap starts it, one stops it.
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
  // A card as wide as the composer's box, inside the screen.
  const card = await settings.boundingBox();
  expect(card?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((card?.x ?? 0) + (card?.width ?? Infinity)).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  await shot(page, testInfo, 'tools-menu-07-chat-settings', false);

  // The switch saves on the chat, and the picker's button names the mode while it is on.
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

  // The roster is one level in, with a way back.
  await settings.getByRole('menuitem', { name: /Model/ }).click();
  await expect(page.getByRole('menu', { name: 'Model' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to chat settings' }).click();
  await expect(settings).toBeVisible();
  // Leave the chat as it was found.
  await settings.getByRole('menuitemcheckbox', { name: /Auto mode/ }).click();
  await expect(auto).toHaveAttribute('aria-checked', String(wasOn));
});

test('phone: Escape closes the tools menu', async ({ page }) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await openChat(page);
  await page.getByRole('button', { name: 'Files, tools, prompts and voice' }).click();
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
  await expect(page.getByRole('button', { name: 'Files, tools, prompts and voice' })).toBeHidden();
  await shot(page, testInfo, 'tools-menu-06-desktop-row', false);
});
