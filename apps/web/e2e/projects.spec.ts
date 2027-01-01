/**
 * Projects on the real server — what only a browser shows: the Projects
 * door in the menu, starting a project through its form (the request out,
 * the project's own page back), the plan changed in place and still
 * there after a reload, the People tab, a stakeholder's read-only view of
 * the same project, the plan at phone width (the tabs that do not fit
 * under More), and one charter and one
 * deliverable taken from written to approved and signed off by two
 * people, each opening what the other sealed under the project's key,
 * a bot brought in and handed a deliverable, which it works on and
 * hands in itself, and a stakeholder asking in the project's chat,
 * where the assistant raises their ask for the team: put to a decision,
 * voted on, accepted against the vote with a note, and a question
 * answered into the FAQ, with a file the whole project opens; a public
 * project followed from the Projects page, where the chat box starts a
 * chat about all of the person's projects, and the plan as a timeline; and a deliverable tied to its Jira tickets, read
 * by someone with Jira and by someone without.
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
import { APP_BASE_URL, LLM_STUB_REPLY, SANDBOX_STUB_URL } from './constants';
import { choosePerson } from './support/people';
import { createPerson, signIn } from './support/person';
import { createAgent } from './support/agents';
import {
  addConnectors,
  connectJira,
  connectThrough,
  registerMicrosoft,
} from './support/connectors';
import { digestsReady } from './support/digests';
import { reviewShot } from './support/screens';
import { hydrated, painted } from './support/settle';
import { addStubModel, removeModel, scripted, stubScript, toolStep } from './support/stub-model';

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
  // Listed under what this person is on it as.
  await expect(
    main.getByRole('region', { name: 'Project manager' }).getByRole('link', { name })
  ).toBeVisible();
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
  await choosePerson(dialog.getByLabel('Who'), person.displayName);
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
  const people = main.getByRole('region', { name: 'People' });
  const alan = people.getByRole('row').filter({ hasText: `Alan ${tag}` });
  await expect(alan).toContainText('Stakeholder');
  await expect(alan.getByRole('cell', { name: 'Sponsor' })).toBeVisible();
  // A press on Name orders the table by it.
  await people.getByRole('button', { name: 'Name' }).click();
  await expect(people.getByRole('columnheader', { name: 'Name' })).toHaveAttribute(
    'aria-sort',
    'ascending'
  );
  await expect(people.getByRole('row').nth(1)).toContainText(`Alan ${tag}`);
  // One way to add someone, and the only project manager is offered no way out.
  await expect(people.getByRole('button', { name: 'Add a person' })).toHaveCount(1);
  await expect(people.getByRole('button', { name: /Leave/ })).toHaveCount(0);
  await reviewShot(page, { path: testInfo.outputPath('people.png') });

  // On a phone the people are cards, not a table's rows.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(people.getByRole('table')).toBeHidden();
  await expect(
    people
      .getByRole('list', { name: 'People' })
      .getByRole('listitem')
      .filter({ hasText: `Alan ${tag}` })
  ).toContainText('Stakeholder');
  await reviewShot(page, { path: testInfo.outputPath('people-phone.png') });
  await page.setViewportSize({ width: 1440, height: 900 });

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

test('milestones and deliverables are moved, dates out of order are flagged, and work is blocked with a reason', async ({
  page,
  person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const created = await page.request.post('/api/projects', {
    data: {
      name: `Order ${tag}`,
      members: [],
      milestones: [
        { name: 'Venue booked', dueDate: '2031-02-01', deliverables: ['Shortlist', 'Contract'] },
        { name: 'Invitations out', dueDate: '2031-03-01', deliverables: [] },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();

  await page.goto(`/projects/${projectId}?tab=plan`);
  await hydrated(page);
  const main = page.getByRole('main');
  const regions = main.getByRole('region');
  const venue = main.getByRole('region', { name: 'Venue booked' });
  const invitations = main.getByRole('region', { name: 'Invitations out' });
  await expect(regions).toHaveText([/Venue booked/, /Invitations out/]);
  await expect(main.getByText(/which comes earlier in the plan/)).toHaveCount(0);
  // The first has nowhere earlier to go.
  await expect(venue.getByRole('button', { name: 'Move Venue booked earlier' })).toBeDisabled();

  // A step later: the place goes out, the plan redraws in the new order,
  // and the milestone now due before the one above it says so, quietly.
  const moved = page.waitForRequest(
    (sent) => sent.method() === 'PATCH' && sent.url().includes('/milestones/')
  );
  await venue.getByRole('button', { name: 'Move Venue booked later' }).click();
  expect((await moved).postDataJSON()).toEqual({ position: 1 });
  await expect(regions).toHaveText([/Invitations out/, /Venue booked/]);
  await expect(
    venue.getByText('Due before Invitations out, which comes earlier in the plan.')
  ).toBeVisible();
  await expect(invitations.getByText(/comes earlier in the plan/)).toHaveCount(0);

  // A deliverable a step earlier under its milestone.
  const rows = venue.getByRole('listitem');
  await expect(rows).toHaveText([/Shortlist/, /Contract/]);
  await venue.getByRole('button', { name: 'Move Contract earlier' }).click();
  await expect(rows).toHaveText([/Contract/, /Shortlist/]);

  // And to another milestone, from its Edit.
  await venue.getByRole('button', { name: 'Edit Shortlist' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit deliverable' });
  await edit.getByLabel('Milestone').selectOption({ label: 'Invitations out' });
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await expect(invitations.getByRole('listitem', { name: 'Shortlist' })).toBeVisible();
  await expect(rows).toHaveText([/Contract/]);

  // Assign asks only who, and sends only that.
  await venue.getByRole('button', { name: 'Assign Contract' }).click();
  const assign = page.getByRole('dialog', { name: 'Assign deliverable' });
  await expect(assign.getByLabel('Name')).toHaveCount(0);
  await choosePerson(assign.getByLabel('Who'), person.displayName);
  await reviewShot(page, { path: testInfo.outputPath('assign.png') });
  const given = page.waitForRequest(
    (request) => request.method() === 'PATCH' && request.url().includes('/deliverables/')
  );
  await assign.getByRole('button', { name: 'Assign' }).click();
  expect((await given).postDataJSON()).toEqual({ ownerSubject: person.subject });
  await expect(assign).toHaveCount(0);
  await expect(venue.getByRole('button', { name: 'Assign Contract' })).toHaveCount(0);

  // The Overview lists unowned work due soon, and its Assign opens the same dialog there.
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  await invitations.getByRole('button', { name: 'Edit Shortlist' }).click();
  await edit.getByLabel('Due').fill(soon);
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await main.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(main.getByText('Needs attention', { exact: true }).last()).toBeVisible();
  await expect(main.getByRole('region', { name: 'Timeline' })).toBeVisible();
  await main.getByRole('button', { name: 'Assign Shortlist' }).click();
  await expect(assign.getByText('Shortlist')).toBeVisible();
  await assign.getByRole('button', { name: 'Cancel' }).click();
  await main.getByRole('link', { name: 'Plan', exact: true }).click();

  // Delete waits in the menu at the foot of Edit.
  await invitations.getByRole('button', { name: 'Edit Shortlist' }).click();
  await expect(edit.getByText('Delete this deliverable')).toHaveCount(0);
  await edit.getByRole('button', { name: 'More for this deliverable' }).click();
  await reviewShot(page, { path: testInfo.outputPath('edit-more.png') });
  await edit.getByRole('menuitem', { name: 'Delete this deliverable' }).click();
  await expect(edit).toHaveCount(0);
  await expect(invitations.getByRole('listitem', { name: 'Shortlist' })).toHaveCount(0);

  // Blocked asks what is in the way, and the plan shows it.
  await venue.getByLabel('How far along Contract is').selectOption('blocked');
  const blocked = page.getByRole('dialog', { name: 'Mark as blocked' });
  await blocked.getByLabel('What is in the way?').fill('Legal has not answered.');
  const sent = page.waitForRequest(
    (request) => request.method() === 'PATCH' && request.url().includes('/deliverables/')
  );
  await blocked.getByRole('button', { name: 'Mark blocked' }).click();
  expect((await sent).postDataJSON()).toEqual({
    status: 'blocked',
    blockedReason: 'Legal has not answered.',
  });
  await expect(blocked).toHaveCount(0);
  await expect(venue.getByText('In the way: Legal has not answered.')).toBeVisible();
  await expect(venue.getByText('Blocked', { exact: true }).first()).toBeVisible();
  await reviewShot(page, { path: testInfo.outputPath('plan-moved-blocked.png'), fullPage: true });

  // The Overview's timeline marks the milestone, and its card says what is in the way.
  await page.goto(`/projects/${projectId}`);
  await hydrated(page);
  const timeline = main.getByRole('region', { name: 'Timeline' });
  await timeline.getByRole('button', { name: /^Venue booked: .*blocked$/ }).focus();
  await expect(timeline.getByRole('tooltip')).toContainText('Contract: Legal has not answered.');
  await reviewShot(page, { path: testInfo.outputPath('timeline-blocked.png') });
  await page.goto(`/projects/${projectId}?tab=plan`);
  await hydrated(page);

  // All of it is still so after a reload, and at a phone's width nothing runs off the side.
  await page.setViewportSize(PHONE);
  await page.reload();
  await hydrated(page);
  await expect(regions).toHaveText([/Invitations out/, /Venue booked/]);
  await expect(venue.getByText('In the way: Legal has not answered.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
  await reviewShot(page, { path: testInfo.outputPath('plan-moved-phone.png'), fullPage: true });

  // Its own page says why, and moving it on clears it.
  await venue.getByRole('link', { name: 'Contract' }).click();
  await hydrated(page);
  await expect(main.getByText('Legal has not answered.')).toBeVisible();
  await main.getByRole('button', { name: 'It can move again' }).click();
  await expect(main.getByText('Legal has not answered.')).toHaveCount(0);
});

test('a risk is raised from two answers and resolved; a project is closed, only read, and opened again', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const created = await page.request.post('/api/projects', {
    data: {
      name: `Risky ${tag}`,
      members: [],
      milestones: [{ name: 'UAT', dueDate: '2031-02-01', deliverables: ['Test scripts'] }],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();

  await page.goto(`/projects/${projectId}?tab=risks`);
  await hydrated(page);
  const main = page.getByRole('main');
  await expect(main.getByText(/No open risks/)).toBeVisible();

  // The level is not picked: it shows as the two questions are answered.
  await main.getByRole('button', { name: 'Add a risk' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a risk' });
  await dialog.getByLabel('What could go wrong?').fill('Staging is not ready');
  await dialog
    .getByRole('radiogroup', { name: 'How bad would it be if it happened?' })
    .getByRole('radio', { name: 'Severe' })
    .click();
  await dialog
    .getByRole('radiogroup', { name: 'How likely is it?' })
    .getByRole('radio', { name: 'Likely', exact: true })
    .click();
  await expect(dialog.getByText('Severe and likely makes this a high risk.')).toBeVisible();
  await dialog.getByRole('combobox', { name: 'What it touches' }).click();
  await dialog.getByLabel('Test scripts').check();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await dialog.getByLabel('What are we doing about it?').fill('IT loads test data.');
  await reviewShot(page, { path: testInfo.outputPath('risk-add.png') });
  const raised = page.waitForRequest(
    (sent) => sent.method() === 'POST' && sent.url().endsWith('/risks')
  );
  await dialog.getByRole('button', { name: 'Add risk' }).click();
  expect((await raised).postDataJSON()).toMatchObject({
    title: 'Staging is not ready',
    severity: 3,
    likelihood: 3,
    milestoneIds: [],
    plan: 'IT loads test data.',
  });
  await expect(dialog).toHaveCount(0);
  const risk = main.getByRole('region', { name: 'Staging is not ready' });
  await expect(risk.getByText('High', { exact: true })).toBeVisible();
  await expect(risk.getByText('Severe if it happens · Likely')).toBeVisible();
  await expect(risk.getByText('Test scripts')).toBeVisible();
  await reviewShot(page, { path: testInfo.outputPath('risks.png'), fullPage: true });

  // It shows where the work is, and on the Overview.
  await page.goto(`/projects/${projectId}`);
  await hydrated(page);
  await expect(main.getByText('Open risks')).toBeVisible();
  await expect(main.getByText('Staging is not ready')).toBeVisible();

  // Resolved with how it ended, it moves behind Resolved.
  await page.goto(`/projects/${projectId}?tab=risks`);
  await hydrated(page);
  await risk.getByRole('button', { name: 'Resolve' }).click();
  await risk.getByLabel('How it ended').fill('Data loaded.');
  await risk.getByRole('button', { name: 'Resolve' }).click();
  await expect(main.getByText(/No open risks/)).toBeVisible();
  await main.getByRole('button', { name: 'Resolved · 1' }).click();
  await expect(risk.getByText('Data loaded.')).toBeVisible();

  // The manager closes the project: cancelled says why.
  // Closing is kept with the project's details.
  await main.getByRole('button', { name: 'Edit details' }).click();
  const details = page.getByRole('dialog', { name: 'Project details' });
  await details.getByRole('button', { name: 'More for this project' }).click();
  await details.getByRole('menuitem', { name: 'Close project' }).click();
  const closing = page.getByRole('dialog', { name: 'Close this project' });
  await closing.getByRole('radio', { name: /Cancelled/ }).click();
  await closing.getByLabel('Why it was cancelled').fill('Budget moved.');
  await closing.getByRole('button', { name: 'Close project' }).click();
  await expect(closing).toHaveCount(0);
  await expect(main.getByText(/^Cancelled .* by /)).toBeVisible();
  await expect(main.getByText('Budget moved.')).toBeVisible();
  await reviewShot(page, { path: testInfo.outputPath('project-closed.png'), fullPage: true });

  // Closed, it is read and not changed: nothing is offered, and the server refuses.
  await expect(
    main.getByRole('button', { name: /Add a risk|Open again$|Edit details/ })
  ).toHaveCount(1);
  await page.goto(`/projects/${projectId}?tab=plan`);
  await hydrated(page);
  await expect(main.getByRole('listitem', { name: 'Test scripts' })).toBeVisible();
  await expect(main.getByRole('button', { name: /Add a (milestone|deliverable)/ })).toHaveCount(0);
  const refused = await page.request.post(`/api/projects/${projectId}/milestones`, {
    data: { name: 'Late addition' },
  });
  expect(refused.status()).toBe(409);

  // It leaves the running list for Closed, and Archived once put away.
  await page.goto('/projects?show=closed');
  await expect(
    page.getByRole('main').getByRole('link', { name: new RegExp(`Risky ${tag}`) })
  ).toBeVisible();
  await page.goto(`/projects/${projectId}`);
  await hydrated(page);
  await main.getByRole('button', { name: 'Archive' }).click();
  await expect(main.getByRole('button', { name: 'Bring back' })).toBeVisible();
  await page.goto('/projects');
  await expect(page.getByRole('main').getByText(`Risky ${tag}`)).toHaveCount(0);
  await page.goto('/projects?show=archived');
  await expect(page.getByRole('main').getByText(`Risky ${tag}`)).toBeVisible();

  // Opened again, it is back on the list and can be changed.
  await page.goto(`/projects/${projectId}?tab=plan`);
  await hydrated(page);
  await main.getByRole('button', { name: 'Open again' }).click();
  await expect(main.getByRole('button', { name: 'Add a milestone' })).toBeVisible();
  await expect(main.getByText('Budget moved.')).toHaveCount(0);
});

test('a charter is approved by its sponsor and a deliverable signed off by the product owner', async ({
  page,
  person: _person,
  browser,
  request,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const grace = await createPerson(request, { displayName: `Grace ${tag}` });
  const created = await page.request.post('/api/projects', {
    data: {
      name: `Onboarding ${tag}`,
      members: [{ subject: grace.subject, role: 'product_owner', note: null }],
      milestones: [
        { name: 'Design signed off', dueDate: '2031-12-18', deliverables: ['Welcome emails'] },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();

  // The project manager names the sponsor, writes the charter and sends it.
  await page.goto(`/projects/${projectId}?tab=charter`);
  await hydrated(page);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'No charter yet' })).toBeVisible();
  await main.getByRole('button', { name: 'Name a sponsor' }).click();
  const dialog = page.getByRole('dialog');
  await choosePerson(dialog.getByLabel('Who says yes'), `Grace ${tag}`);
  const named = page.waitForRequest(
    (sent) => sent.method() === 'PATCH' && sent.url().endsWith(`/api/projects/${projectId}`)
  );
  await dialog.getByRole('button', { name: 'Save' }).click();
  expect((await named).postDataJSON()).toEqual({
    sponsors: [grace.subject],
    charterApproval: 'any',
  });
  await expect(main.getByText(`Grace ${tag} says yes to the charter`)).toBeVisible();

  await main.getByRole('button', { name: 'Write the charter' }).click();
  await dialog.getByLabel('Why we are doing this').fill('New clients get lost in email.');
  await dialog.getByLabel('In scope', { exact: true }).fill('Welcome pages\nFive welcome emails');
  const drafted = page.waitForRequest(
    (sent) => sent.method() === 'POST' && sent.url().endsWith(`/api/projects/${projectId}/charter`)
  );
  await dialog.getByRole('button', { name: 'Save draft' }).click();
  expect((await drafted).postDataJSON()).toMatchObject({
    text: {
      why: 'New clients get lost in email.',
      inScope: ['Welcome pages', 'Five welcome emails'],
    },
  });
  const charter = main.getByRole('region', { name: 'Project charter' });
  await expect(charter.getByText('Draft', { exact: true })).toBeVisible();
  await main.getByRole('button', { name: `Send to Grace ${tag}` }).click();
  await expect(charter.getByText(`Waiting for Grace ${tag}`)).toBeVisible();
  // The manager is not a sponsor: theirs is only to approve on the sponsor's behalf.
  await expect(main.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Approve on their behalf' })).toBeVisible();

  // They hand the deliverable in; signing it off is not theirs.
  await main.getByRole('link', { name: 'Plan', exact: true }).click();
  await main.getByRole('link', { name: 'Welcome emails' }).click();
  await expect(page).toHaveURL(/\/deliverables\/[0-9a-f-]{36}$/);
  await hydrated(page);
  const step = main.getByRole('region', { name: 'Sign-off' });
  await step.getByRole('button', { name: 'Hand in for a look' }).click();
  await expect(step.getByRole('heading')).toHaveText(`Waiting for Grace ${tag} to sign off`);
  await expect(step.getByRole('button', { name: 'Sign off' })).toHaveCount(0);
  const deliverableUrl = page.url();

  // The product owner, who is also the sponsor, finds both waiting on her.
  const context = await browser.newContext({ reducedMotion: 'reduce', baseURL: APP_BASE_URL });
  await signIn(context, grace);
  try {
    const hers = await context.newPage();
    await hers.goto(`/projects/${projectId}`);
    await hydrated(hers);
    const view = hers.getByRole('main');
    await expect(view.getByText('The charter is waiting for your yes.')).toBeVisible();
    await expect(view.getByText('“Welcome emails” is ready for you to sign off.')).toBeVisible();
    const told = await hers.request.get('/api/notifications');
    const feed: { notifications: { headline: string }[] } = await told.json();
    const headlines = feed.notifications.map((row) => row.headline).join(' | ');
    expect(headlines).toContain('sent you the charter');
    expect(headlines).toContain('handed in “Welcome emails”');

    // She reads what the manager sealed, and says yes.
    await view.getByRole('link', { name: 'Charter', exact: true }).click();
    await hydrated(hers);
    await expect(view.getByText('New clients get lost in email.')).toBeVisible();
    await view.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(
      view.getByRole('region', { name: 'Project charter' }).getByText('Approved', { exact: true })
    ).toBeVisible();
    await expect(view.getByText('Version 1 approved')).toBeVisible();

    // The deliverable goes back with a note.
    await hers.goto(deliverableUrl);
    await hydrated(hers);
    const herStep = view.getByRole('region', { name: 'Sign-off' });
    await herStep.getByRole('button', { name: 'Send back with a note' }).click();
    const note = hers.getByRole('dialog');
    await note.getByLabel('What is missing').fill('Email 4 mentions billing.');
    await note.getByRole('button', { name: 'Send back' }).click();
    await expect(herStep.getByRole('heading')).toHaveText(`Sent back by Grace ${tag}`);

    // The manager reads the note she sealed, and hands it in again.
    await page.reload();
    await hydrated(page);
    await expect(step.getByText('Email 4 mentions billing.')).toBeVisible();
    await step.getByRole('button', { name: 'Hand in again' }).click();
    await expect(step.getByRole('heading')).toHaveText(`Waiting for Grace ${tag} to sign off`);

    // Signed off: done on the plan.
    await hers.reload();
    await hydrated(hers);
    await herStep.getByRole('button', { name: 'Sign off' }).click();
    await expect(herStep.getByRole('heading')).toContainText(`Signed off by Grace ${tag}`);
  } finally {
    await context.close();
  }
  await page.goto(`/projects/${projectId}?tab=plan`);
  await expect(
    main.getByRole('listitem', { name: 'Welcome emails' }).getByText('Done', { exact: true })
  ).toBeVisible();
  // The charter is now in force for the manager too.
  await main.getByRole('link', { name: 'Charter', exact: true }).click();
  await expect(
    main.getByRole('region', { name: 'Project charter' }).getByText('Approved', { exact: true })
  ).toBeVisible();
});

test('a charter that needs every sponsor waits for them, or for the manager on their behalf', async ({
  page,
  person: _person,
  request,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const grace = await createPerson(request, { displayName: `Grace ${tag}` });
  const alan = await createPerson(request, { displayName: `Alan ${tag}` });
  const created = await page.request.post('/api/projects', {
    data: {
      name: `Sponsored ${tag}`,
      members: [grace, alan].map((sponsor) => ({
        subject: sponsor.subject,
        role: 'stakeholder',
        note: null,
      })),
      milestones: [],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();
  const base = `/api/projects/${projectId}`;
  const named = await page.request.patch(base, {
    data: { sponsors: [grace.subject, alan.subject], charterApproval: 'all' },
  });
  expect(named.status(), await named.text()).toBe(200);
  const drafted = await page.request.post(`${base}/charter`, {
    data: { text: { why: 'Two sponsors pay for this.' } },
  });
  expect(drafted.status(), await drafted.text()).toBe(201);
  const { id: charterId } = await drafted.json();
  const sent = await page.request.patch(`${base}/charter/${charterId}`, { data: { step: 'send' } });
  expect(sent.status()).toBe(200);

  // One of the two says yes: not enough under this project's rule.
  const yes = await request.patch(`${base}/charter/${charterId}`, {
    headers: grace.headers,
    data: { step: 'approve' },
  });
  expect(yes.status(), await yes.text()).toBe(200);

  await page.goto(`/projects/${projectId}?tab=charter`);
  await hydrated(page);
  const main = page.getByRole('main');
  const next = main.getByRole('region', { name: 'What happens next' });
  await expect(next).toContainText(
    `Grace ${tag} said yes. It needs all of them; still waiting for Alan ${tag}.`
  );
  await expect(main.getByRole('region', { name: 'Sponsors' })).toContainText(
    'every sponsor says yes'
  );

  // Alan does not use the app: the manager approves on his behalf, and it says so.
  await next.getByRole('button', { name: 'Approve on their behalf' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  const charter = main.getByRole('region', { name: 'Project charter' });
  await expect(charter.getByText('Approved', { exact: true })).toBeVisible();
  await expect(charter).toContainText('on the sponsors’ behalf');
  await expect(main.getByText('Version 1 approved on the sponsors’ behalf')).toBeVisible();
});

test.describe('a bot on a project', () => {
  test.use({ roles: ['renkei-user', 'renkei-operator'] });

  test('is brought in, handed a deliverable, does it and hands it in, and a teammate reads it', async ({
    page,
    person,
    browser,
    request,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const grace = await createPerson(request, { displayName: `Grace ${tag}` });
    const created = await page.request.post('/api/projects', {
      data: {
        name: `Launch ${tag}`,
        members: [{ subject: grace.subject, role: 'contributor', note: null }],
        milestones: [{ name: 'Content ready', dueDate: null, deliverables: ['Welcome emails'] }],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { projectId } = await created.json();
    const loaded = await page.request.get(`/api/projects/${projectId}`);
    const plan: { milestones: { deliverables: { id: string }[] }[] } = await loaded.json();
    const deliverableId = plan.milestones[0].deliverables[0].id;
    const deliverableApi = `/api/projects/${projectId}/deliverables/${deliverableId}`;
    const mine = await page.request.patch(deliverableApi, {
      data: { ownerSubject: person.subject },
    });
    expect(mine.status(), await mine.text()).toBe(200);

    // The bot's model: hand the deliverable in with a project tool, then answer with the work.
    const modelId = await addStubModel(page.request, tag);
    const botName = `Writer ${tag}`;
    const draft = `A first draft of the welcome email, ${tag}.`;
    const agentId = await createAgent(page.request, {
      name: botName,
      llmModelId: modelId,
      instructions: `Draft what you are asked for. ${stubScript([
        toolStep('stage_actions', {
          summary: 'Hand the welcome emails in.',
          actions: [
            {
              tool: 'project_deliverable_update',
              args: { projectId, deliverableId, status: 'in_review' },
              reason: 'The draft is ready for a look.',
            },
          ],
        }),
        toolStep('finish_run', { outcome: 'done', summary: 'Drafted it.', result: draft }),
      ])}`,
    });

    try {
      // Bring the bot in from the People tab, saying what it is there for.
      await page.goto(`/projects/${projectId}?tab=people`);
      await hydrated(page);
      const main = page.getByRole('main');
      const bots = main.getByRole('region', { name: 'Bots' });
      await expect(bots.getByText('No bots yet.')).toBeVisible();
      await bots.getByRole('button', { name: 'Bring in a bot' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(botName).check();
      await dialog.getByLabel('What is it here for? (optional)').fill('Emails and web copy');
      const brought = page.waitForRequest(
        (sent) => sent.method() === 'PUT' && sent.url().endsWith(`/api/projects/${projectId}/bots`)
      );
      await dialog.getByRole('button', { name: 'Bring in', exact: true }).click();
      expect((await brought).postDataJSON()).toEqual({ agentId, focus: 'Emails and web copy' });
      await expect(bots.getByText(botName)).toBeVisible();
      await expect(bots.getByText('Emails and web copy')).toBeVisible();
      await expect(bots.getByRole('switch', { name: 'My bots take the lead' })).toBeVisible();
      await expect(main.getByText('2 people, 1 bot')).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('bot-people.png'), fullPage: true });

      // Hand the deliverable to it: it starts by itself, does the work and hands it in.
      await page.goto(`/projects/${projectId}/deliverables/${deliverableId}`);
      await hydrated(page);
      const handed = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().endsWith(deliverableApi)
      );
      await main.getByLabel('Bot doing this work').selectOption({ label: botName });
      expect((await handed).postDataJSON()).toEqual({ helper: agentId });
      const work = main.getByRole('region', { name: 'Work so far' });
      // The bot's run is a model's turn on the in-process worker.
      await expect(work.getByText(draft)).toBeVisible({ timeout: 60_000 });
      await expect(work.getByRole('link', { name: 'See how it worked' })).toBeVisible();
      await page.reload();
      await hydrated(page);
      // It is the bot that handed it in; signing off is still a person's.
      await expect(main.getByRole('region', { name: 'Sign-off' }).getByRole('heading')).toHaveText(
        'Ready for you to sign off'
      );
      await expect(work.getByText(draft)).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('bot-work.png'), fullPage: true });

      // A teammate reads the work, and is not offered the bot.
      const context = await browser.newContext({ baseURL: APP_BASE_URL, reducedMotion: 'reduce' });
      try {
        await signIn(context, grace);
        const hers = await context.newPage();
        await hers.goto(`/projects/${projectId}/deliverables/${deliverableId}`);
        await hydrated(hers);
        const hersWork = hers.getByRole('main').getByRole('region', { name: 'Work so far' });
        await expect(hersWork.getByText('“Take this on.”')).toBeVisible();
        await expect(hersWork.getByText(draft)).toBeVisible();
        await expect(hersWork.getByRole('textbox')).toHaveCount(0);
        await expect(hersWork.getByRole('link', { name: 'See how it worked' })).toHaveCount(0);
        const refused = await hers.request.post(`${deliverableApi}/asks`, {
          data: { task: 'Do my work too.' },
        });
        expect(refused.status()).toBe(403);
        const notHers = await hers.request.patch(deliverableApi, { data: { helper: null } });
        expect(notHers.status()).toBe(403);
      } finally {
        await context.close();
      }
    } finally {
      await page.request.delete(`/api/agents/${agentId}`);
      await removeModel(page.request, modelId);
    }
  });
});

test.describe('asking about a project', () => {
  test.use({ roles: ['renkei-user', 'renkei-operator'] });

  test('a stakeholder asks in the project’s chat and the assistant raises it; the team votes, the manager decides, and an answer goes to the FAQ', async ({
    page,
    person: _person,
    browser,
    request,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const hedy = await createPerson(request, { displayName: `Hedy ${tag}` });
    const created = await page.request.post('/api/projects', {
      data: {
        name: `Portal ${tag}`,
        members: [{ subject: hedy.subject, role: 'stakeholder', note: 'Finance' }],
        milestones: [{ name: 'Design signed off', dueDate: null, deliverables: [] }],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { projectId } = await created.json();
    const modelId = await addStubModel(page.request, tag);
    const wanted = `Add a pricing page ${tag}`;
    const reply = `Raised with the team, ${tag}.`;
    const context = await browser.newContext({ baseURL: APP_BASE_URL, reducedMotion: 'reduce' });
    try {
      await signIn(context, hedy);
      const hers = await context.newPage();
      const chosen = await hers.request.patch('/api/preferences', {
        data: { chatModel: { modelId } },
      });
      expect(chosen.status()).toBe(200);

      // The stakeholder asks in the project's chat, in the chat's own box;
      // the assistant raises it for them.
      await hers.goto(`/projects/${projectId}?tab=chat`);
      await hydrated(hers);
      const hersMain = hers.getByRole('main');
      await hersMain.getByRole('textbox', { name: 'Message' }).fill(
        scripted('Can we get a pricing page?', [
          toolStep('project_send_request', {
            kind: 'request',
            title: wanted,
            request: 'Clients keep asking what it costs. Before launch.',
          }),
          { text: reply },
        ])
      );
      const started = hers.waitForRequest(
        (sent) => sent.method() === 'POST' && sent.url().endsWith('/api/chat/chats')
      );
      await hersMain.getByRole('button', { name: 'Send' }).click();
      expect((await started).postDataJSON()).toEqual({ projectId });
      await hers.waitForURL(/\/chat\/[0-9a-f-]+$/);
      // The ask is hers to raise: the assistant asks before it goes.
      await expect(hers.getByText('The assistant wants to send request.')).toBeVisible({
        timeout: 60_000,
      });
      await hers.getByRole('button', { name: 'Allow once' }).click();
      // A model's turn on the in-process worker.
      await expect(hers.getByRole('main').getByText(reply)).toBeVisible({ timeout: 60_000 });

      // She sees it waiting and may take it back; answering it is not hers.
      await hers.goto(`/projects/${projectId}?tab=asks`);
      await hydrated(hers);
      const hersAsk = hersMain.getByRole('region', { name: wanted });
      await expect(hersAsk.getByText('Request', { exact: true })).toBeVisible();
      await expect(hersAsk.getByRole('button', { name: 'Withdraw' })).toBeVisible();
      await expect(hersAsk.getByRole('button', { name: 'Take it on' })).toHaveCount(0);

      // Her chat is hers alone: the manager's Chat tab has none of it.
      await page.goto(`/projects/${projectId}?tab=chat`);
      await hydrated(page);
      const main = page.getByRole('main');
      await expect(
        main.getByRole('region', { name: 'Your chats' }).getByText('None yet.')
      ).toBeVisible();

      // The manager puts the ask to a decision.
      await page.goto(`/projects/${projectId}?tab=asks`);
      await hydrated(page);
      const ask = main.getByRole('region', { name: wanted });
      await reviewShot(page, { path: testInfo.outputPath('asks.png'), fullPage: true });
      await ask.getByRole('button', { name: 'Put to a decision' }).click();
      const putting = page.getByRole('dialog', { name: 'Put to a decision' });
      const put = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().includes('/requests/')
      );
      await putting.getByRole('button', { name: 'Put to a decision' }).click();
      expect((await put).postDataJSON()).toEqual({ answer: 'decide', stakeholdersVote: true });
      await expect(putting).toHaveCount(0);
      await expect(ask.getByText('To decide')).toBeVisible();

      // The stakeholder votes against: it shows beside the team's count and blocks nothing.
      await hers.goto(`/projects/${projectId}?tab=decisions`);
      await hydrated(hers);
      const hersDecision = hersMain.getByRole('region', { name: wanted });
      const voted = hers.waitForResponse(
        (answer) => answer.request().method() === 'PATCH' && answer.url().includes('/decisions/')
      );
      await hersDecision.getByRole('button', { name: 'Against' }).click();
      expect((await voted).status()).toBe(200);
      await expect(hersDecision.getByRole('button', { name: 'Against' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(hersDecision.getByRole('button', { name: 'Accept' })).toHaveCount(0);

      // The manager has not voted, so the rule is not met: accepting needs a note on why.
      await page.goto(`/projects/${projectId}?tab=decisions`);
      await hydrated(page);
      const decision = main.getByRole('region', { name: wanted });
      await expect(decision.getByText('0 for · 1 against · 0 abstained')).toBeVisible();
      await decision.getByRole('button', { name: 'Who voted' }).click();
      const who = page.getByRole('dialog', { name: 'Who voted' });
      await expect(who.getByRole('listitem')).toHaveCount(2);
      await expect(who.getByRole('listitem').filter({ hasText: `Hedy ${tag}` })).toContainText(
        'Against'
      );
      await reviewShot(page, { path: testInfo.outputPath('who-voted.png') });
      await page.keyboard.press('Escape');
      await expect(who).toHaveCount(0);
      await decision.getByRole('button', { name: 'Accept' }).click();
      const accepting = page.getByRole('dialog', { name: 'Accept' });
      await expect(accepting.getByText('No majority yet: it needs 1 of 1.')).toBeVisible();
      await expect(accepting.getByRole('button', { name: 'Accept' })).toBeDisabled();
      await accepting.getByLabel('Why accept it anyway').fill('Agreed with the sponsor on a call.');
      await accepting.getByLabel('Deliverable (optional)').fill(wanted);
      await reviewShot(page, { path: testInfo.outputPath('accept-override.png') });
      const decided = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().includes('/decisions/')
      );
      await accepting.getByRole('button', { name: 'Accept' }).click();
      expect((await decided).postDataJSON()).toMatchObject({
        outcome: 'accept',
        overrideNote: 'Agreed with the sponsor on a call.',
        name: wanted,
      });
      await expect(accepting).toHaveCount(0);
      // Decided, it leaves what waits and is in the log, with why the vote was set aside.
      await main.getByRole('button', { name: /^Decided/ }).click();
      await expect(decision.getByText('Accepted', { exact: true })).toBeVisible();
      await expect(decision.getByText('Agreed with the sponsor on a call.')).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('decisions.png'), fullPage: true });
      await decision.getByRole('link', { name: 'See the deliverable' }).click();
      await expect(page.getByRole('heading', { name: wanted })).toBeVisible();

      // A question is answered into the FAQ, where everyone on the project reads it.
      const question = `When do we launch ${tag}?`;
      const raised = await hers.request.post(`/api/projects/${projectId}/requests`, {
        data: { kind: 'question', title: question, request: 'Finance needs the date.' },
      });
      expect(raised.status(), await raised.text()).toBe(201);
      await page.goto(`/projects/${projectId}?tab=asks`);
      await hydrated(page);
      const asked = main.getByRole('region', { name: question });
      await asked.getByRole('button', { name: 'Answer' }).click();
      const answering = page.getByRole('dialog', { name: 'Answer' });
      await answering.getByLabel('Note').fill('The twelfth of March.');
      await answering.getByLabel('Add to the FAQ').check();
      const answered = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().includes('/requests/')
      );
      await answering.getByRole('button', { name: 'Answer' }).click();
      expect((await answered).postDataJSON()).toEqual({
        answer: 'answer',
        note: 'The twelfth of March.',
        faq: true,
      });
      await expect(answering).toHaveCount(0);
      await hers.goto(`/projects/${projectId}?tab=asks`);
      await hydrated(hers);
      await hersMain.getByRole('button', { name: /^FAQ/ }).click();
      await expect(
        hersMain.getByRole('region', { name: question }).getByText('The twelfth of March.')
      ).toBeVisible();
      await reviewShot(hers, { path: testInfo.outputPath('faq.png'), fullPage: true });

      // A file the manager adds is the whole project's to open; a stakeholder cannot remove it.
      await page.goto(`/projects/${projectId}?tab=files`);
      await hydrated(page);
      const files = main.getByRole('region', { name: 'Files' });
      await expect(files.getByText('No files yet.')).toBeVisible();
      await files.getByLabel('File to add').setInputFiles({
        name: `brief-${tag}.txt`,
        mimeType: 'text/plain',
        buffer: Buffer.from(`The brief for ${tag}.\n`),
      });
      const link = files.getByRole('link', { name: `brief-${tag}.txt` });
      await expect(link).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('files.png'), fullPage: true });
      const href = (await link.getAttribute('href')) ?? '';
      await hers.goto(`/projects/${projectId}?tab=files`);
      await hydrated(hers);
      const hersFiles = hers.getByRole('main').getByRole('region', { name: 'Files' });
      await expect(hersFiles.getByRole('link', { name: `brief-${tag}.txt` })).toBeVisible();
      await expect(hersFiles.getByRole('button')).toHaveCount(0);
      const opened = await hers.request.get(href);
      expect(opened.status()).toBe(200);
      expect(await opened.text()).toContain(`The brief for ${tag}.`);
      await reviewShot(hers, { path: testInfo.outputPath('ask-stakeholder.png'), fullPage: true });
    } finally {
      await context.close();
      await removeModel(page.request, modelId);
    }
  });
});

test.describe('a public project', () => {
  test.use({ roles: ['renkei-user', 'renkei-operator'] });

  test('is followed from the Projects page; a follower reads it and does not vote; the plan draws as a timeline and the Projects chat box starts a chat', async ({
    page,
    person: _person,
    browser,
    request,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const name = `Portal ${tag}`;
    const fay = await createPerson(request, { displayName: `Fay ${tag}` });
    const created = await page.request.post('/api/projects', {
      data: {
        name,
        members: [],
        milestones: [
          {
            name: 'Design signed off',
            dueDate: '2027-03-12',
            deliverables: [`Flow ${tag}`],
          },
        ],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { projectId } = await created.json();
    const modelId = await addStubModel(page.request, tag);
    const context = await browser.newContext({ baseURL: APP_BASE_URL, reducedMotion: 'reduce' });
    try {
      const chosen = await page.request.patch('/api/preferences', {
        data: { chatModel: { modelId } },
      });
      expect(chosen.status()).toBe(200);
      const decision = await page.request.post(`/api/projects/${projectId}/decisions`, {
        data: { title: `Launch in March ${tag}` },
      });
      expect(decision.status(), await decision.text()).toBe(201);

      // The manager makes it public from People.
      await page.goto(`/projects/${projectId}?tab=people`);
      await hydrated(page);
      const main = page.getByRole('main');
      const followers = main.getByRole('region', { name: 'People' });
      const made = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().endsWith(`/api/projects/${projectId}`)
      );
      await followers.getByRole('switch', { name: 'Organization-wide' }).click();
      expect((await made).postDataJSON()).toEqual({ visibility: 'public' });
      await expect(followers.getByRole('switch', { name: 'Organization-wide' })).toBeChecked();

      // The Overview draws the plan as a timeline, with its deliverables when asked.
      await page.goto(`/projects/${projectId}`);
      await hydrated(page);
      const timeline = main.getByRole('region', { name: 'Timeline' });
      await expect(timeline.getByRole('button', { name: /^Design signed off: / })).toBeVisible();
      await expect(
        timeline.getByRole('button', { name: new RegExp(`^Flow ${tag}: `) })
      ).toHaveCount(0);
      await timeline.getByRole('button', { name: 'With deliverables' }).click();
      await expect(
        timeline.getByRole('button', { name: new RegExp(`^Flow ${tag}: `) })
      ).toBeVisible();
      // Today is one line down the chart, not one a row.
      await expect(timeline.locator('[data-today]')).toHaveCount(1);

      // The square by a milestone's name changes its colour, and the choice is kept.
      await timeline.getByRole('button', { name: 'Colour of Design signed off' }).click();
      const colours = page.getByRole('dialog', { name: 'Colour' });
      await colours.getByRole('radio', { name: 'Green' }).click();
      const coloured = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().includes('/milestones/')
      );
      await colours.getByRole('button', { name: 'Save' }).click();
      expect((await coloured).postDataJSON()).toEqual({ color: 5 });
      await expect(colours).toHaveCount(0);
      await timeline.getByRole('button', { name: 'Colour of Design signed off' }).click();
      await expect(colours.getByRole('radio', { name: 'Green' })).toBeChecked();
      await page.keyboard.press('Escape');

      // The pointer over a row says more about it.
      // Brought into view first: the card goes when the page moves under it.
      await timeline.scrollIntoViewIfNeeded();
      await painted(page);
      // The pointer was left on this row by the press above, so its card may
      // be up already and say the name a second time: the row's own is first.
      await timeline.getByText('Design signed off', { exact: true }).first().hover();
      await expect(timeline.getByRole('tooltip')).toContainText('0 of 1 deliverable done');
      await reviewShot(page, { path: testInfo.outputPath('timeline.png') });

      // Someone who is not on it finds it under Organization-wide, and follows it.
      await signIn(context, fay);
      const hers = await context.newPage();
      await hers.goto('/projects?show=public');
      await hydrated(hers);
      const hersMain = hers.getByRole('main');
      await reviewShot(hers, { path: testInfo.outputPath('public.png'), fullPage: true });
      await hersMain.getByRole('button', { name: `Follow ${name}` }).click();
      await hers.waitForURL(new RegExp(`/projects/${projectId}$`));
      await hydrated(hers);
      await expect(hersMain.getByText('Follower', { exact: true })).toBeVisible();
      // A follower has the plan, the chat, asks and decisions; not risks, the charter or files.
      const tabs = hers.getByRole('navigation', { name: 'Project' });
      await expect(tabs.getByRole('link', { name: 'Plan' })).toBeVisible();
      await expect(tabs.getByRole('link', { name: 'Risks' })).toHaveCount(0);
      await expect(tabs.getByRole('link', { name: 'Charter' })).toHaveCount(0);
      // They read a decision and are offered no vote on it.
      await hers.goto(`/projects/${projectId}?tab=decisions`);
      await hydrated(hers);
      const open = hersMain.getByRole('region', { name: `Launch in March ${tag}` });
      await expect(open.getByRole('button', { name: 'Who voted' })).toBeVisible();
      await expect(open.getByRole('button', { name: 'For', exact: true })).toHaveCount(0);
      // Their Projects page lists it under what they are on it as.
      await hers.goto('/projects');
      await hydrated(hers);
      await expect(
        hersMain.getByRole('region', { name: 'Follower' }).getByRole('link', { name })
      ).toBeVisible();

      // The manager's Projects page lists it under Project manager, and its
      // chat box starts an ordinary chat that is handed the list of projects.
      await page.goto('/projects');
      await hydrated(page);
      await expect(
        main.getByRole('region', { name: 'Project manager' }).getByRole('link', { name })
      ).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('projects-home.png'), fullPage: true });
      // What each role can do is kept here, behind a press, for reference.
      await main.getByRole('button', { name: 'Roles' }).click();
      const roles = page.getByRole('dialog', { name: 'What each role can do' });
      await expect(roles.getByRole('row', { name: /Vote on decisions/ })).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('roles.png') });
      await page.keyboard.press('Escape');
      await expect(roles).toBeHidden();

      // The chat box is docked at the bottom of the page, as Home's is.
      const box = main.getByRole('textbox', { name: 'Message' });
      const placed = await box.boundingBox();
      const tall = page.viewportSize()?.height ?? 0;
      expect(placed && placed.y > tall / 2).toBe(true);
      await box.fill('Which of my projects is next due?');
      const opened = page.waitForRequest(
        (sent) => sent.method() === 'POST' && sent.url().endsWith('/api/chat/chats')
      );
      const turn = page.waitForRequest(
        (sent) => sent.method() === 'POST' && sent.url().endsWith('/turns')
      );
      await main.getByRole('button', { name: 'Send' }).click();
      expect((await opened).postDataJSON()).toEqual({});
      expect((await turn).postDataJSON()).toMatchObject({
        text: 'Which of my projects is next due?',
        projects: true,
      });
      await page.waitForURL(/\/chat\/[0-9a-f-]+$/);
      await expect(page.getByRole('main').getByText(LLM_STUB_REPLY)).toBeVisible({
        timeout: 60_000,
      });
    } finally {
      await context.close();
      // A public project is listed to the whole organization: it goes with the test.
      await page.request.delete(`/api/projects/${projectId}`);
      await removeModel(page.request, modelId);
    }
  });
});

test.describe('a project’s updates', () => {
  test('the manager drafts an update, edits it and posts it; a stakeholder reads it and drafts nothing', async ({
    page,
    person: _person,
    browser,
    request,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const hedy = await createPerson(request, { displayName: `Hedy ${tag}` });
    const created = await page.request.post('/api/projects', {
      data: {
        name: `Updates ${tag}`,
        members: [{ subject: hedy.subject, role: 'stakeholder', note: 'Finance' }],
        milestones: [
          { name: 'Design signed off', dueDate: '2031-12-18', deliverables: ['Welcome emails'] },
        ],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { projectId } = await created.json();
    const note = `Design is a week behind, ${tag}.`;

    await page.goto(`/projects/${projectId}?tab=updates`);
    await hydrated(page);
    const main = page.getByRole('main');
    const next = main.getByRole('region', { name: 'Next update' });
    const updates = main.getByRole('region', { name: 'Updates', exact: true });
    await expect(updates.getByText('No update has been posted yet.')).toBeVisible();
    // The draft's words are the plain facts, which name what comes next, or
    // the organization's model's: the stand-in's one reply, when a spec that
    // needs a default model has left it on (support/digests.ts).
    await next.getByRole('button', { name: 'Draft this week’s update' }).click();
    const box = next.getByLabel('Draft update');
    await expect(box).toHaveValue(new RegExp(`Design signed off|${LLM_STUB_REPLY}`), {
      timeout: 60_000,
    });
    await reviewShot(page, { path: testInfo.outputPath('update-draft.png'), fullPage: true });

    // Nobody else sees a draft.
    const context = await browser.newContext({ baseURL: APP_BASE_URL, reducedMotion: 'reduce' });
    try {
      await signIn(context, hedy);
      const hers = await context.newPage();
      await hers.goto(`/projects/${projectId}?tab=updates`);
      await hydrated(hers);
      const hersMain = hers.getByRole('main');
      await expect(hersMain.getByText('No update has been posted yet.')).toBeVisible();
      await expect(hersMain.getByRole('region', { name: 'Next update' })).toHaveCount(0);
      const refusedDraft = await hers.request.post(`/api/projects/${projectId}/updates`, {
        data: {},
      });
      expect(refusedDraft.status()).toBe(403);

      // The manager says it in their own words and posts it.
      await box.fill(note);
      const posting = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().includes('/updates/')
      );
      await next.getByRole('button', { name: 'Post update' }).click();
      expect((await posting).postDataJSON()).toEqual({ post: true, text: note });
      await expect(updates.getByText(note)).toBeVisible();
      await expect(next.getByRole('button', { name: 'Draft this week’s update' })).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('update-posted.png'), fullPage: true });

      // Everyone on the project reads it, on the tab and on the Overview.
      await hers.goto(`/projects/${projectId}`);
      await hydrated(hers);
      await expect(hersMain.getByText('Latest update')).toBeVisible();
      await expect(hersMain.getByText(note)).toBeVisible();
      await reviewShot(hers, { path: testInfo.outputPath('update-overview.png'), fullPage: true });
      await hersMain.getByRole('link', { name: 'All updates' }).click();
      await expect(
        hersMain.getByRole('region', { name: 'Updates', exact: true }).getByText(note)
      ).toBeVisible();
      // She is offered no way to change it, and the server refuses her.
      const hersUpdates = hersMain.getByRole('region', { name: 'Updates', exact: true });
      await expect(hersUpdates.getByRole('button', { name: /Edit|Delete/ })).toHaveCount(0);
      const list = await (await hers.request.get(`/api/projects/${projectId}`)).json();
      const updateId = list.updates[0].id;
      const refusedEdit = await hers.request.patch(
        `/api/projects/${projectId}/updates/${updateId}`,
        { data: { text: 'Mine now.' } }
      );
      expect(refusedEdit.status()).toBe(403);

      // The manager corrects what was posted: it reads as corrected for everyone.
      const fixed = `Design is two days behind, ${tag}.`;
      await updates.getByRole('button', { name: 'Edit' }).click();
      await updates.getByLabel('The update, corrected').fill(fixed);
      const correcting = page.waitForRequest(
        (sent) => sent.method() === 'PATCH' && sent.url().includes('/updates/')
      );
      await updates.getByRole('button', { name: 'Save' }).click();
      expect((await correcting).postDataJSON()).toEqual({ text: fixed, tell: true });
      await expect(updates.getByText(fixed)).toBeVisible();
      await expect(updates.getByText(/· edited /)).toBeVisible();
      await reviewShot(page, { path: testInfo.outputPath('update-corrected.png'), fullPage: true });
      await hers.reload();
      await expect(hersUpdates.getByText(fixed)).toBeVisible();
      await expect(hersUpdates.getByText(note)).toHaveCount(0);

      // And deletes it, after being asked: it is gone for everyone.
      await updates.getByRole('button', { name: 'Delete', exact: true }).click();
      await updates.getByRole('button', { name: 'Delete update' }).click();
      await expect(updates.getByText('No update has been posted yet.')).toBeVisible();
      await hers.reload();
      await expect(hersUpdates.getByText('No update has been posted yet.')).toBeVisible();
    } finally {
      await context.close();
    }
  });
});

test.describe('a deliverable’s tickets', () => {
  // Registering the organization's Jira app is an operator's.
  test.use({ roles: ['renkei-user', 'renkei-operator'] });

  test('a deliverable is tied to its tickets, which show as Jira has them to whoever can read them', async ({
    page,
    person: _person,
    browser,
    request,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const stakeholder = await createPerson(request, { displayName: `Alan ${tag}` });
    const created = await page.request.post('/api/projects', {
      data: {
        name: `Tickets ${tag}`,
        members: [{ subject: stakeholder.subject, role: 'stakeholder', note: null }],
        milestones: [{ name: 'Sign-in fixed', dueDate: null, deliverables: ['Safari sign-in'] }],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { projectId } = await created.json();
    const loaded = await page.request.get(`/api/projects/${projectId}`);
    const plan: { milestones: { deliverables: { id: string }[] }[] } = await loaded.json();
    const deliverablePath = `/projects/${projectId}/deliverables/${plan.milestones[0].deliverables[0].id}`;

    await connectJira(page);
    await page.goto(deliverablePath);
    await hydrated(page);
    const tickets = page.getByRole('main').getByRole('region', { name: 'Tickets' });
    const box = tickets.getByLabel('Ticket key or link');
    const add = tickets.getByRole('button', { name: 'Add', exact: true });
    await expect(
      tickets.getByText('Tie this to the Jira or Service Management tickets')
    ).toBeVisible();
    await expect(add).toBeDisabled();

    // A key typed in lower case goes out as the ticket's key, and Jira's answer is drawn.
    await box.fill('eng-789');
    const sent = page.waitForRequest(
      (call) => call.method() === 'POST' && call.url().endsWith('/tickets')
    );
    await add.click();
    expect((await sent).postDataJSON()).toEqual({ ticket: 'ENG-789' });
    const first = tickets.getByRole('listitem', { name: 'ENG-789' });
    await expect(first.getByText('Login fails on Safari')).toBeVisible();
    await expect(first.getByText('In Progress')).toBeVisible();
    await expect(first.getByRole('link', { name: 'ENG-789' })).toHaveAttribute(
      'href',
      /\/browse\/ENG-789$/
    );
    await expect(box).toHaveValue('');

    // A Service Management ticket by its pasted link, and one Jira will not show.
    await box.fill('https://acme.atlassian.net/servicedesk/customer/portal/3/HELP-12');
    await add.click();
    await expect(
      tickets.getByRole('listitem', { name: 'HELP-12' }).getByText('Waiting for customer')
    ).toBeVisible();
    await box.fill('ENG-1');
    await add.click();
    const unread = tickets.getByRole('listitem', { name: 'ENG-1', exact: true });
    await expect(unread.getByText('Jira did not show you this ticket.')).toBeVisible();
    await unread.getByRole('button', { name: 'Take ENG-1 off' }).click();
    await expect(unread).toHaveCount(0);

    await reviewShot(page, { path: testInfo.outputPath('tickets.png'), fullPage: true });

    // The plan names them beside the deliverable.
    await page.goto(`/projects/${projectId}?tab=plan`);
    const row = page.getByRole('main').getByRole('listitem', { name: 'Safari sign-in' });
    await expect(row.getByText('ENG-789')).toBeVisible();
    await expect(row.getByText('HELP-12')).toBeVisible();
    await reviewShot(page, { path: testInfo.outputPath('tickets-plan.png'), fullPage: true });

    // A stakeholder with no Jira sees which tickets, not what they say, and ties none.
    const context = await browser.newContext({ reducedMotion: 'reduce', baseURL: APP_BASE_URL });
    await signIn(context, stakeholder);
    try {
      const theirs = await context.newPage();
      await theirs.goto(deliverablePath);
      const view = theirs.getByRole('main').getByRole('region', { name: 'Tickets' });
      await expect(view.getByRole('listitem', { name: 'ENG-789' })).toBeVisible();
      await expect(view.getByText('Login fails on Safari')).toHaveCount(0);
      await expect(view.getByText('Connect Jira to see what these tickets say')).toBeVisible();
      await expect(view.getByLabel('Ticket key or link')).toHaveCount(0);
      const refused = await theirs.request.post(`/api${deliverablePath}/tickets`, {
        data: { ticket: 'ENG-2' },
      });
      expect(refused.status()).toBe(403);
    } finally {
      await context.close();
    }
  });
});

test('the project cards fit a phone, however long a name is', async ({
  page,
  person: _person,
}, testInfo) => {
  const name = `Voice agent implementation for every clinic ${randomUUID().slice(0, 6)}`;
  const created = await page.request.post('/api/projects', {
    data: {
      name,
      goal: 'Answer and resolve about a tenth of the calls that come in to the clinics each day.',
      milestones: [
        { name: 'Contract, agreement and all pre-work', dueDate: '2031-12-18', deliverables: [] },
      ],
    },
  });
  expect(created.status(), await created.text()).toBe(201);

  await page.setViewportSize(PHONE);
  await page.goto('/projects');
  const card = page.getByRole('main').getByRole('link', { name: new RegExp(name) });
  await expect(card).toBeVisible();
  // The list scrolls inside the page, so the card itself is measured.
  const box = await card.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(PHONE.width - 16);
  await reviewShot(page, { path: testInfo.outputPath('projects-phone.png') });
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

  // An empty day says so, is filled, and is cleared again; the two sit in the dialog.
  await hydrated(page);
  await main.getByRole('button', { name: 'Edit Welcome emails' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit deliverable' });
  await expect(edit.getByText('Add a date')).toHaveCount(2);
  await edit.getByLabel('Starts').fill('2031-12-01');
  await expect(edit.getByText('Add a date')).toHaveCount(1);
  for (const label of ['Starts', 'Due']) {
    const box = await edit.getByLabel(label).boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(PHONE.width - 36);
  }
  await reviewShot(page, { path: testInfo.outputPath('dates-phone.png') });
  await edit.getByRole('button', { name: 'Clear date' }).click();
  await expect(edit.getByLabel('Starts')).toHaveValue('');
  await expect(edit.getByText('Add a date')).toHaveCount(2);
  await edit.getByRole('button', { name: 'Cancel' }).click();

  // The tabs that do not fit wait under More, and one opened from there joins the row.
  const tabs = main.getByRole('navigation', { name: 'Project' });
  await expect(tabs.getByRole('link', { name: 'Plan', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(tabs.getByRole('link', { name: 'Files', exact: true })).toHaveCount(0);
  await hydrated(page);
  await main.getByRole('button', { name: 'More', exact: true }).click();
  await main.getByRole('menuitem', { name: 'Files' }).click();
  await expect(page).toHaveURL(/tab=files/);
  await expect(tabs.getByRole('link', { name: 'Files', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
  // Every tab in the row is whole, none cut off at its end.
  const cut = await tabs.evaluate((row) => {
    const end = row.getBoundingClientRect().right;
    return Array.from(row.children).filter((tab) => tab.getBoundingClientRect().right > end + 0.5)
      .length;
  });
  expect(cut).toBe(0);
});

test.describe('a project’s SharePoint folder', () => {
  // Registering the organization's Microsoft app is an operator's.
  test.use({ roles: ['renkei-user', 'renkei-operator'] });

  test('the manager chooses a SharePoint folder: the files from before move there, and new ones go there', async ({
    page,
    person: _person,
    browser,
    request,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const contributor = await createPerson(request, { displayName: `Grace ${tag}` });
    const created = await page.request.post('/api/projects', {
      data: {
        name: `Folder ${tag}`,
        members: [{ subject: contributor.subject, role: 'contributor', note: null }],
        milestones: [],
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { projectId } = await created.json();

    await registerMicrosoft(page.request);
    await addConnectors(page.request, ['microsoft']);
    await connectThrough(page, '/api/microsoft/authorize');
    // Summaries on and the stand-in the organization's model, for a file's details.
    await digestsReady(request);

    await page.goto(`/projects/${projectId}?tab=files`);
    await hydrated(page);
    const files = page.getByRole('main').getByRole('region', { name: 'Files' });
    await expect(files.getByText('Files are kept in Renkei.')).toBeVisible();

    // A file added before there is a folder is kept in Renkei.
    await files.getByLabel('File to add').setInputFiles({
      name: `early-${tag}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from(`Written before ${tag} had a folder.\n`),
    });
    const early = files.getByRole('link', { name: `early-${tag}.txt` });
    const inRenkei = (await early.getAttribute('href')) ?? '';
    expect(inRenkei).toMatch(/^\/api\/chat\/attachments\//);

    // Site, library, folder: each step lists what SharePoint shows this person.
    await files.getByRole('button', { name: 'Keep files in SharePoint' }).click();
    const picker = page.getByRole('dialog', { name: 'Keep files in SharePoint' });
    const keep = picker.getByRole('button', { name: 'Keep files here' });
    await expect(keep).toBeDisabled();
    await picker.getByRole('button', { name: 'Intranet' }).click();
    await picker.getByRole('button', { name: 'Documents' }).click();
    await expect(keep).toBeEnabled();
    // Of the library's top, only its folders are offered.
    await expect(picker.getByText('Handbook.docx')).toHaveCount(0);
    await picker.getByRole('button', { name: 'Projects' }).click();
    await expect(picker.getByText('No folders in here.')).toBeVisible();
    await reviewShot(page, { path: testInfo.outputPath('folder-picker.png') });
    const chosen = page.waitForRequest(
      (call) => call.method() === 'PUT' && call.url().endsWith('/folder')
    );
    await keep.click();
    expect((await chosen).postDataJSON()).toEqual({
      driveId: 'drive-docs',
      folderId: 'folder-projects',
    });
    await expect(picker).toHaveCount(0);
    await expect(
      files.getByText('New files go to SharePoint: Intranet › Documents › Projects.')
    ).toBeVisible();

    // The file from before follows by itself: the project links to it in
    // SharePoint, and Renkei no longer has it.
    await expect(early).toHaveAttribute(
      'href',
      `https://contoso.sharepoint.com/sites/intranet/Shared%20Documents/Projects/early-${tag}.txt`,
      { timeout: 30_000 }
    );
    await expect(files.getByText('still in Renkei')).toHaveCount(0);
    expect((await page.request.get(inRenkei)).status()).toBe(404);

    // A file added now is SharePoint's: the project links to it there.
    const sent = page.waitForRequest(
      (call) => call.method() === 'PUT' && call.url().includes('/files/upload')
    );
    await files.getByLabel('File to add').setInputFiles({
      name: `brief-${tag}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from(`The brief for ${tag}.\n`),
    });
    await sent;
    const link = files.getByRole('link', { name: `brief-${tag}.txt` });
    await expect(link).toHaveAttribute(
      'href',
      `https://contoso.sharepoint.com/sites/intranet/Shared%20Documents/Projects/brief-${tag}.txt`
    );
    await expect(
      files
        .getByRole('listitem')
        .filter({ hasText: `brief-${tag}.txt` })
        .getByText('SharePoint', { exact: true })
    ).toBeVisible();
    await reviewShot(page, { path: testInfo.outputPath('files-sharepoint.png'), fullPage: true });

    // The organization's model says what a file added to SharePoint is
    // about: kept on the project, and written to the library's columns.
    const details = {
      title: `Onboarding contract ${tag}`,
      summary: 'The contract for the client onboarding portal.',
      keywords: ['contract', 'onboarding'],
      columns: [
        { name: 'DocType', value: 'contract' },
        { name: 'Client', value: 'Acme Ltd' },
        { name: 'ReviewDate', value: '2027-03-12' },
        // Not a column the model may fill, and not a type the library offers.
        { name: 'Owner', value: 'Ada Lovelace' },
      ],
    };
    await files.getByLabel('File to add').setInputFiles({
      name: `contract-${tag}.md`,
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        `# Contract\n\nBetween Acme Ltd and us.\n\n${stubScript([
          { oneShot: true, tools: [{ name: 'project_file_details', input: details }] },
        ])}`
      ),
    });
    const contract = files.getByRole('listitem').filter({ hasText: `contract-${tag}.md` });
    await expect(contract.getByText(details.title)).toBeVisible({ timeout: 30_000 });
    await expect(contract.getByText(details.summary)).toBeVisible();
    await expect(contract.getByRole('list', { name: 'Tags' }).getByRole('listitem')).toHaveText([
      'contract',
      'onboarding',
    ]);
    const fieldsOf = async () =>
      (
        await page.request.get(
          `${SANDBOX_STUB_URL}/graph/v1.0/drives/drive-docs/items/${encodeURIComponent(`file-contract-${tag}.md`)}/listItem/fields`,
          { headers: { authorization: 'Bearer e2e' } }
        )
      ).json();
    expect(await fieldsOf()).toEqual({
      Title: details.title,
      DocType: 'Contract',
      Client: 'Acme Ltd',
      ReviewDate: '2027-03-12T00:00:00Z',
    });
    await reviewShot(page, { path: testInfo.outputPath('files-details.png'), fullPage: true });

    // A person corrects it: the project keeps their words, and the title goes to SharePoint.
    await contract.getByRole('button', { name: `Details of contract-${tag}.md` }).click();
    const form = page.getByRole('dialog', { name: 'File details' });
    await expect(form.getByLabel('Tags')).toHaveValue('contract, onboarding');
    const save = form.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await form.getByLabel('Title').fill(`Signed contract ${tag}`);
    await form.getByLabel('Tags').fill('contract, signed');
    await reviewShot(page, { path: testInfo.outputPath('file-details-form.png') });
    await save.click();
    await expect(form).toHaveCount(0);
    await expect(contract.getByText(`Signed contract ${tag}`)).toBeVisible();
    await expect(contract.getByRole('list', { name: 'Tags' }).getByRole('listitem')).toHaveText([
      'contract',
      'signed',
    ]);
    expect(await fieldsOf()).toMatchObject({
      Title: `Signed contract ${tag}`,
      DocType: 'Contract',
    });

    // A contributor sees where the files are kept, and does not choose it.
    const context = await browser.newContext({ reducedMotion: 'reduce', baseURL: APP_BASE_URL });
    await signIn(context, contributor);
    try {
      const theirs = await context.newPage();
      await theirs.goto(`/projects/${projectId}?tab=files`);
      const view = theirs.getByRole('main').getByRole('region', { name: 'Files' });
      await expect(view.getByText('New files go to SharePoint')).toBeVisible();
      await expect(view.getByRole('link', { name: `brief-${tag}.txt` })).toBeVisible();
      await expect(view.getByRole('button', { name: 'Change folder' })).toHaveCount(0);
      const refused = await theirs.request.put(`/api/projects/${projectId}/folder`, {
        data: { driveId: 'drive-docs', folderId: null },
      });
      expect(refused.status()).toBe(403);
    } finally {
      await context.close();
    }

    // Taking the file off the project, then going back to Renkei for new files.
    await files.getByRole('button', { name: `Remove brief-${tag}.txt` }).click();
    await expect(link).toHaveCount(0);
    await files.getByRole('button', { name: 'Keep new files in Renkei' }).click();
    await expect(files.getByText('Files are kept in Renkei.')).toBeVisible();
  });
});
