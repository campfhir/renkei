/**
 * The briefing read aloud: turned on in Preferences, played on Home, and
 * talked through in a voice conversation that reads it, then listens.
 *
 * What only a browser shows: that a press on Home lets the chat's page
 * make sound (the speaker is handed from one to the other), that the
 * microphone is open once the briefing has been read, and that what is
 * asked goes out as a voice message with the briefing behind it. What each
 * state says is home.model.test.ts's and voice-mode.model.test.ts's; the
 * greeting and the script are app/api/briefing/route.test.ts's.
 *
 * A briefing is a background job's, so it and its words are answered at
 * the browser edge, as the speech vendor is (support/voice.ts). The
 * microphone is Chromium's fake one: silent while the briefing is read,
 * then one utterance.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { hydrated } from './support/settle';
import { RESULTS, VOICE_PREFS, enableVoiceService, mockVendor, shot, wav } from './support/voice';

const FAKE_MIC = path.join(RESULTS, 'briefing-fake-mic.wav');
const SPEAKS_AT = 24;

function fakeMicrophone(): Buffer {
  const rate = 48_000;
  const samples = new Float32Array(rate * 60);
  for (let index = rate * SPEAKS_AT; index < rate * (SPEAKS_AT + 1.5); index += 1) {
    samples[index] = 0.3 * Math.sin((2 * Math.PI * 440 * index) / rate);
  }
  return wav(samples, rate);
}

mkdirSync(RESULTS, { recursive: true });
writeFileSync(FAKE_MIC, fakeMicrophone());

test.use({
  // The speech service is an operator's to turn on.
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
    ],
  },
});

const item = (title: string, detail: string) => ({ title, detail, url: null, actions: [] });
const BRIEFING = {
  enabled: true,
  document: {
    lead: {
      title: 'Reply to Grace about the budget',
      why: 'She asked twice and needs it before noon.',
      url: null,
      actions: ['Draft a reply to Grace'],
    },
    waitingOnYou: [item('Review the release notes', 'Asked yesterday')],
    waitingOnOthers: [item('Signed contract from Legal', '3 days now')],
    day: [
      { start: '09:00', title: 'Stand-up', minutes: 15, allDay: false },
      { start: '11:00', title: 'Budget call', minutes: 30, allDay: false },
    ],
    figures: [],
    goodToKnow: [],
    prompts: [],
    timeZone: 'UTC',
    doneIds: [],
  },
  generatedAt: new Date().toISOString(),
  nextAt: null,
  timeZone: 'UTC',
  followsBrowser: true,
  seenTimeZone: 'UTC',
  done: [],
  activeHours: { from: 480, to: 1200 },
  refreshAt: null,
  updating: false,
  problem: null,
  connect: false,
  readAloud: 'ready',
};
const WORDS = {
  greeting: 'Good morning, Ada. A fairly light day, with one thing to settle early.',
  script:
    'Start with Grace, who has asked twice about the budget and needs your answer before noon. ' +
    'The release notes are still waiting for your review from yesterday. ' +
    'Legal has had the contract for three days now. You have two meetings, the budget call at eleven being the one to prepare for.',
};
const QUESTION = 'What did Grace say about the budget?';
const REPLY =
  'She wants to know whether the second quarter figure includes the new hires. It does not yet. Shall I draft a reply that says so?';

/** Home with a briefing that can be heard; its words are held until `wordsWhen`. */
async function stage(page: Page, wordsWhen: Promise<void> = Promise.resolve()): Promise<void> {
  await enableVoiceService(page.request);
  await page.request.patch('/api/preferences', { data: { voice: VOICE_PREFS } });
  await mockVendor(page, { utterance: QUESTION, reply: REPLY, replyDelayMs: 1_500 });
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: BRIEFING }) : route.fallback()
  );
  await page.route('**/api/briefing/read-aloud', async (route) => {
    await wordsWhen;
    await route.fulfill({ json: WORDS });
  });
}

