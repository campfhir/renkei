/**
 * why: only what needs a browser and a microphone is here. The rules are model
 * tests: chat/_components/voice-mode.model.test.ts,
 * admin/connectors/forms/voice-form.model.test.ts and
 * preferences/voice-form.model.test.ts. The conversation that asks before it
 * acts is chat-permission.spec.ts's.
 *
 * why: the org's configuration is saved through the admin Voice form's route,
 * so the server-side availability check is real. Everything that would reach
 * the vendor is answered at the browser edge (`page.route`): the voice catalog,
 * synthesis (a silent WAV the browser really plays), transcription, and the
 * turn the utterance becomes (a canned SSE reply).
 *
 * invariant: the microphone is Chromium's fake capture device fed a WAV of
 * silence, a tone, then silence: one utterance, which the recorder's speech
 * detection cuts out and sends.
 */

import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures';
import { removeModel } from './support/stub-model';
import {
  CHAT_TITLE,
  RESULTS,
  UTTERANCE,
  expectComposerStillWhileReading,
  mockVendor,
  shot,
  stageVoice,
  wav,
  type VoiceChat,
} from './support/voice';

const FAKE_MIC = path.join(RESULTS, 'voice-fake-mic.wav');

function fakeMicrophone(): Buffer {
  const rate = 48_000;
  const seconds = 40;
  const samples = new Float32Array(rate * seconds);
  for (let index = rate * 3; index < rate * 4.5; index += 1) {
    samples[index] = 0.3 * Math.sin((2 * Math.PI * 440 * index) / rate);
  }
  return wav(samples, rate);
}

mkdirSync(RESULTS, { recursive: true });
writeFileSync(FAKE_MIC, fakeMicrophone());

