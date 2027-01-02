/**
 * Preferences › Security, how you sign in, in a browser: someone with a
 * password sees their login and their second step, cannot remove the
 * last of either, makes new recovery codes, changes their password, and
 * leaves for a provider to link an account, still signed in; an
 * administrator then hands them a password reset link, with which they
 * choose a new password, and resets their second step from Access.
 *
 * Where the rules went:
 *   - what may be removed, what each form sends and what a refusal leaves
 *     on screen are sign-in-methods.model.test.ts and
 *     reset-second-step-button.model.test.ts;
 *   - the last second step, the only login, the password change, the
 *     reset and whose account a link makes are lib/sign-in/methods.db.test.ts;
 *   - the provider's answer to a link (linked, someone else's, nobody
 *     signed in) is app/api/auth/sign-in/[provider]/callback/route.db.test.ts,
 *     and starting one app/api/preferences/sign-in/route.db.test.ts.
 */

import { randomUUID } from 'node:crypto';
import { mailSentTo, mailThroughStub } from './support/mail';
import { openPerson } from './support/access';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';
import { hydrated, signInReady } from './support/settle';
import { totpCode, totpStepAt } from '../lib/sign-in/password/totp';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const PROVIDERS = '/api/admin/sign-in-providers';
const PASSWORD = 'correct horse battery staple';
const NEW_PASSWORD = 'a different horse entirely';
const RESET_PASSWORD = 'the horse after a reset';

test.afterEach(async ({ page, person: _person }) => {
  await page.request.put(PROVIDERS, { data: { provider: 'password', enabled: false } });
});

