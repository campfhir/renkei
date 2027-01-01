/**
 * The sign-in providers beside the organization's own, in a browser: an operator registers the
 * organization with GitHub on Settings › General, and a signed-out person
 * then has a sign-in page with that choice on it, whose start leaves for
 * GitHub carrying the registration.
 *
 * Where the rules went:
 *   - the form (what Save needs and sends, what a refusal leaves) is
 *     app/(app)/admin/settings/sign-in-providers.model.test.ts;
 *   - what the server stores, seals and refuses is
 *     app/api/admin/sign-in-providers/route.db.test.ts;
 *   - who a provider's answer signs in, and everything that signs nobody
 *     in, is app/api/auth/sign-in/[provider]/callback/route.db.test.ts and
 *     lib/sign-in/external.test.ts. No provider answers in e2e, so the
 *     walk stops at the redirect that leaves for one.
 *
 * sign_in_providers is organization-wide: the test uses GitHub's row
 * alone, and removes it through the page's own button when it is done.
 */

import { test, expect } from './fixtures';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const ROUTE = '/api/admin/sign-in-providers';

test.afterEach(async ({ page, person: _person }) => {
  await page.request.delete(`${ROUTE}?provider=github`);
});

test('an operator offers GitHub sign-in, and the sign-in page then offers it', async ({
  page,
  browser,
  baseURL,
  person: _person,
}) => {
  await page.request.delete(`${ROUTE}?provider=github`);

  // ── Nothing beside the organization's own: the sign-in page has nothing
  //    to pick and goes straight on (here to setup: the suite's server
  //    has no identity provider) ──
  const visitor = await browser.newContext({ baseURL, reducedMotion: 'reduce' });
  const signedOut = await visitor.newPage();
  try {
    await signedOut.goto('/sign-in');
    await expect(signedOut).toHaveURL(/\/setup$/);

    // ── The operator registers GitHub and switches it on ──
    await page.goto('/admin/settings/general');
    await hydrated(page);
    // A built app can hold a hidden copy of a page's pieces: look at the one shown.
    const row = page.getByRole('main').getByTestId('sign-in-provider-github');
    const save = row.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await expect(row.getByText('/api/auth/sign-in/github/callback')).toBeVisible();

    await row.getByLabel('Client ID').fill('e2e-github-client');
    await row.getByLabel('Client secret').fill('e2e-github-secret');
    await row.getByRole('switch', { name: 'Sign in with GitHub' }).click();
    const saved = page.waitForResponse(
      (response) => response.url().endsWith(ROUTE) && response.request().method() === 'PUT'
    );
    await save.click();
    const request = (await saved).request().postDataJSON();
    expect(request).toEqual({
      provider: 'github',
      clientId: 'e2e-github-client',
      clientSecret: 'e2e-github-secret',
      enabled: true,
    });
    expect((await saved).status()).toBe(200);
    await expect(row.getByLabel('Client secret')).toHaveValue('');
    await expect(row.getByRole('button', { name: 'Remove' })).toBeVisible();

    // It is there after a reload, the secret nowhere on the page.
    await page.reload();
    await expect(row.getByLabel('Client ID')).toHaveValue('e2e-github-client');
    await expect(row.getByRole('switch', { name: 'Sign in with GitHub' })).toBeChecked();
    expect(await page.content()).not.toContain('e2e-github-secret');

    // ── A signed-out person now picks, at a phone's width too ──
    await signedOut.setViewportSize({ width: 390, height: 844 });
    await signedOut.goto('/sign-in?redirect=%2Fprojects');
    await expect(signedOut.getByRole('heading', { name: 'Sign in to Renkei' })).toBeVisible();
    const organization = signedOut.getByRole('link', { name: 'Your organization' });
    const github = signedOut.getByRole('link', { name: 'GitHub' });
    await expect(organization).toHaveAttribute(
      'href',
      '/api/auth/oidc/login?choice=organization&redirect=%2Fprojects'
    );
    await expect(github).toHaveAttribute('href', '/api/auth/sign-in/github?redirect=%2Fprojects');
    await expect(github).toBeInViewport();
    expect(
      await signedOut.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);

    // ── The start leaves for GitHub with the registration, a state and a
    //    PKCE challenge, and never with the secret ──
    const start = await visitor.request.get('/api/auth/sign-in/github?redirect=%2Fprojects', {
      maxRedirects: 0,
    });
    expect(start.status()).toBe(307);
    const leaving = new URL(start.headers().location ?? '');
    expect(`${leaving.origin}${leaving.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(leaving.searchParams.get('client_id')).toBe('e2e-github-client');
    expect(leaving.searchParams.get('redirect_uri')).toMatch(
      /\/api\/auth\/sign-in\/github\/callback$/
    );
    expect(leaving.searchParams.get('state')).toBeTruthy();
    expect(leaving.searchParams.get('code_challenge_method')).toBe('S256');
    expect(leaving.toString()).not.toContain('e2e-github-secret');

    // ── An account nobody was given is told so ──
    await signedOut.goto('/sign-in?problem=no-account');
    // Next's route announcer is a second role=alert, so the page's own.
    await expect(signedOut.getByRole('main').getByRole('alert')).toContainText(
      'This account has not been invited.'
    );

    // ── Removed, the choice is gone and so is the start ──
    await row.getByRole('button', { name: 'Remove' }).click();
    await expect(row.getByRole('button', { name: 'Remove' })).toBeHidden();
    await expect(row.getByLabel('Client ID')).toHaveValue('');
    await signedOut.goto('/sign-in');
    await expect(signedOut).toHaveURL(/\/setup$/);
    const gone = await visitor.request.get('/api/auth/sign-in/github', { maxRedirects: 0 });
    expect(gone.status()).toBe(404);
  } finally {
    await visitor.close();
  }
});
