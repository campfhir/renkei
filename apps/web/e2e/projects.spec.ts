/**
 * Projects on the real server — what only a browser shows: the Projects
 * door in the menu, starting a project through its form (the request out,
 * the project's own page back), the plan changed in place and still
 * there after a reload, the People tab, a stakeholder's read-only view of
 * the same project, and the plan at phone width.
 *
 * The rules are the model tests': what Create sends and when it is on
 * (new-project.model.test.ts), what each role is offered and what a form
 * sends (project-screen.model.test.ts), what a role may change
 * (lib/projects/roles.test.ts) and what is read off a plan
 * (lib/projects/plan.test.ts). The store's answers are its scenarios.
 *
 * A project is its people's own: nobody else sees it, so nothing here
 * needs cleaning up.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { APP_BASE_URL } from './constants';
import { createPerson, signIn } from './support/person';
import { hydrated } from './support/settle';

const PHONE = { width: 390, height: 844 };

test('a project is started from its form and opens on its own page @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  const name = `Portal ${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await page.goto('/');
  await hydrated(page);
  await page.getByRole('link', { name: 'Projects', exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/projects$/);
  const main = page.getByRole('main');
  await expect(main.getByText('You are not on a project yet.')).toBeVisible();

  await main.getByRole('link', { name: 'Start a project' }).click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  await hydrated(page);
  const create = main.getByRole('button', { name: 'Create project' });
  await expect(create).toBeDisabled();
  await main.getByLabel('What is it called?').fill(name);
  await main.getByLabel('What are you trying to get done?').fill('One place for new clients.');
  await main.getByLabel('When does it need to be done?').fill('2031-03-12');
  await expect(main.getByText('Mar 12, 2031')).toBeVisible();

  const sent = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/projects')
  );
  await create.click();
  expect((await sent).postDataJSON()).toMatchObject({
    name,
    goal: 'One place for new clients.',
    targetDate: '2031-03-12',
    milestones: [{ name: 'Charter approved' }, { name: 'Launch', dueDate: '2031-03-12' }],
  });

  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await expect(main.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(main.getByText('You run this project')).toBeVisible();
  await expect(
    main.getByText(/Still planning, aiming for .*Charter approved is next/)
  ).toBeVisible();

  // It is on the list, with what is next.
  await page.goto('/projects');
  const card = main.getByRole('link', { name: new RegExp(name) });
  await expect(card).toContainText('Next: Charter approved');
  await expect(card).toContainText('You run this');
});

test('the plan is changed in place and a stakeholder only reads it', async ({
  page,
  person,
  browser,
  request,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const stakeholder = await createPerson(request, { displayName: `Alan ${tag}` });
  const created = await page.request.post('/api/projects', {
    data: {
      name: `Move ${tag}`,
      members: [{ subject: stakeholder.subject, role: 'stakeholder', note: 'Sponsor' }],
      milestones: [{ name: 'Floor plan agreed', dueDate: '2031-01-11', deliverables: [] }],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();

  await page.goto(`/projects/${projectId}?tab=plan`);
  await hydrated(page);
  const main = page.getByRole('main');
  const milestone = main.getByRole('region', { name: 'Floor plan agreed' });
  await expect(milestone.getByText('No deliverables yet')).toBeVisible();

  // A deliverable, given to the person themselves.
  await milestone.getByRole('button', { name: /Add a deliverable/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a deliverable' });
  await dialog.getByLabel('Name').fill('Seating chart');
  await dialog.getByLabel('Who').selectOption(person.subject);
  await dialog.getByRole('button', { name: 'Add deliverable' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(milestone.getByRole('listitem', { name: 'Seating chart' })).toBeVisible();

  // Moved along in the row itself: the change goes out and the plan follows.
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && response.url().includes('/deliverables/')
  );
  await milestone.getByLabel('How far along Seating chart is').selectOption('done');
  expect((await saved).status()).toBe(200);
  await expect(milestone.getByText('1 of 1 deliverable done')).toBeVisible();

  await milestone.getByRole('button', { name: 'Mark done' }).click();
  await expect(milestone.getByRole('button', { name: 'Open again' })).toBeVisible();

  // Still so after a reload, and the header says the project is done.
  await page.reload();
  await expect(milestone.getByLabel('How far along Seating chart is')).toHaveValue('done');
  await expect(main.getByText('Done', { exact: true }).first()).toBeVisible();

  // People: the stakeholder is there, as what they were added as.
  await main.getByRole('link', { name: 'People', exact: true }).click();
  await expect(page).toHaveURL(/tab=people/);
  const stakeholders = main.getByRole('region', { name: 'Stakeholders' });
  await expect(stakeholders.getByText(`Alan ${tag}`)).toBeVisible();
  await expect(stakeholders.getByText('Sponsor')).toBeVisible();
  // The only project manager is offered no way out.
  await expect(
    main.getByRole('region', { name: 'Project manager' }).getByRole('button', { name: /Leave/ })
  ).toHaveCount(0);

  // The stakeholder opens the same plan and is offered nothing to change;
  // the server refuses them too.
  const context = await browser.newContext({ reducedMotion: 'reduce', baseURL: APP_BASE_URL });
  await signIn(context, stakeholder);
  try {
    const theirs = await context.newPage();
    await theirs.goto(`/projects/${projectId}?tab=plan`);
    const view = theirs.getByRole('main');
    await expect(view.getByRole('listitem', { name: 'Seating chart' })).toBeVisible();
    await expect(view.getByText('Stakeholder', { exact: true })).toBeVisible();
    await expect(view.getByRole('button', { name: /Add a (milestone|deliverable)/ })).toHaveCount(
      0
    );
    await expect(view.getByLabel('How far along Seating chart is')).toHaveCount(0);
    const refused = await theirs.request.post(`/api/projects/${projectId}/milestones`, {
      data: { name: 'Mine' },
    });
    expect(refused.status()).toBe(403);
  } finally {
    await context.close();
  }

  // Someone who is not on it does not find it.
  const outsider = await createPerson(request);
  const hidden = await request.get(`/api/projects/${projectId}`, { headers: outsider.headers });
  expect(hidden.status()).toBe(404);
});

test('the plan fits a phone', async ({ page, person: _person }, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const created = await page.request.post('/api/projects', {
    data: {
      name: `Phone ${tag}`,
      milestones: [
        { name: 'Design signed off', dueDate: '2031-12-18', deliverables: ['Welcome emails'] },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();

  await page.setViewportSize(PHONE);
  await page.goto(`/projects/${projectId}?tab=plan`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: `Phone ${tag}`, level: 1 })).toBeVisible();
  await expect(main.getByRole('listitem', { name: 'Welcome emails' })).toBeVisible();
  await expect(main.getByText('Not started').first()).toBeVisible();
  // Nothing runs off the side of the screen.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
