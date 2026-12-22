/**
 * Watching a pull request, end to end: a chat in a code space
 * subscribes to a pull request's pipeline (code_pr_subscribe, called by
 * the scripted stand-in model), and from then on the indicator above the
 * message box says so — a pill with the count, and a row that names the
 * pull request, what is watched and when the watch ends. Stop watching
 * ends it, the row and the pill go, and the server agrees. A turn the
 * server starts while the page is open — as what arrives on the pull
 * request does — does not refuse the person's next message: it waits
 * behind that turn and goes out when it ends. Then the setting behind the automatic watch: Preferences › Code spaces saves
 * "Fix a failing pipeline" and shows it again after a reload.
 *
 * And past the merge: a chat asked to watch the pipeline of a pull
 * request that is already merged is not refused and does not sleep — the
 * watch is of the pipeline the merge started, and its row says which
 * branch that runs on.
 *
 * Bitbucket is the sandbox stub's (`acme/pipeline-demo-watched-*` starts
 * with pull request #1 open and its pipeline running;
 * `acme/pipeline-demo-watched-merged-*` with it merged into main).
 *
 * The rules — what the pill counts, what a row says, one press at a
 * time, a refused stop — are background-activity.model.test.ts's; which
 * box can be changed and what Save sends, code-watch-form.model.test.ts's;
 * what a refused Send becomes and when the page looks for a woken turn,
 * chat-thread.model.test.ts's; when a watch is refused, ends, runs out or goes on past a merge,
 * lib/code/pr-tools.test.ts's and pr-expiry.test.ts's; what the merge's pipeline wakes the chat
 * with, the worker's handlers/pr-pipeline-events.test.ts's and pr-wake-note.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { releaseStub, removeModel, scripted, toolStep } from './support/stub-model';
import { askAndWait, createChat, createCodeSpace, setUpCode } from './support/code-host';
import { settled } from './support/chat';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

// The stand-in model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a chat watching a pull request says so above the message box, and Stop watching ends it', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  // A checkout is cloned by the chat's first turn, whatever serves the page.
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const repo = `acme/pipeline-demo-watched-${tag}`;
  const model = await setUpCode(page, request, tag);
  const hold = `pr-watch-${tag}`;
  try {
    const spaceId = await createCodeSpace(page.request, {
      name: `Watched ${tag}`,
      repository: repo,
      branch: 'main',
    });
    const chatId = await createChat(page.request, {
      spaceId,
      title: `Cap the retries ${tag}`,
      llmModelId: model,
    });
    await askAndWait(page.request, chatId, {
      text: scripted('Keep an eye on pull request 1.', [
        toolStep('code_pr_subscribe', { number: 1, watch: ['pipelines'] }),
      ]),
      llmModelId: model,
    });

    const main = page.getByRole('main');
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);

    // ── The pill: one pull request watched ──
    const pill = main.locator('[data-background-pill]').filter({ visible: true });
    await expect(pill).toBeVisible();
    await expect(pill.locator('[data-background-watches]')).toHaveText('1');
    await expect(pill).toHaveAccessibleName(/watching 1 pull request/);

    // ── Its details: which pull request, what is watched, its branch ──
    await pill.click();
    const row = main.locator('[data-background-watch="1"]');
    await expect(row).toContainText('PR #1');
    await expect(row).toContainText('pipeline · develop');
    await reviewShot(page, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        'pr-watch-panel.png'
      ),
    });

    // ── Stop watching: the request goes out, the row and the pill go ──
    const stopped = page.waitForResponse(
      (r) => r.url().includes(`/api/chat/chats/${chatId}/background/watches/`) && r.ok()
    );
    await row.getByRole('button', { name: 'Stop watching' }).click();
    expect(await (await stopped).json()).toEqual({ ok: true, stopped: true });
    await expect(row).toHaveCount(0);
    await expect(pill).toHaveCount(0);
    const background: unknown = await (
      await page.request.get(`/api/chat/chats/${chatId}/background`)
    ).json();
    expect(background).toMatchObject({ watches: [] });
    // The chat is told, and answers: a note saying who stopped it, then a reply.
    await expect(
      main.getByText('The person stopped this chat watching pull request #1')
    ).toBeVisible();
    const told = await settled(page.request, chatId);
    expect(told.messages.at(-1)?.role).toBe('assistant');

    // ── At phone width the pill fits (a watch again, from the chat) ──
    await askAndWait(page.request, chatId, {
      text: scripted('Watch it again.', [
        toolStep('code_pr_subscribe', { number: 1, watch: ['pipelines'] }),
      ]),
      llmModelId: model,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await hydrated(page);
    await expect(pill.locator('[data-background-watches]')).toHaveText('1');
    await pill.click();
    await expect(main.locator('[data-background-watch="1"]')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press('Escape');

    // ── A turn the page did not start is running (the chat was woken): a
    //    message sent now waits behind it instead of being refused ──
    const woken = await page.request.post(`/api/chat/chats/${chatId}/turns`, {
      data: {
        text: scripted('The pipeline finished.', [{ text: 'It passed.', until: hold }]),
        llmModelId: model,
      },
    });
    expect(woken.ok(), await woken.text()).toBe(true);
    const box = main.getByRole('textbox', { name: 'Message' });
    await box.fill('Why would the two differ?');
    await box.press('Enter');
    await expect(
      main.getByRole('button', { name: 'Remove "Why would the two differ?" from the queue' })
    ).toBeVisible();
    await expect(main.getByText('A reply is already in progress.')).toHaveCount(0);
    await releaseStub(page.request, hold);
    // The woken turn's reply is drawn, then the held message goes out and is answered.
    await expect(main.getByText('It passed.')).toBeVisible({ timeout: 30_000 });
    // Read back as the page reads it: a model's turn, slow whatever serves it.
    await expect
      .poll(
        async () => {
          const view = await settled(page.request, chatId);
          const asked = view.messages.findIndex((message) =>
            JSON.stringify(message.blocks).includes('Why would the two differ?')
          );
          return asked >= 0 && view.messages.at(-1)?.role === 'assistant' && view.chat.queue.length;
        },
        { timeout: 30_000 }
      )
      .toBe(0);

    // ── The setting: watching is on, fixing is off, and a change is kept ──
    await page.goto('/preferences/code');
    await hydrated(page);
    const section = main.getByRole('region', { name: 'Pull requests' });
    const watch = section.getByRole('checkbox', { name: /Watch the pipeline/ });
    const fix = section.getByRole('checkbox', { name: /Fix a failing pipeline/ });
    await expect(watch).toBeChecked();
    await expect(fix).not.toBeChecked();
    await fix.check();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/preferences') && r.request().method() === 'PATCH'
    );
    await section.getByRole('button', { name: 'Save' }).click();
    expect((await saved).request().postDataJSON()).toEqual({
      codeWatch: { watchPipelines: true, fixFailures: true },
    });
    await expect(section.getByText('Saved.')).toBeVisible();
    await page.reload();
    await hydrated(page);
    await expect(fix).toBeChecked();
  } finally {
    await releaseStub(page.request, hold).catch(() => {});
    await removeModel(page.request, model);
  }
});

test('a chat asked to watch a merged pull request watches the pipeline its merge started', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  // A checkout is cloned by the chat's first turn, whatever serves the page.
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const model = await setUpCode(page, request, tag);
  try {
    const spaceId = await createCodeSpace(page.request, {
      name: `Merged ${tag}`,
      repository: `acme/pipeline-demo-watched-merged-${tag}`,
      branch: 'main',
    });
    const chatId = await createChat(page.request, {
      spaceId,
      title: `After the merge ${tag}`,
      llmModelId: model,
    });
    await askAndWait(page.request, chatId, {
      text: scripted('It is merged. Watch the deploy.', [
        toolStep('code_pr_subscribe', { number: 1, watch: ['pipelines'] }),
      ]),
      llmModelId: model,
    });
    // The tool took it: a merged pull request is not "nothing more to watch".
    const asked = await settled(page.request, chatId);
    expect(JSON.stringify(asked.messages)).toContain('which is merged into main');

    const main = page.getByRole('main');
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const pill = main.locator('[data-background-pill]').filter({ visible: true });
    await expect(pill.locator('[data-background-watches]')).toHaveText('1');
    // A watch, not a sleep.
    await expect(pill).toHaveAccessibleName(/watching 1 pull request/);
    await expect(pill).not.toHaveAccessibleName(/sleep/i);
    await pill.click();
    const row = main.locator('[data-background-watch="1"]');
    await expect(row).toContainText('PR #1');
    await expect(row).toContainText('merged · pipeline on main');
    await reviewShot(page, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        'pr-watch-after-merge.png'
      ),
    });
  } finally {
    await removeModel(page.request, model);
  }
});
