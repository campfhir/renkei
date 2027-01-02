/**
 * Organization → Organization accounts: an admin adds a service account
 * for Jira, says who can use it and the most a bot can do through it,
 * signs the service account in, changes it and removes it. What the
 * dialog allows is accounts.model.test.ts's and who may use an account
 * is lib/organization-accounts/rules.test.ts's; this is the path end to
 * end — the page on the real server, the sign-in through the
 * organization's Jira app and back, and the page on a phone.
 *
 * The second test is what the account is for: a colleague who has not
 * connected Jira asks their chat for a comment, and the bot prepares it
 * through the organization's account — until the admin makes the account
 * read only, and the same ask is offered nothing that changes anything.
 *
 * The third is SharePoint's, which rides the one Microsoft sign-in with
 * Outlook: the service account signs in for SharePoint alone and no more
 * of it than the ceiling, a colleague with no Microsoft of their own finds
 * a site through it, and a new ceiling signs it out until it is signed in
 * again with what that ceiling allows.
 *
 * Accounts are organization-wide: each carries the test's own tag and is
 * removed again.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createChat, send } from './support/chat';
import { fakeConsentRequest, registerJira, registerMicrosoft } from './support/connectors';
import { createPerson, signIn } from './support/person';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted } from './support/stub-model';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('an admin adds an organization account, signs it in, and removes it @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const name = `Robot ${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await registerJira(page.request);

  await page.goto('/admin/organization-accounts');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Organization accounts' })).toBeVisible();
  await hydrated(page);

  await main.getByRole('button', { name: 'Add an account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  // Open to everyone who holds the built-in User role.
  const roles = dialog.getByRole('combobox', { name: 'Roles' });
  await roles.fill('User');
  await dialog.getByRole('checkbox', { name: 'User', exact: true }).click();
  // The open list lies over the buttons under it.
  await roles.press('Escape');
  const created = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/admin/organization-accounts') &&
      response.request().method() === 'POST'
  );
  await dialog.getByRole('button', { name: 'Add account' }).click();
  expect((await created).ok()).toBe(true);
  await expect(dialog).toBeHidden();

  const row = main.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('Not signed in yet');
  await expect(row).toContainText('Read only');
  await expect(row).toContainText('everyone with User');

  try {
    // The sign-in goes out through the organization's Jira app and comes
    // back here, the account now the service account's.
    await row.getByRole('link', { name: `Sign in for ${name}` }).click();
    await page.waitForURL(/\/admin\/organization-accounts$/, { timeout: 60_000 });
    await expect(row).toContainText('Signed in as');
    await hydrated(page);

    await row.getByRole('button', { name: `Change ${name}` }).click();
    await dialog.getByLabel('May make changes').check();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText('May make changes');

    // On a phone the row's presses wrap under its name; nothing runs off the page.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row.getByRole('button', { name: `Remove ${name}` })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  } finally {
    await row.getByRole('button', { name: `Remove ${name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(row).toHaveCount(0);
  }
});

test('a colleague with no Jira of their own works through the account, up to its ceiling', async ({
  page,
  browser,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await registerJira(page.request);
  const colleague = await createPerson(request);
  const modelId = await addStubModel(page.request, tag);

  // The admin adds the account for the colleague alone and signs it in.
  const created = await page.request.post('/api/admin/organization-accounts', {
    data: {
      product: 'jira',
      name: `Robot ${tag}`,
      ceiling: 'write',
      subjects: [colleague.subject],
      roleIds: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const accountId: unknown = (await created.json()).account?.id;
  expect(typeof accountId).toBe('string');

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    await page.goto(`/api/admin/organization-accounts/${accountId}/authorize`);
    await page.waitForURL(/\/admin\/organization-accounts$/, { timeout: 60_000 });

    await signIn(context, colleague);
    const theirs = await context.newPage();
    /** The colleague asks a new chat for a comment; the reply, as text. */
    const ask = async (): Promise<string> => {
      const chatId = await createChat(theirs.request, {
        llmModelId: modelId,
        toolConfig: { connectors: ['jira'] },
      });
      const view = await send(
        theirs.request,
        chatId,
        scripted('Tell PROJ-12 it looks good.', [
          {
            text: 'Here is a preview.',
            tools: [
              {
                name: 'jira_add_comment_preview',
                input: { issueKey: 'PROJ-12', comment: 'Looks good to me.' },
              },
            ],
          },
          { text: 'Waiting on your decision.' },
        ]),
        modelId,
        { allow: true, timeout: 120_000 }
      );
      return JSON.stringify(view.messages);
    };

    // May make changes: the comment is prepared, on the organization's account.
    expect(await ask()).toContain('previewId');

    // Read only: the same ask is offered nothing that changes anything.
    const narrowed = await page.request.patch(`/api/admin/organization-accounts/${accountId}`, {
      data: { ceiling: 'read' },
    });
    expect(narrowed.ok(), await narrowed.text()).toBe(true);
    expect(await ask()).not.toContain('previewId');
  } finally {
    await context.close();
    await page.request.delete(`/api/admin/organization-accounts/${accountId}`);
    await removeModel(page.request, modelId);
  }
});

