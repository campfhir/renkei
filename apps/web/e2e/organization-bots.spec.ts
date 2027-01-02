/**
 * A bot the organization owns. An admin makes one, says on its page who
 * it is open to, and a colleague on that list asks it: the task is the
 * colleague's, so the change it prepares waits on the colleague, not on
 * the admin, and the bot is in the colleague's list of bots. Somebody
 * not on the list never hears of it.
 *
 * Who is what to such a bot is lib/agents/organization-bots.test.ts's,
 * and what the "Open to" tab allows is open-to.model.test.ts's; this is
 * the path end to end: the bot made as the organization's, the tab on
 * the real server, a run on the organization's key, and the card where
 * it belongs.
 *
 * Bot names are unique across the organization: this one carries the
 * test's own tag and is removed again.
 */

import { randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { APP_BASE_URL } from './constants';
import { test, expect } from './fixtures';
import { feedItems, runAgent } from './support/agents';
import { createPerson, type Person } from './support/person';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, stubScript, toolStep } from './support/stub-model';

// Making a bot the organization's is an admin's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

/** The titles of the cards waiting on a person, read as that person. */
async function cardTitlesOf(request: APIRequestContext, person: Person): Promise<string[]> {
  const response = await request.get(`${APP_BASE_URL}/api/actionable-items?archived=1`, {
    headers: person.headers,
  });
  const body: unknown = await response.json();
  const items =
    typeof body === 'object' && body !== null && 'items' in body && Array.isArray(body.items)
      ? body.items
      : [];
  return items.flatMap((item: unknown) =>
    typeof item === 'object' && item !== null && 'title' in item && typeof item.title === 'string'
      ? [item.title]
      : []
  );
}

test('an admin opens the organization’s bot to a colleague, whose task and whose go-ahead it then is @smoke', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const name = `Service desk ${tag}`;
  const colleague = await createPerson(request);
  const stranger = await createPerson(request);
  const modelId = await addStubModel(page.request, tag);
  // A role of the test's own to open the bot to: roles are the organization's.
  const roleName = `Service desk ${tag}`;
  const madeRole = await page.request.post('/api/admin/roles', {
    data: { name: roleName, permissions: [] },
  });
  expect(madeRole.status(), await madeRole.text()).toBe(200);
  const roleId: string = (await madeRole.json()).role.id;
  let agentId: string | null = null;
  try {
    const created = await page.request.post('/api/agents', {
      data: {
        organization: true,
        name,
        enabled: true,
        llmModelId: modelId,
        tools: ['card_create'],
        triggers: [],
        instructions: [
          '## Goal',
          '',
          'Flag what the person asks about.',
          '',
          stubScript([
            toolStep('stage_actions', {
              summary: 'Wants to make a change.',
              actions: [
                {
                  tool: 'card_create',
                  args: { title: 'Follow up', summary: 'Asked through the service desk.' },
                  reason: 'The person asked for it.',
                },
              ],
            }),
          ]),
        ].join('\n'),
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    agentId = (await created.json()).agentId;

    // The admin's page of it says whose it is, and who it is open to: nobody yet.
    await page.goto(`/agents/${agentId}?tab=team`);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name })).toBeVisible();
    await expect(main).toContainText('the organization’s bot');
    await expect(main).toContainText('Nobody yet: only admins can ask it.');
    await hydrated(page);

    // Nobody but an admin can start it.
    const refused = await request.post(`${APP_BASE_URL}/api/agents/${agentId}/invoke`, {
      headers: colleague.headers,
      data: {},
    });
    expect(refused.status()).toBe(404);

    // A role on the page, then the colleague by name through the same route.
    await main.getByRole('combobox', { name: 'Roles' }).fill(roleName);
    await main.getByRole('checkbox', { name: roleName }).click();
    // The list sits over Save until it is closed.
    await main.getByRole('combobox', { name: 'Roles' }).press('Escape');
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/agents/${agentId}/audience`) &&
        response.request().method() === 'PUT'
    );
    await main.getByRole('button', { name: 'Save' }).click();
    expect((await saved).ok()).toBe(true);
    await expect(main).toContainText('Open to everyone with one role.');
    const opened = await page.request.put(`/api/agents/${agentId}/audience`, {
      data: { subjects: [colleague.subject], roleIds: [roleId] },
    });
    expect(opened.ok(), await opened.text()).toBe(true);

    // It is among the colleague's bots, and not the stranger's.
    const botsOf = async (person: Person): Promise<string> => {
      const response = await request.get(`${APP_BASE_URL}/agents`, { headers: person.headers });
      return response.text();
    };
    expect(await botsOf(colleague)).toContain(name);
    expect(await botsOf(stranger)).not.toContain(name);
    const strangers = await request.post(`${APP_BASE_URL}/api/agents/${agentId}/invoke`, {
      headers: stranger.headers,
      data: {},
    });
    expect(strangers.status()).toBe(404);

    // The colleague asks it. The change it prepares waits on the colleague.
    const started = await request.post(`${APP_BASE_URL}/api/agents/${agentId}/invoke`, {
      headers: colleague.headers,
      data: {},
    });
    expect(started.status(), await started.text()).toBe(202);
    const title = `${name} — wants to make a change`;
    await expect.poll(() => cardTitlesOf(request, colleague), { timeout: 60_000 }).toContain(title);
    expect((await feedItems(page.request)).map((item) => item.title)).not.toContain(title);

    // The admin asks it too: that task is the admin's own.
    await runAgent(page.request, agentId ?? '');
    await expect
      .poll(async () => (await feedItems(page.request)).map((item) => item.title), {
        timeout: 60_000,
      })
      .toContain(title);

    // On a phone the tab still fits.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/agents/${agentId}?tab=team`);
    await expect(page.getByRole('main')).toContainText(
      'Open to 1 person and everyone with one role.'
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    if (agentId) await page.request.delete(`/api/agents/${agentId}`);
    await page.request.delete(`/api/admin/roles/${roleId}`);
    await removeModel(page.request, modelId);
  }
});

test('the organization’s bot is offered a schedule to start on, and nothing that happens to a person', async ({
  page,
  person: _person,
}) => {
  // Which bot is offered what is agent-builder.model.test.ts's; this is
  // the builder an admin opens, on the real server, showing it.
  await page.goto('/agents/new/full?organization=1');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Add a watch' }).click();
  await expect(page.getByRole('button', { name: 'On a schedule' })).toBeVisible();
  await expect(page.getByText('When something happens')).toHaveCount(0);
});