test('Preferences › Briefing turns on having it read aloud', async ({
  page,
  person: _person,
}, testInfo) => {
  await enableVoiceService(page.request);
  await page.goto('/preferences/briefing');
  await hydrated(page);
  const main = page.getByRole('main');
  const aloud = main.getByLabel(/Read my briefing aloud/);
  await expect(aloud).not.toBeChecked();
  await aloud.check();
  await aloud.scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'briefing-aloud-01-preference', false);
  await main.getByRole('button', { name: 'Save' }).click();
  await expect(main.getByText('Saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('main').getByLabel(/Read my briefing aloud/)).toBeChecked();
});

test('Listen plays the briefing on Home, and it can be held and stopped', async ({
  page,
  person: _person,
}, testInfo) => {
  await stage(page);
  await page.goto('/');
  await hydrated(page);
  const hear = page.getByRole('group', { name: 'Hear your briefing' });
  await expect(hear.getByRole('button', { name: 'Listen' })).toBeEnabled();
  await shot(page, testInfo, 'briefing-aloud-02-home', false);

  await hear.getByRole('button', { name: 'Listen' }).click();
  await expect(hear.getByRole('button', { name: 'Pause' })).toBeVisible();
  await shot(page, testInfo, 'briefing-aloud-03-playing', false);
  await hear.getByRole('button', { name: 'Pause' }).click();
  await hear.getByRole('button', { name: 'Resume' }).click();
  await expect(hear.getByRole('button', { name: 'Pause' })).toBeVisible();
  await hear.getByRole('button', { name: 'Stop' }).click();
  await expect(hear.getByRole('button', { name: 'Listen' })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(hear.getByRole('button', { name: 'Talk it through' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await shot(page, testInfo, 'briefing-aloud-04-home-phone', false);
});

test('Talk it through reads the briefing, then hears a question about it', async ({
  page,
  person: _person,
}, testInfo) => {
  test.slow();
  let letWordsGo = () => {};
  await stage(page, new Promise((resolve) => (letWordsGo = resolve)));
  await page.goto('/');
  await hydrated(page);
  await page.getByRole('button', { name: 'Talk it through' }).click();

  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
  const dialog = page.getByRole('dialog', { name: 'Voice conversation' });
  await expect(dialog.getByText('Getting your briefing…')).toBeVisible();
  await shot(page, testInfo, 'briefing-aloud-05-getting', false);
  letWordsGo();

  await expect(dialog.getByText('Reading your briefing — talk to interrupt')).toBeVisible();
  // It is heard, not shown.
  await expect(dialog.getByText(/Start with Grace/)).toHaveCount(0);
  await shot(page, testInfo, 'briefing-aloud-06-reading', false);

  await expect(dialog.getByText('Listening', { exact: true })).toBeVisible({ timeout: 40_000 });
  await expect(dialog.getByText('Ask about anything in your briefing.')).toBeVisible();
  await shot(page, testInfo, 'briefing-aloud-07-listening', false);

  const turn = page.waitForRequest(
    (request) => request.method() === 'POST' && /\/turns$/.test(request.url()),
    { timeout: 40_000 }
  );
  expect((await turn).postDataJSON()).toMatchObject({
    text: QUESTION,
    voice: true,
    briefing: true,
  });
  await expect(dialog.getByText('Speaking — talk to interrupt')).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText(/She wants to know/)).toBeVisible();
  await shot(page, testInfo, 'briefing-aloud-08-answer', false);

  await dialog.getByRole('button', { name: 'Type instead' }).click();
  await expect(page.getByRole('main').getByText(QUESTION)).toBeVisible();
  await shot(page, testInfo, 'briefing-aloud-09-chat', false);
});

test('leaving before asking anything goes back to the briefing, on a phone too', async ({
  page,
  person: _person,
}, testInfo) => {
  await stage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await hydrated(page);
  await page.getByRole('button', { name: 'Talk it through' }).click();
  const dialog = page.getByRole('dialog', { name: 'Voice conversation' });
  await expect(dialog.getByText('Reading your briefing — talk to interrupt')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Ask now' })).toBeInViewport();
  await shot(page, testInfo, 'briefing-aloud-10-reading-phone', false);
  await dialog.getByRole('button', { name: 'Leave voice mode' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('button', { name: 'Listen' })).toBeEnabled();
});
