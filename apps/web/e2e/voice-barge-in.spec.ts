/**
 * why: the fake microphone speaks twice: once to ask, and once more while
 * the model is "thinking" (the reply held back long enough for that second
 * utterance to land).
 *
 * why: the rules are pinned without a microphone. A few words over a reply
 * being READ interrupt it, a short sound never does, in
 * lib/voice/barge-in.test.ts and lib/voice/recorder.test.ts; what an
 * utterance over a reply still being worked out becomes (sent, nothing
 * cut), the queued line's words and the label staying "Thinking…", in
 * chat/_components/voice-mode.model.test.ts.
 *
 * why: its own spec file because the fake microphone is a launch option,
 * one file per spec: voice.spec.ts's single utterance stays as it is.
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
  mockVendor,
  shot,
  stageVoice,
  wav,
  type VoiceChat,
} from './support/voice';

const FAKE_MIC = path.join(RESULTS, 'voice-barge-in-fake-mic.wav');

/**
 * why: silence, a 1.5 s tone (the question), silence, then a 2 s tone at
 * eight seconds, well over the few words' worth of voice that counts as
 * talking, while the reply is still being worked out; then silence.
 */
function fakeMicrophone(): Buffer {
  const rate = 48_000;
  const seconds = 40;
  const samples = new Float32Array(rate * seconds);
  const tone = (from: number, to: number) => {
    for (let index = rate * from; index < rate * to; index += 1) {
      samples[index] = 0.3 * Math.sin((2 * Math.PI * 440 * index) / rate);
    }
  };
  tone(3, 4.5);
  tone(8, 10);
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

test('talking while the reply is worked out queues the next message instead of stopping it', async ({
  page,
}, testInfo) => {
  // why: the reply waits for the test, so the second utterance lands while "Thinking…".
  let queuedOverThinking = (): void => {};
  const replyWhen = new Promise<void>((resolve) => {
    queuedOverThinking = resolve;
  });
  await mockVendor(page, { replyWhen });
  let cancels = 0;
  page.on('request', (request) => {
    if (/\/turns\/[^/]+\/cancel$/.test(request.url())) cancels += 1;
  });
  await page.goto(`/chat/${voice.chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: CHAT_TITLE })).toBeVisible();
  await page.getByRole('button', { name: 'Voice', exact: true }).click();
  await page.getByRole('menuitem', { name: /Start a voice conversation/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Voice conversation' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Listening', { exact: true })).toBeVisible({ timeout: 15_000 });

  await expect(dialog.getByText(UTTERANCE)).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByText('Thinking…')).toBeVisible({ timeout: 10_000 });

  const queued = dialog.locator('[data-voice-queued]');
  await expect(queued).toBeVisible({ timeout: 20_000 });
  expect(cancels).toBe(0);
  await shot(page, testInfo, 'voice-14-queued-while-thinking', false);
  queuedOverThinking();

  // why: the queued message still waits while the reply is read, since
  // sending it would silence the reading mid-sentence.
  await expect(dialog.getByText('Speaking — talk to interrupt')).toBeVisible({ timeout: 30_000 });
  await expect(queued).toBeVisible();
  await shot(page, testInfo, 'voice-15-queued-while-speaking', false);

  await expect(dialog.getByText('Thinking…')).toBeVisible({ timeout: 30_000 });
  await expect(queued).toHaveCount(0);
  expect(cancels).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'voice-16-thinking-mobile', false);
});
