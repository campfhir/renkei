/**
 * Signing in with a password, in a browser, at a phone's width: an
 * operator switches password sign-in on; someone invited onto a project
 * chooses a password from the invite, sets an authenticator app up, keeps
 * their recovery codes and joins; signed out, they come back with the
 * password and a recovery code.
 *
 * Where the rules went:
 *   - each form (when it may be sent, what it sends, what a refusal
 *     leaves on screen) is the model test beside it: password-form,
 *     set-password, second-step, enroll and password-switch;
 *   - what a password must be, the hash, an app's codes and the recovery
 *     codes are lib/sign-in/password/password.test.ts;
 *   - that a password is never enough alone, the lock after five wrong
 *     tries, a code never taken twice, and passkeys (with an
 *     authenticator in software: the suite's address is an IP, which no
 *     browser makes a passkey for) are lib/sign-in/password/sign-in.db.test.ts
 *     and app/api/auth/password/route.db.test.ts.
 */

import { randomUUID } from 'node:crypto';
import { openPerson } from './support/access';
import { test, expect } from './fixtures';
import { hydrated, signInReady } from './support/settle';
import { totpCode, totpStepAt } from '../lib/sign-in/password/totp';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const ROUTE = '/api/admin/sign-in-providers';
const PASSWORD = 'correct horse battery staple';

test.afterEach(async ({ page, person: _person }) => {
  await page.request.put(ROUTE, { data: { provider: 'password', enabled: false } });
});