test('someone with a password manages how they sign in, and an administrator resets their second step', async ({
  page,
  browser,
  baseURL,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const email = `noor-${tag}@partner.example`;
  // The code that proves an email is mailed.
  await mailThroughStub(page.request);

  // ── Staged through the app's own routes: passwords on, GitHub offered, an invite taken up ──
  const on = await page.request.put(PROVIDERS, { data: { provider: 'password', enabled: true } });
  expect(on.status(), await on.text()).toBe(200);
  const github = await page.request.put(PROVIDERS, {
    data: { provider: 'github', clientId: 'Iv1.e2e', clientSecret: 'e2e-secret', enabled: true },
  });
  expect(github.status(), await github.text()).toBe(200);
  const created = await page.request.post('/api/projects', {
    data: { name: `Launch ${tag}`, members: [], milestones: [] },
  });
  const { projectId } = await created.json();
  const invited = await page.request.post(`/api/projects/${projectId}/invites`, {
    data: { email, role: 'stakeholder' },
  });
  expect(invited.status(), await invited.text()).toBe(201);
  const token = new URL((await invited.json()).link).pathname.split('/').pop();

  const visitor = await browser.newContext({ baseURL, reducedMotion: 'reduce' });
  const guest = await visitor.newPage();
  try {
    const registered = await visitor.request.post('/api/auth/password/register', {
      // A username of their own: it is not their email.
      data: { token, name: `Noor ${tag}`, username: `Noor-${tag}`, password: PASSWORD },
    });
    expect(registered.status(), await registered.text()).toBe(200);
    const begun = await visitor.request.post('/api/auth/password/enroll', {
      data: { start: 'totp' },
    });
    const { secret } = await begun.json();
    const confirmed = await visitor.request.post('/api/auth/password/enroll', {
      data: { totp: totpCode(secret, totpStepAt(new Date())) },
    });
    expect(confirmed.status(), await confirmed.text()).toBe(200);
    const finished = await visitor.request.post('/api/auth/password/enroll', {
      data: { finish: true },
    });
    expect(finished.status(), await finished.text()).toBe(200);

    // ── Their login and second step: the last of each stays ──
    await guest.goto('/preferences/security');
    await hydrated(guest);
    // A new person's encryption key is made on their first page, and shown over it.
    const key = guest.getByRole('dialog', { name: 'Your encryption key is ready' });
    await expect(key).toBeVisible({ timeout: 30_000 });
    await guest.getByTestId('key-reveal-confirm').click();
    await expect(key).toHaveCount(0);

    // ── Their email is not verified: a code is mailed to it, and typed back ──
    await expect(guest.getByTestId('email-unverified').filter({ visible: true })).toBeVisible();
    await guest.goto('/preferences/profile');
    await hydrated(guest);
    const card = guest.getByRole('main').getByRole('region', { name: 'Email' });
    await expect(card).toContainText(email);
    await expect(card).toContainText('Not verified');
    await card.getByRole('button', { name: 'Verify' }).click();
    const verify = guest.getByRole('dialog', { name: 'Verify your email' });
    await expect(verify.getByLabel('Email')).toHaveValue(email);
    const mailed = guest.waitForResponse(
      (response) =>
        response.url().endsWith('/api/preferences/email') && response.request().method() === 'POST'
    );
    await verify.getByRole('button', { name: 'Send code' }).click();
    expect((await mailed).status()).toBe(200);
    const mail = await mailSentTo(email);
    expect(mail.subject, 'the code is not in the subject').not.toContain(mail.data.code);
    await verify.getByLabel('Code').fill('000000' === mail.data.code ? '111111' : '000000');
    await verify.getByRole('button', { name: 'Verify' }).click();
    await expect(verify.getByRole('alert')).toHaveText('That code is not right.');
    await verify.getByLabel('Code').fill(mail.data.code);
    await verify.getByRole('button', { name: 'Verify' }).click();
    await expect(verify).toHaveCount(0);
    await expect(card).toContainText('Verified');
    await expect(card.getByRole('button', { name: 'Verify' })).toHaveCount(0);
    await expect(guest.getByTestId('email-unverified')).toHaveCount(0);
    await guest.goto('/preferences/security');
    await hydrated(guest);
    const main = guest.getByRole('main');
    const login = main.getByTestId('login-password');
    await expect(login).toContainText(`noor-${tag}`);
    await expect(login.getByRole('button', { name: 'Remove' })).toBeDisabled();
    const app = main.getByTestId('second-step-totp');
    await expect(app).toContainText('On');
    await expect(app.getByRole('button', { name: 'Remove' })).toBeDisabled();
    const refused = await visitor.request.delete('/api/preferences/sign-in/totp');
    expect(refused.status(), 'the server keeps the last second step too').toBe(409);

    await reviewShot(guest, { path: testInfo.outputPath('sign-in-methods.png'), fullPage: true });

    // ── New recovery codes, shown once ──
    const codesRow = main.getByTestId('second-step-codes');
    await expect(codesRow).toContainText('10 left');
    await codesRow.getByRole('button', { name: 'New codes' }).click();
    const codes = guest.getByRole('dialog', { name: 'Recovery codes' });
    await expect(codes.getByTestId('recovery-codes').getByRole('listitem')).toHaveCount(10);
    await codes.getByRole('button', { name: 'Done' }).click();
    await expect(codes).toBeHidden();

    // ── A new password for the old one ──
    await login.getByRole('button', { name: 'Change' }).click();
    const change = guest.getByRole('dialog', { name: 'Change password' });
    const send = change.getByRole('button', { name: 'Change' });
    await expect(send).toBeDisabled();
    await change.getByLabel('Current password').fill(PASSWORD);
    await change.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
    await change.getByLabel('New password again').fill(NEW_PASSWORD);
    const changed = guest.waitForResponse((response) =>
      response.url().endsWith('/api/preferences/sign-in/password')
    );
    await send.click();
    expect((await changed).request().postDataJSON()).toEqual({
      current: PASSWORD,
      next: NEW_PASSWORD,
    });
    expect((await changed).status()).toBe(200);
    await expect(change).toBeHidden();

    // ── Linking leaves for the provider, still signed in ──
    // The provider's own page is answered here: the suite reaches nothing off this machine.
    await visitor.route(/^https:\/\/github\.com\//, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>GitHub</h1>' })
    );
    const left = guest.waitForRequest(/^https:\/\/github\.com\/login\/oauth\/authorize\?/);
    await main.getByRole('button', { name: 'Link GitHub' }).click();
    const authorize = new URL((await left).url());
    expect(authorize.searchParams.get('client_id')).toBe('Iv1.e2e');
    expect(authorize.searchParams.get('state')).toBeTruthy();
    await expect(guest.getByRole('heading', { name: 'GitHub' })).toBeVisible();
    await guest.goto('/preferences/security');
    await expect(
      guest.getByRole('main').getByTestId('login-password'),
      'leaving to link did not sign them out'
    ).toBeVisible();
    expect(
      await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    await guest.setViewportSize({ width: 390, height: 844 });
    await expect(guest.getByRole('main').getByTestId('second-step-totp')).toBeVisible();
    expect(
      await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'how you sign in fits a phone'
    ).toBe(true);

    // ── They forgot their password: the administrator hands over a link, and they choose a new one ──
    await openPerson(page, `Noor ${tag}`);
    await page.getByRole('main').getByRole('button', { name: 'Password reset link' }).click();
    const handed = page.getByRole('dialog', { name: 'Password reset link' });
    const resetLink = new URL(await handed.getByTestId('reset-link').innerText());
    await handed.getByRole('button', { name: 'Done' }).click();

    await guest.goto(resetLink.pathname);
    await expect(guest.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await expect(guest.getByTestId('reset-username')).toHaveText(`noor-${tag}`);
    await signInReady(guest);
    const save = guest.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await guest.getByLabel('New password', { exact: true }).fill(RESET_PASSWORD);
    await guest.getByLabel('New password again').fill(RESET_PASSWORD);
    const chosen = guest.waitForResponse((response) =>
      response.url().endsWith('/api/auth/password/reset')
    );
    await save.click();
    expect((await chosen).status()).toBe(200);
    await expect(guest).toHaveURL(/\/sign-in$/);
    await guest.goto(resetLink.pathname);
    await expect(
      guest.getByRole('heading', { name: 'This link is no longer valid' }),
      'a link works once'
    ).toBeVisible();
    const second = await visitor.request.post('/api/auth/password', {
      data: { username: `NOOR-${tag}`, password: RESET_PASSWORD },
    });
    expect((await second.json()).next, 'the link signs nobody in: the second step is next').toBe(
      '/sign-in/verify'
    );

    // ── The administrator resets their second step: it is gone ──
    const account = page.getByRole('main').getByRole('region', { name: 'Account' });
    await account.getByRole('button', { name: 'Reset second step' }).click();
    const sure = page.getByRole('dialog', { name: 'Reset second step?' });
    const reset = page.waitForResponse((response) => response.url().endsWith('/reset-second-step'));
    await sure.getByRole('button', { name: 'Reset', exact: true }).click();
    expect((await reset).status()).toBe(200);
    await expect(account.getByText('Reset', { exact: true })).toBeVisible();

    const again = await visitor.request.post('/api/auth/password', {
      data: { username: `NOOR-${tag}`, password: RESET_PASSWORD },
    });
    expect((await again.json()).next, 'their next sign-in sets a second step up').toBe(
      '/sign-in/secure'
    );
  } finally {
    await visitor.close();
    await page.request.delete(`${PROVIDERS}?provider=github`);
  }
});
