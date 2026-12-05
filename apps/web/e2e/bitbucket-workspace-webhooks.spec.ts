/**
 * The Bitbucket connector page's workspace webhooks section, as an
 * administrator meets it on the real server: without a Bitbucket
 * connection of their own it says why it has nothing to list; with one it
 * lists their workspaces from Bitbucket (the sandbox stub) and a press
 * reaches the server, whose refusal lands beside the workspace; and a
 * registration that goes through — answered at the browser's edge, since
 * the stub registers nothing — leaves the workspace reading Registered, at
 * a phone's width too.
 *
 * Nothing organization-wide is written: no webhook secret is saved (the
 * hint spec beside this one reads the form without one), so the real
 * press is the refused one. What each standing says and offers is
 * app/(app)/admin/connectors/forms/workspace-webhooks.model.test.ts.
 */

import { test, expect } from './fixtures';
import { connectBitbucket, prepareCodeHost } from './support/code-host';
import { hydrated } from './support/settle';

// The connector forms are an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const PAGE = '/admin/connectors/atlassian-bitbucket';
const API = '**/api/admin/connectors/atlassian-bitbucket/webhooks';

test('without their own Bitbucket connection, the section says so', async ({
  page,
  person: _person,
}) => {
  await page.goto(PAGE);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Workspace webhooks' })).toBeVisible();
  await expect(
    main.getByRole('alert').filter({ hasText: 'Connect Bitbucket yourself' })
  ).toBeVisible();
  await expect(main.getByRole('button', { name: /^Register the webhook/ })).toHaveCount(0);
});

test('a connected administrator sees their workspaces, and a refused press says why', async ({
  page,
  request,
  person: _person,
}) => {
  await prepareCodeHost(request);
  await connectBitbucket(page);
  await page.goto(PAGE);
  await hydrated(page);
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: 'acme-labs' });
  await expect(row.getByText('Not registered')).toBeVisible();

  // No webhook secret is stored, so the server refuses — and says so here.
  const answered = page.waitForResponse(
    (response) => response.url().includes('/webhooks') && response.request().method() === 'POST'
  );
  await row.getByRole('button', { name: 'Register the webhook for Acme Labs' }).click();
  expect((await answered).status()).toBe(409);
  await expect(row.getByText(/Save a webhook secret/)).toBeVisible();
  await expect(row.getByText('Not registered')).toBeVisible();
});

test('registering a workspace sends it and leaves it Registered', async ({
  page,
  person: _person,
}) => {
  let sent: unknown = null;
  await page.route(API, async (route) => {
    if (route.request().method() === 'POST') {
      sent = route.request().postDataJSON();
      return route.fulfill({ json: { workspace: 'acme', status: 'registered' } });
    }
    return route.fulfill({
      json: {
        workspaces: [
          { slug: 'acme', name: 'Acme', status: 'missing' },
          { slug: 'guest', name: 'Guest', status: 'not-admin' },
        ],
      },
    });
  });
  await page.goto(PAGE);
  await hydrated(page);
  const main = page.getByRole('main');
  const acme = main.getByRole('listitem').filter({ hasText: 'Acme' });
  const guest = main.getByRole('listitem').filter({ hasText: 'Guest' });
  await expect(guest.getByText('Not an administrator')).toBeVisible();
  await expect(guest.getByRole('button')).toHaveCount(0);

  await acme.getByRole('button', { name: 'Register the webhook for Acme' }).click();
  await expect(acme.getByText('Registered', { exact: true })).toBeVisible();
  await expect(acme.getByRole('button')).toHaveCount(0);
  expect(sent).toEqual({ workspace: 'acme' });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(acme.getByText('Registered', { exact: true })).toBeVisible();
});