test.use({
  // why: the speech service and the chat's model are an operator's to stage.
  roles: ['renkei-user', 'renkei-operator'],
  permissions: ['microphone'],
  browserName: 'chromium',
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: [
      '--no-sandbox',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${FAKE_MIC}%noloop`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  },
});

let voice: VoiceChat;

test.beforeEach(async ({ page, person: _person }, testInfo) => {
  voice = await stageVoice(page.request, `${testInfo.project.name}-${randomUUID().slice(0, 6)}`);
});

test.afterEach(async ({ page }) => {
  await removeModel(page.request, voice.modelId);
});

test('setup: the Voice connector in the admin catalog and its form', async ({ page }, testInfo) => {
  await mockVendor(page);
  await page.goto(`/admin/connectors`);
  await expect(page.getByRole('heading', { name: 'Connector setup' })).toBeVisible();
  await page.getByLabel('Find a connector').filter({ visible: true }).fill('voice');
  await expect(page.getByRole('link', { name: 'Open Voice' })).toBeVisible();
  await shot(page, testInfo, 'voice-01-admin-catalog');

  await page.goto(`/admin/connectors/voice`);
  await expect(page.getByRole('heading', { level: 1, name: 'Voice' })).toBeVisible();
  await expect(page.getByLabel('Region')).toHaveValue('eastus');
  await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /Stored/);
  await shot(page, testInfo, 'voice-02-admin-setup');

  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('Connected: 612 voices in 153 languages.')).toBeVisible();
  await shot(page, testInfo, 'voice-03-admin-setup-tested');
});

test('setup: the Voice section under Preferences', async ({ page }, testInfo) => {
  await mockVendor(page);
  await page.goto(`/preferences/voice`);
  const section = page.getByRole('region', { name: 'Voice' });
  await expect(section).toBeVisible();
  await expect(section.getByRole('combobox', { name: 'Voice' })).toContainText('Sonia');
  // why: the section's sample button is gone; a sample plays from a voice's row
  // in the picker (voice-pickers.spec.ts) and from the chat's speaker menu.
  await expect(section.getByRole('combobox', { name: 'Language' })).toContainText('en-GB');
  await expect(section.getByRole('slider', { name: 'Speed: 1.25×' })).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'voice-04-preferences', false);
});

test('chat: the speaker menu, a reply read aloud, and a voice conversation', async ({
  page,
}, testInfo) => {
  await mockVendor(page);
  await page.goto(`/chat/${voice.chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: CHAT_TITLE })).toBeVisible();

  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('combobox').filter({ hasText: 'Sonia' })).toBeVisible();
  await shot(page, testInfo, 'voice-05-speaker-menu', false);
  await page.keyboard.press('Escape');

  const reply = page.getByText('Two issues slipped out of the sprint:');
  await reply.hover();
  await expectComposerStillWhileReading(page);
  await expect(page.getByRole('button', { name: 'Voice', exact: true })).toHaveAttribute(
    'title',
    'Reading the reply aloud'
  );
  await shot(page, testInfo, 'voice-06-reply-read-aloud', false);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();

  // invariant: the fake microphone speaks at three seconds.
  await page.getByRole('button', { name: 'Dictate' }).click();
  await expect(page.getByRole('button', { name: 'Stop dictating' })).toBeVisible();
  await expect(page.getByLabel('Message')).toHaveAttribute('placeholder', /Speak, then pause/);
  await shot(page, testInfo, 'voice-06b-dictating', false);
  await expect(page.getByLabel('Message')).toHaveValue(UTTERANCE, { timeout: 30_000 });
  await shot(page, testInfo, 'voice-06c-dictated', false);
  await page.getByRole('button', { name: 'Stop dictating' }).click();
  await page.getByLabel('Message').fill('');

  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await page.getByRole('menuitem', { name: /Start a voice conversation/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Voice conversation' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Listening', { exact: true })).toBeVisible({ timeout: 15_000 });
  await shot(page, testInfo, 'voice-07-mode-listening', false);

  // invariant: recognition is asked for once in the set language, at the
  // utterance's first pause, ahead of the recorder closing it
  // (lib/voice/recorder.ts's onSpeechPause); the close takes that answer rather
  // than asking again. With language detection on it is asked once more, behind
  // that, to hear which language it was.
  const recognitions = { quick: 0, detect: 0 };
  page.on('request', (request) => {
    if (!/\/voice\/transcribe/.test(request.url())) return;
    if (request.url().includes('detect=1')) recognitions.detect += 1;
    else recognitions.quick += 1;
  });
  await expect(dialog.getByText(UTTERANCE)).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByText('Thinking…')).toBeVisible({ timeout: 10_000 });
  await shot(page, testInfo, 'voice-08-mode-heard-thinking', false);
  expect(recognitions).toEqual({ quick: 1, detect: 1 });

  await expect(dialog.getByText('Speaking — talk to interrupt')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText(/Two issues slipped out of the last sprint/)).toBeVisible();
  await shot(page, testInfo, 'voice-09-mode-speaking', false);

  await dialog.getByRole('button', { name: 'Type instead' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(UTTERANCE)).toBeVisible();
  await expect(page.getByText(/Two issues slipped out of the last sprint/)).toBeVisible();
  await shot(page, testInfo, 'voice-10-after-conversation', false);
});

test('chat: an utterance heard in another language is resent in its words', async ({ page }) => {
  const HEARD = { locale: 'fr-FR', text: 'Quels tickets ont glissé du dernier sprint ?' };
  await mockVendor(page, { heard: HEARD });
  const resends: { text?: unknown; voice?: unknown }[] = [];
  page.on('request', (request) => {
    if (/\/resend$/.test(request.url())) resends.push(request.postDataJSON());
  });
  await page.goto(`/chat/${voice.chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: CHAT_TITLE })).toBeVisible();
  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await page.getByRole('menuitem', { name: /Start a voice conversation/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Voice conversation' });
  await expect(dialog.getByText('Listening', { exact: true })).toBeVisible({ timeout: 15_000 });

  await expect(dialog.getByText(UTTERANCE)).toBeVisible({ timeout: 30_000 });
  // invariant: the slower answer, in French, replaces the quick one, and the
  // message is resent with those words only once the reply to the wrong ones has
  // been stopped, still as a voice turn.
  await expect(dialog.getByText(HEARD.text)).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByText(/Heard in French/)).toBeVisible();
  await expect.poll(() => resends.length, { timeout: 30_000 }).toBe(1);
  expect(resends[0]).toMatchObject({ text: HEARD.text, voice: true });
  await expect(dialog.getByText('Speaking — talk to interrupt')).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByText(UTTERANCE)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Type instead' }).click();
  await expect(page.getByText(HEARD.text)).toBeVisible();
  await expect(page.getByText(UTTERANCE)).toHaveCount(0);
});
