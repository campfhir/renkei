/**
 * Home: the briefing with the chat box docked under it.
 *
 * What only a browser shows: that the page draws a briefing the server
 * sent, that a message typed on Home ends up as the first message of a
 * real chat with its reply on the chat's own page (the one path end to
 * end: a press in, the right request out, the answer drawn), that Home is
 * the chat box alone for someone who turned their briefing off, and that
 * it fits a phone, and that the day's blocks open the day in full. Which face Home shows and what its lines say are
 * home.model.test.ts's.
 *
 * A briefing is written by a background job from the person's connectors,
 * so on real data Home shows its first-briefing state; the drawn one is
 * answered at the browser edge.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { hydrated } from './support/settle';
import { SCREENS, reviewShot } from './support/screens';
import { createAgent } from './support/agents';
import { openToolsDialog } from './support/tools-dialog';
import { addStubModel, removeModel } from './support/stub-model';
import { connectJira, registerConnector } from './support/connectors';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const NO_IDS: string[] = [];
const NOTHING_DONE: { id: string; title: string; detail: string | null; doneAt: string }[] = [];

const BRIEFING = {
  enabled: true,
  document: {
    lead: {
      title: 'Reply to Grace about the budget',
      why: 'She asked twice and needs it before noon.',
      url: null,
      actions: ['Draft a reply to Grace', 'Find a time to talk it through with Grace'],
    },
    waitingOnYou: [
      {
        title: 'Review the release notes',
        detail: 'Asked yesterday',
        url: null,
        actions: ['Summarize the release notes', 'Draft a note asking for one more day'],
      },
    ],
    waitingOnOthers: [
      { title: 'Signed contract from Legal', detail: '3 days now', url: null, actions: [] },
    ],
    day: [
      { start: '00:00', title: 'Company offsite', minutes: null, allDay: true },
      { start: '09:00', title: 'Stand-up', minutes: 15, allDay: false },
      { start: '11:00', title: 'Budget call', minutes: 30, allDay: false },
      {
        start: '11:00',
        title: 'Quarterly planning review with the whole regional leadership group',
        minutes: 90,
        allDay: false,
      },
      { start: '11:15', title: 'Interview: platform engineer', minutes: 45, allDay: false },
      { start: '11:30', title: 'Vendor check-in', minutes: 30, allDay: false },
      { start: '15:00', title: 'One to one with Grace', minutes: 60, allDay: false },
    ],
    figures: [{ label: 'New email', total: 12, part: 3, partLabel: 'want a reply' }],
    goodToKnow: [{ title: 'Two work items moved to done', detail: null, url: null, actions: [] }],
    prompts: ['Draft my reply to Grace'],
    timeZone: 'UTC',
    doneIds: NO_IDS,
  },
  generatedAt: new Date().toISOString(),
  nextAt: null,
  timeZone: 'UTC',
  followsBrowser: true,
  seenTimeZone: 'UTC',
  done: NOTHING_DONE,
  activeHours: { from: 480, to: 1200 },
  refreshAt: null,
  updating: false,
  problem: null,
  connect: false,
  readAloud: 'off',
};

/** Before a first briefing. What is connected, and what could be, is org-wide state: answered here. */
const NONE_YET = { ...BRIEFING, document: null, generatedAt: null };