test('someone invited chooses a password, sets a second step up, joins, and signs in again @smoke', async ({
  page,
  browser,
  baseURL,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const projectName = `Launch ${tag}`;
  const email = `mira-${tag}@partner.example`;

  // ── The operator switches password sign-in on ──
  await page.goto('/admin/sign-in');
  await hydrated(page);
  const row = page.getByRole('main').getByTestId('sign-in-provider-password');
  const toggle = row.getByRole('switch', { name: 'Sign in with a password' });
  await expect(toggle).not.toBeChecked();
  const saved = page.waitForResponse(
    (response) => response.url().endsWith(ROUTE) && response.request().method() === 'PUT'
  );
  await toggle.click();
  expect((await saved).request().postDataJSON()).toEqual({ provider: 'password', enabled: true });
  expect((await saved).status()).toBe(200);
  await expect(toggle).toBeChecked();

  // ── A project, and an invite onto it ──
  const created = await page.request.post('/api/projects', {
    data: { name: projectName, members: [], milestones: [] },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();
  // The invite carries what its newcomer may do in the organization.
  const role = await page.request.post('/api/admin/roles', {
    data: {
      name: `Partner ${tag}`,
      permissions: ['projects.use', 'project.read', 'project.ask', 'project.vote'],
    },
  });
  expect(role.status(), await role.text()).toBe(200);
  const roleId: string = (await role.json()).role.id;
  const invited = await page.request.post(`/api/projects/${projectId}/invites`, {
    data: { email, role: 'stakeholder', roleIds: [roleId] },
  });
  expect(invited.status(), await invited.text()).toBe(201);
  const link = new URL((await invited.json()).link).pathname;

  const visitor = await browser.newContext({
    baseURL,
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
  });
  const guest = await visitor.newPage();
  try {
    // ── The invited person chooses a password: nobody is signed in by it ──
    await guest.goto(link);
    await guest.getByRole('link', { name: 'Continue with a password' }).click();
    await expect(guest.getByRole('heading', { name: 'Choose a password' })).toBeVisible();
    await expect(guest.getByTestId('invite-email')).toHaveText(email);
    await signInReady(guest);
    const next = guest.getByRole('button', { name: 'Continue' });
    await expect(next).toBeDisabled();
    await guest.getByLabel('Name', { exact: true }).fill(`Mira ${tag}`);
    await guest.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await guest.getByLabel('Password again').fill(PASSWORD);
    await next.click();

    // ── A second step comes first: an authenticator app ──
    await expect(guest).toHaveURL(/\/sign-in\/secure$/);
    await expect(guest.getByRole('heading', { name: 'Set up a second step' })).toBeVisible();
    await guest.goto(`/projects/${projectId}`);
    await expect(guest, 'a password alone signs nobody in').not.toHaveURL(/\/projects\//);
    await guest.goto('/sign-in/secure');
    await signInReady(guest);
    await guest.getByRole('button', { name: 'Authenticator app' }).click();
    await expect(
      guest.getByRole('img', { name: 'Scan with your authenticator app' })
    ).toBeVisible();
    const secret = (await guest.getByTestId('totp-secret').innerText()).replace(/\s/g, '');
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    await guest.getByLabel('Code').fill(totpCode(secret, totpStepAt(new Date())));
    await guest.getByRole('button', { name: 'Confirm' }).click();

    // ── The recovery codes, shown once, and kept before going on ──
    await expect(guest.getByRole('heading', { name: 'Recovery codes' })).toBeVisible();
    const codes = await guest.getByTestId('recovery-codes').getByRole('listitem').allInnerTexts();
    expect(codes).toHaveLength(10);
    const goOn = guest.getByRole('button', { name: 'Continue' });
    await expect(goOn).toBeDisabled();
    await guest.getByLabel('I saved these codes').check();
    await goOn.click();

    // ── Signed in, back on the invite: they join ──
    await expect(guest).toHaveURL(new RegExp(`${link}$`));
    await expect(guest.getByTestId('invite-account')).toContainText(`Mira ${tag}`);
    await guest.getByRole('button', { name: 'Join' }).click();

    // ── Until their email is verified they reach only their preferences ──
    await expect(guest).toHaveURL(/\/preferences/);
    await expect(guest.getByTestId('email-unverified').filter({ visible: true })).toBeVisible();
    const refused = await guest.request.get(`/api/projects/${projectId}`);
    expect(
      refused.status(),
      'the project is closed to an unverified person'
    ).toBeGreaterThanOrEqual(401);

    // ── An administrator says the address is theirs ──
    await openPerson(page, `Mira ${tag}`);
    const mark = page.getByRole('main').getByRole('button', { name: 'Mark verified' });
    const vouched = page.waitForResponse(
      (response) =>
        response.url().endsWith('/verify-email') && response.request().method() === 'POST'
    );
    await mark.click();
    expect((await vouched).status()).toBe(200);
    await expect(mark).toBeHidden();

    await guest.goto(`/projects/${projectId}`);
    await expect(guest).toHaveURL(new RegExp(`/projects/${projectId}`));
    await expect(guest.getByRole('main').getByText(projectName).first()).toBeVisible();
    expect(
      await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'the project fits a phone'
    ).toBe(true);

    // ── Signed out, they come back with the password and a recovery code ──
    await visitor.clearCookies();
    await guest.goto(`/sign-in?redirect=${encodeURIComponent(`/projects/${projectId}`)}`);
    await signInReady(guest);
    const form = guest.getByRole('main');
    await form.getByLabel('Username').fill(email.toUpperCase());
    await form.getByLabel('Password').fill('not the password at all');
    await form.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(form.getByRole('alert')).toHaveText('Wrong username or password.');
    await form.getByLabel('Password').fill(PASSWORD);
    await form.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(guest).toHaveURL(/\/sign-in\/verify$/);
    await signInReady(guest);
    await guest.getByRole('button', { name: 'Recovery code' }).click();
    await guest.getByLabel('Recovery code').fill(codes[0]);
    await guest.getByRole('button', { name: 'Verify' }).click();
    await expect(guest).toHaveURL(new RegExp(`/projects/${projectId}`));
    await expect(guest.getByRole('main').getByText(projectName).first()).toBeVisible();
  } finally {
    await visitor.close();
    await page.request.delete(`/api/admin/roles/${roleId}`);
  }
});