test('a colleague with no Microsoft of their own reaches SharePoint through the account, and its sign-in follows the ceiling', async ({
  page,
  browser,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(240_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await registerMicrosoft(page.request);
  const colleague = await createPerson(request);
  const modelId = await addStubModel(page.request, tag);

  const created = await page.request.post('/api/admin/organization-accounts', {
    data: {
      product: 'sharepoint',
      name: `Intranet ${tag}`,
      ceiling: 'read',
      subjects: [colleague.subject],
      roleIds: [],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const accountId: unknown = (await created.json()).account?.id;
  expect(typeof accountId).toBe('string');
  const authorize = `/api/admin/organization-accounts/${String(accountId)}/authorize`;

  /** The scopes the sign-in asks Microsoft for, from the fake consent's record of it. */
  const asked = async (): Promise<string[]> => {
    const consent = await page.request.get(authorize, { maxRedirects: 0 });
    const location = consent.headers().location ?? '';
    return (
      fakeConsentRequest(new URL(location, page.url()).toString()).searchParams.get('scope') ?? ''
    )
      .split(' ')
      .filter(
        (scope) => scope.startsWith('Sites.') || /^(Mail|Files|Calendars|Chat)\./.test(scope)
      );
  };

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    await page.goto('/admin/organization-accounts');
    // Read only: SharePoint's reading scope alone — no mail, no files, no writing.
    expect(await asked()).toEqual(['Sites.Read.All']);
    await page.goto(authorize);
    await page.waitForURL(/\/admin\/organization-accounts$/, { timeout: 60_000 });

    await signIn(context, colleague);
    const theirs = await context.newPage();
    /** The colleague asks a new chat with SharePoint; the reply, as text. */
    const ask = async (
      text: string,
      tool: { name: string; input: Record<string, unknown> }
    ): Promise<string> => {
      const chatId = await createChat(theirs.request, {
        llmModelId: modelId,
        toolConfig: { connectors: ['sharepoint'] },
      });
      const view = await send(
        theirs.request,
        chatId,
        scripted(text, [{ text: 'Looking.', tools: [tool] }, { text: 'Done.' }]),
        modelId,
        { allow: true, timeout: 120_000 }
      );
      return JSON.stringify(view.messages);
    };
    const findSites = { name: 'sharepoint_find_sites', input: { query: 'Intranet' } };
    const newFolder = {
      name: 'sharepoint_create_folder_preview',
      input: { site: 'contoso.sharepoint.com,site-1,web-1', name: 'Minutes' },
    };

    // The search goes out on the organization's account and finds the site.
    expect(await ask('Find the intranet site.', findSites)).toContain(
      'https://contoso.sharepoint.com/sites/intranet'
    );
    // Read only: nothing that changes anything is offered.
    expect(await ask('Make a Minutes folder there.', newFolder)).not.toContain('previewId');

    // A new ceiling signs the service account out: its sign-in carried the old one.
    const widened = await page.request.patch(
      `/api/admin/organization-accounts/${String(accountId)}`,
      { data: { ceiling: 'write' } }
    );
    expect(widened.ok(), await widened.text()).toBe(true);
    expect((await widened.json()).account?.connectedAs).toBeNull();

    // Signed in again, for writing too; the folder can be prepared.
    expect(await asked()).toEqual(['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All']);
    await page.goto(authorize);
    await page.waitForURL(/\/admin\/organization-accounts$/, { timeout: 60_000 });
    expect(await ask('Make a Minutes folder there.', newFolder)).toContain('previewId');
  } finally {
    await context.close();
    await page.request.delete(`/api/admin/organization-accounts/${String(accountId)}`);
    await removeModel(page.request, modelId);
  }
});