test('a message from Home opens a chat with the briefing behind it @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    // The person's own chat model, so the new chat does not lean on the organization's default.
    const chosen = await page.request.patch('/api/preferences', {
      data: { chatModel: { modelId } },
    });
    expect(chosen.status()).toBe(200);
    await page.route('**/api/briefing', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: BRIEFING }) : route.fallback()
    );

    await page.goto('/');
    await hydrated(page);
    const main = page.getByRole('main');
    await expect(
      main.getByRole('heading', { name: 'Reply to Grace about the budget' })
    ).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Waiting on you' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Update my briefing now' })).toBeVisible();
    // The day is blocks: one pressed opens the day in full, long names and all.
    await main.getByRole('button', { name: /^Quarterly planning review/ }).click();
    const day = page.getByRole('dialog', { name: 'Your day' });
    await expect(
      day.getByText('Quarterly planning review with the whole regional leadership group')
    ).toBeVisible();
    await expect(day.getByText('11:00 AM to 12:30 PM')).toBeVisible();
    await expect(day.getByText('Vendor check-in')).toBeVisible();
    await expect(day.getByText('Company offsite')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(day).toHaveCount(0);
    await expect(main.getByText('3 want a reply')).toBeVisible();

    // A suggestion goes into the box; the person sends it.
    await main.getByRole('button', { name: 'Draft my reply to Grace' }).click();
    const box = main.getByRole('textbox', { name: 'Message' });
    await expect(box).toHaveValue('Draft my reply to Grace');
    const turn = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && /\/api\/chat\/chats\/[^/]+\/turns$/.test(request.url())
    );
    await box.press('Enter');
    expect((await turn).postDataJSON()).toMatchObject({
      text: 'Draft my reply to Grace',
      briefing: true,
    });

    // From here on it is an ordinary chat: its own page, the message, the reply.
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('main').getByText('Draft my reply to Grace').first()).toBeVisible();
    await expect(page.getByText(LLM_STUB_REPLY).first()).toBeVisible({ timeout: 30_000 });
    // What the model was handed with the message is not the person's words.
    await expect(page.getByText('She asked twice and needs it before noon.')).toHaveCount(0);
  } finally {
    await page.request.patch('/api/preferences', { data: { chatModel: { modelId: null } } });
    await removeModel(page.request, modelId);
  }
});

test('a chat started from Home has the tools and the model picked there', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    await page.route('**/api/briefing', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: BRIEFING }) : route.fallback()
    );
    // A phone: the row under the box fits it, with Tools in the + menu as in a chat.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await hydrated(page);
    const main = page.getByRole('main');
    await openToolsDialog(page, async () => {
      await main.getByRole('button', { name: 'Files, tools, prompts and voice' }).click();
      await main.getByRole('menuitem', { name: /^Tools/ }).click();
    });
    const dialog = page.getByRole('dialog', { name: 'Tools' });
    await dialog.getByRole('checkbox', { name: /Renkei logs/ }).click();
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/home-tools.png`,
    });
    await dialog.getByRole('button', { name: 'Done' }).click();
    await main.getByRole('button', { name: 'Model', exact: true }).click();
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/home-model.png`,
    });
    await page.getByRole('menuitem', { name: /^Model/ }).click();
    await page.getByRole('menuitemradio', { name: new RegExp(tag) }).click();
    await page.keyboard.press('Escape');
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(sideways).toBeLessThanOrEqual(0);

    await main.getByRole('textbox', { name: 'Message' }).fill('Anything odd in the logs?');
    await reviewShot(page, { path: `test-results/screens/${testInfo.project.name}/home-box.png` });
    const created = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith('/api/chat/chats')
    );
    await main.getByRole('button', { name: 'Send' }).click();
    const asked = (await created).postDataJSON();
    expect(asked.llmModelId).toBe(modelId);
    expect(asked.toolConfig.connectors.length).toBeGreaterThan(0);

    // The chat it opens runs with them.
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('button', { name: 'Model', exact: true })).toContainText(tag);
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('a message from Home takes a file, a library prompt and a bot with it', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const bot = `Scout ${tag}`;
    const agentId = await createAgent(page.request, {
      name: bot,
      instructions: 'Answer in one line.',
      llmModelId: modelId,
    });
    const library = await page.request.post('/api/chat/prompt-libraries', {
      data: { name: `Mine ${tag}`, scope: 'any' },
    });
    const { libraryId } = await library.json();
    const added = await page.request.post(`/api/chat/prompt-libraries/${libraryId}/prompts`, {
      data: { title: `Sum up ${tag}`, body: 'Sum this up in three lines.' },
    });
    expect(added.ok(), await added.text()).toBe(true);
    await page.route('**/api/briefing', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: BRIEFING }) : route.fallback()
    );
    await page.goto('/');
    await hydrated(page);
    const main = page.getByRole('main');
    const box = main.getByRole('textbox', { name: 'Message' });

    // The first file makes the chat it is kept in.
    const created = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && response.url().endsWith('/api/chat/chats')
    );
    const choosing = page.waitForEvent('filechooser');
    await main.getByRole('button', { name: 'Attach a file' }).click();
    await (
      await choosing
    ).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Ship it.\n') });
    const { chatId } = await (await created).json();
    await expect(main.getByText('notes.txt')).toBeVisible();

    await main.getByRole('button', { name: 'Insert a prompt' }).click();
    // There is no conversation to compact yet.
    await expect(page.getByText('Compact this conversation')).toHaveCount(0);
    await page.getByRole('option', { name: new RegExp(`Sum up ${tag}`) }).click();
    await expect(box).toHaveValue('Sum this up in three lines.');

    await main.getByRole('button', { name: 'Ask a bot' }).click();
    await page.getByRole('option', { name: new RegExp(bot) }).click();
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/home-composer.png`,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/home-composer-phone.png`,
    });
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(sideways).toBeLessThanOrEqual(0);

    const turn = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith(`/${chatId}/turns`)
    );
    await main.getByRole('button', { name: 'Send', exact: true }).click();
    const sent = (await turn).postDataJSON();
    expect(sent).toMatchObject({ agentId, briefing: true });
    expect(sent.text).toContain('Sum this up in three lines.');
    expect(sent.attachmentIds).toHaveLength(1);
    await expect(page).toHaveURL(new RegExp(`/chat/${chatId}$`));
    await expect(page.getByRole('main').getByText('notes.txt').first()).toBeVisible();
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('a file attached on Home and never sent does not leave a chat behind', async ({
  page,
  person: _person,
}) => {
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: BRIEFING }) : route.fallback()
  );
  await page.goto('/');
  await hydrated(page);
  const main = page.getByRole('main');
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().endsWith('/api/chat/chats')
  );
  const choosing = page.waitForEvent('filechooser');
  await main.getByRole('button', { name: 'Attach a file' }).click();
  await (
    await choosing
  ).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Ship it.\n') });
  const { chatId } = await (await created).json();
  await expect(main.getByText('notes.txt')).toBeVisible();

  const deleted = page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      response.url().endsWith(`/api/chat/chats/${chatId}`)
  );
  await page.getByRole('link', { name: 'Projects', exact: true }).first().click();
  expect((await deleted).ok()).toBe(true);
});

test('on a phone the suggestions wait until the person is in the chat box', async ({
  page,
  person: _person,
}) => {
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: BRIEFING }) : route.fallback()
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await hydrated(page);
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Reply to Grace about the budget' })
  ).toBeVisible();

  // Until the box is pressed into, the screen is the briefing's.
  const suggestion = main.getByRole('button', { name: 'Draft my reply to Grace' });
  await expect(suggestion).toBeHidden();
  const box = main.getByRole('textbox', { name: 'Message' });
  await box.click();
  await expect(suggestion).toBeVisible();

  // Leaving the box for the page takes them away again; back in, they are back.
  await main.getByRole('heading', { name: 'Waiting on you' }).click();
  await expect(box).not.toBeFocused();
  await expect(suggestion).toBeHidden();
  await box.click();
  await expect(suggestion).toBeVisible();

  // Pressed, it goes into the box, and the box is still where the person writes.
  await suggestion.click();
  await expect(box).toHaveValue('Draft my reply to Grace');
  await expect(box).toBeFocused();
  await expect(suggestion).toHaveCount(0);
});

test('the briefing is one column on a phone, two on a desktop, three given the room', async ({
  page,
  person: _person,
}, testInfo) => {
  const finished = {
    id: randomUUID(),
    title: 'Call Alan',
    detail: null,
    doneAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const figures = [
    ...BRIEFING.document.figures,
    { label: 'Open work items', total: 7, part: null, partLabel: null },
  ];
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: { ...BRIEFING, document: { ...BRIEFING.document, figures }, done: [finished] },
        })
      : route.fallback()
  );
  await page.goto('/');
  await hydrated(page);
  const main = page.getByRole('main');
  const boxOf = async (name: string) => {
    const box = await main.getByRole('region', { name, exact: true }).boundingBox();
    if (!box) throw new Error(`${name} is not drawn`);
    return box;
  };
  const picture = (name: string) =>
    reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/home-layout-${name}.png`,
    });

  // Who the person waits on, their day and the counts are the right one of two.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(main.getByRole('heading', { name: 'Good to know' })).toBeVisible();
  const mine = await boxOf('Waiting on you');
  const known = await boxOf('Good to know');
  const others = await boxOf('You are waiting on');
  expect(known.x).toBe(mine.x);
  expect(known.y).toBeGreaterThan(mine.y);
  expect(others.x).toBeGreaterThan(mine.x + mine.width);
  expect((await boxOf('Your day')).x).toBe(others.x);
  expect((await boxOf('New email')).y).toBeGreaterThan((await boxOf('Open work items')).y);
  await picture('two');

  // With the room there are three, and the calendar's ends where the page does.
  await page.setViewportSize({ width: 1920, height: 1080 });
  // The columns are drawn afresh: a section can be gone for the moment it is measured in.
  await expect(async () => {
    expect((await boxOf('Your day')).x).toBeGreaterThan((await boxOf('You are waiting on')).x);
  }).toPass({ timeout: 10_000 });
  const middle = await boxOf('You are waiting on');
  const day = await boxOf('Your day');
  expect(day.x).toBeGreaterThan(middle.x + middle.width);
  expect(day.x + day.width).toBeGreaterThan(1920 - 40);
  await picture('three');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(async () => {
    expect((await boxOf('Your day')).x).toBe((await boxOf('Waiting on you')).x);
  }).toPass({ timeout: 10_000 });
  const tops: number[] = [];
  for (const name of [
    'Waiting on you',
    'You are waiting on',
    'Your day',
    'Open work items',
    'New email',
    'Good to know',
  ]) {
    tops.push((await boxOf(name)).y);
  }
  expect(tops).toEqual([...tops].sort((one, other) => one - other));
});

test('within the hour of the last briefing Home does not offer another', async ({
  page,
  person: _person,
}) => {
  const hourUp = new Date(Date.now() + 40 * 60_000).toISOString();
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { ...BRIEFING, refreshAt: hourUp } })
      : route.fallback()
  );
  await page.goto('/');
  await hydrated(page);
  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: 'Reply to Grace about the budget' })
  ).toBeVisible();
  await expect(main.getByRole('button', { name: 'Update my briefing now' })).toHaveCount(0);
});

test('before a first briefing Home says one is on its way, and fits a phone', async ({
  page,
  person: _person,
}) => {
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: NONE_YET }) : route.fallback()
  );
  await page.goto('/');
  const main = page.getByRole('main');
  await expect(main.getByText('Your first briefing is on its way.')).toBeVisible();
  await expect(main.getByRole('button', { name: 'Write it now' })).toBeVisible();
  // Nothing is suggested, so nothing is said about it.
  await expect(main.getByText('Nothing suggested yet.')).toHaveCount(0);
  await expect(main.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Send' })).toBeDisabled();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(main.getByRole('textbox', { name: 'Message' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('with nothing connected Home points at Connectors, and the way there works', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { ...NONE_YET, connect: true } })
      : route.fallback()
  );
  await page.goto('/');
  await hydrated(page);
  const main = page.getByRole('main');
  await expect(
    main.getByText('Connect your mail and calendar and your first briefing is written for you.')
  ).toBeVisible();
  // Not a briefing on its way, and nothing to write by hand.
  await expect(main.getByText('Your first briefing is on its way.')).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Write it now' })).toHaveCount(0);
  await expect(main.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await reviewShot(page, { path: `test-results/home-connect-${testInfo.project.name}.png` });
  if (SCREENS) {
    await page.setViewportSize({ width: 390, height: 844 });
    await reviewShot(page, {
      path: `test-results/home-connect-phone-${testInfo.project.name}.png`,
    });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  await main.getByRole('link', { name: 'Connect something' }).click();
  // Connectors is told where to bring them back to.
  await expect(page).toHaveURL(/\/connectors\?back=%2F$/);
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
});

test('connecting from Home comes back to Home, told it worked', async ({
  page,
  person: _person,
}) => {
  await registerConnector(
    page.request,
    'microsoft',
    {
      clientId: 'e2e-microsoft-client',
      clientSecret: 'e2e-microsoft-secret',
      directoryTenantId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    },
    ['directoryTenantId']
  );
  await page.goto('/');
  await hydrated(page);
  // A fresh person, with Outlook on offer and nothing connected.
  await page.getByRole('main').getByRole('link', { name: 'Connect something' }).click();
  await expect(page).toHaveURL(/\/connectors\?back=%2F$/);
  await hydrated(page);
  await page.getByRole('main').getByRole('button', { name: 'Connect Outlook' }).click();

  // The fake consent answers at once; the callback goes back to Home.
  await page.waitForURL((url) => url.pathname === '/', { timeout: 30_000 });
  await expect(page.getByText('Microsoft 365 is connected.')).toBeVisible();
  // Said once: the note is off the address, and Home no longer points at Connectors.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('main').getByText('Connect your mail and calendar')).toHaveCount(0);
});

test('a briefing read with nothing of the person’s own says what connecting would add', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { ...BRIEFING, connect: true } })
      : route.fallback()
  );
  await page.goto('/');
  const main = page.getByRole('main');
  await expect(
    main.getByText('Connect your mail and calendar and your briefing can include them.')
  ).toBeVisible();
  await expect(
    main.getByRole('heading', { name: 'Reply to Grace about the budget' })
  ).toBeVisible();
  await expect(main.getByRole('link', { name: 'Connect something' })).toBeVisible();
  await reviewShot(page, { path: `test-results/home-connect-note-${testInfo.project.name}.png` });
});

test('with the briefing turned off Home is the chat box', async ({ page, person: _person }) => {
  const off = await page.request.patch('/api/preferences', {
    data: { briefing: { enabled: false } },
  });
  expect(off.status()).toBe(200);

  await page.goto('/');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'What can I help with?' })).toBeVisible();
  await expect(main.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(main.getByText('Your first briefing')).toHaveCount(0);
});

test('Preferences › Briefing saves the times and what it reads', async ({
  page,
  person: _person,
}) => {
  await page.goto('/preferences/briefing');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByLabel('First').fill('06:15');
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && response.url().endsWith('/api/preferences')
  );
  await main.getByRole('button', { name: 'Save' }).click();
  expect((await saved).request().postDataJSON()).toMatchObject({
    briefing: { enabled: true, morningAt: 375, afternoonAt: 780, weekdaysOnly: true },
  });
  await expect(main.getByText('Saved.')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('main').getByLabel('First')).toHaveValue('06:15');
});

test('what a briefing looks for starts as the standard words and is kept as the person edits it', async ({
  page,
  person: _person,
}, testInfo) => {
  await connectJira(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/preferences/briefing');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByText('What to look for', { exact: true }).first().click();
  const box = main.getByRole('textbox', { name: 'What to look for in Jira', exact: true });
  await expect(box).not.toHaveValue('');
  const standard = await box.inputValue();
  await box.fill(`${standard} Leave out the bugs.`);
  await reviewShot(page, {
    path: `test-results/screens/${testInfo.project.name}/briefing-words.png`,
  });
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && response.url().endsWith('/api/preferences')
  );
  await main.getByRole('button', { name: 'Save' }).click();
  expect((await saved).request().postDataJSON()).toMatchObject({
    briefing: { lookFor: { jira: `${standard} Leave out the bugs.` } },
  });
  await expect(main.getByText('Saved.')).toBeVisible();

  await page.reload();
  await hydrated(page);
  await main.getByText('What to look for (your words)').click();
  await expect(box).toHaveValue(`${standard} Leave out the bugs.`);
  await main.getByRole('button', { name: 'Put the standard words back' }).click();
  await expect(box).toHaveValue(standard);
});

test('a time zone chosen in Preferences is the one Home goes by', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.goto('/preferences/time-zone');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByLabel('Time zone', { exact: true }).selectOption('Asia/Tokyo');
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && response.url().endsWith('/api/preferences')
  );
  await main.getByRole('button', { name: 'Save' }).click();
  expect((await saved).request().postDataJSON()).toEqual({ account: { timeZone: 'Asia/Tokyo' } });
  await expect(main.getByText('Saved.')).toBeVisible();
  await reviewShot(page, { path: `test-results/time-zone-${testInfo.project.name}.png` });

  // The browser is in UTC; Home reads the choice and leaves it alone.
  const read = page.waitForResponse(
    (response) => response.request().method() === 'GET' && response.url().endsWith('/api/briefing')
  );
  await page.goto('/');
  expect(await (await read).json()).toMatchObject({
    timeZone: 'Asia/Tokyo',
    followsBrowser: false,
  });

  await page.goto('/preferences/briefing');
  await expect(page.getByRole('main').getByText('Times are in Asia/Tokyo.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/preferences/time-zone');
  await expect(page.getByLabel('Time zone', { exact: true })).toHaveValue('Asia/Tokyo');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('something done is crossed off, leaves with the redraft, and can be put back', async ({
  page,
  person: _person,
}, testInfo) => {
  // The page's own calls reach the real route; what the worker would write is answered here.
  let briefing = BRIEFING;
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: briefing }) : route.fallback()
  );
  await page.goto('/');
  await hydrated(page);
  const main = page.getByRole('main');
  const lead = { title: BRIEFING.document.lead.title, detail: BRIEFING.document.lead.why };

  const saving = page.waitForResponse((response) => response.url().endsWith('/api/briefing/done'));
  await main.getByRole('button', { name: `Mark “${lead.title}” done` }).click();
  const saved = await saving;
  expect(saved.status()).toBe(201);
  expect(saved.request().postDataJSON()).toEqual(lead);
  await expect(main.getByRole('button', { name: `Undo done: “${lead.title}”` })).toBeEnabled();
  await reviewShot(page, { path: `test-results/home-done-${testInfo.project.name}.png` });

  const { id } = await saved.json();
  const entry = { id, ...lead, doneAt: new Date().toISOString() };
  briefing = {
    ...BRIEFING,
    document: {
      ...BRIEFING.document,
      lead: {
        title: 'Review the release notes',
        why: 'They were asked for yesterday.',
        url: null,
        actions: [],
      },
      waitingOnYou: [],
      doneIds: [id],
    },
    done: [entry],
  };
  await expect(main.getByRole('heading', { name: 'Review the release notes' })).toBeVisible();
  await main.getByText('Done (1)').click();
  await reviewShot(page, { path: `test-results/home-redrafted-${testInfo.project.name}.png` });

  const back = page.waitForResponse((response) => response.url().endsWith(`/done/${id}`));
  await main.getByRole('button', { name: `Put back “${lead.title}”` }).click();
  expect((await back).status()).toBe(200);
  await expect(main.getByText('Done (1)')).toHaveCount(0);
});

test('following up puts an action in the chat box to be finished, on a phone too', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.route('**/api/briefing', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: BRIEFING }) : route.fallback()
  );
  await page.goto('/');
  await hydrated(page);
  const main = page.getByRole('main');
  const box = main.getByRole('textbox', { name: 'Message' });
  const followUp = main.getByRole('button', { name: 'Follow up on “Review the release notes”' });

  await followUp.click();
  await reviewShot(page, { path: `test-results/home-follow-up-${testInfo.project.name}.png` });
  await main.getByRole('menuitem', { name: 'Summarize the release notes' }).click();
  await expect(box).toHaveValue('About “Review the release notes”: Summarize the release notes');
  await expect(box).toBeFocused();
  await reviewShot(page, { path: `test-results/home-followed-up-${testInfo.project.name}.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  await followUp.click();
  const menu = main.getByRole('menu');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await reviewShot(page, {
    path: `test-results/home-follow-up-phone-${testInfo.project.name}.png`,
  });
  await main.getByRole('menuitem', { name: 'Something else…' }).click();
  await expect(box).toHaveValue('About “Review the release notes”: ');
  // Nothing is asked for yet; what they add is said after it.
  await expect(main.getByRole('button', { name: 'Send' })).toBeDisabled();
  await page.keyboard.type('ask Sam to do it');
  await expect(box).toHaveValue('About “Review the release notes”: ask Sam to do it');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test.describe('in Tokyo, keeping Los Angeles time', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });

  test('Home says whose times it shows and what time it is where they are', async ({
    page,
    person: _person,
  }, testInfo) => {
    await page.route('**/api/briefing', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            json: {
              ...BRIEFING,
              document: { ...BRIEFING.document, timeZone: 'America/Los_Angeles' },
              timeZone: 'America/Los_Angeles',
              followsBrowser: false,
            },
          })
        : route.fallback()
    );
    // Where they are is saved, for what runs while no browser is open.
    const seen = page.waitForRequest(
      (request) => request.method() === 'PATCH' && request.url().endsWith('/api/preferences')
    );
    await page.goto('/');
    expect((await seen).postDataJSON()).toEqual({ briefing: { timeZone: 'Asia/Tokyo' } });
    const main = page.getByRole('main');
    await expect(
      main.getByText(/^Times here are Los Angeles time\. Where you are it is/)
    ).toBeVisible();
    await expect(main.getByRole('link', { name: 'Change time zone' })).toBeVisible();
    await reviewShot(page, { path: `test-results/home-away-${testInfo.project.name}.png` });
  });
});
