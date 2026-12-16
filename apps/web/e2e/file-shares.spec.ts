/**
 * why: no fileshare worker runs here, so the live SFTP handshake and its
 * host-key pin (docs/fileshares-connector-design.md, "Host keys") are the
 * integration suite's (packages/connector-fileshares sftp.integration.test.ts).
 *
 * why: the rules are elsewhere. The fingerprint field for SFTP only, the live
 * verdict on a pasted fingerprint and root path, the protocol switch and what
 * Create or Save sends:
 * app/(app)/admin/file-shares/share-config-fields.model.test.ts. The host-key
 * status and a late load not clobbering an edit:
 * app/(app)/admin/file-shares/[shareId]/share-config-form.model.test.ts. That a
 * fingerprint is stored normalized, cleared back to trust-on-first-use, and a
 * malformed one refused: app/api/admin/file-shares/[shareId]/route.test.ts.
 *
 * invariant: file shares are organization-wide and every project shares the
 * server. The share's name carries the test's own tag, and the share is deleted
 * through its DELETE route afterwards. The empty state is the list route
 * answered empty at the browser edge, since the real list is everybody's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
/** vendor: the SHA256 form `ssh-keygen -lf` prints a host-key fingerprint in. */
const FINGERPRINT = 'SHA256:zgO0mL4RkHlb6yVSZS1Bz0Ys7gs0Ia0ZLyTRpFH9bXw';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

test('admin: an SFTP share created with its host key pinned shows the key on file', async ({
  page,
  person: _person,
}, testInfo) => {
  const name = `Reports SFTP ${testInfo.project.name.replace('desktop-', '')}-${randomUUID().slice(0, 6)}`;
  try {
    await page.route('**/api/admin/file-shares', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { shares: [] } })
        : route.fallback()
    );
    await page.goto(`/admin/file-shares`);
    await expect(page.getByRole('heading', { name: 'File shares', exact: true })).toBeVisible();
    await expect(page.getByText('No shares registered yet.')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.unroute('**/api/admin/file-shares');

    await page.getByRole('button', { name: '+ New share' }).click();
    await page.getByLabel('Protocol').selectOption('sftp');
    await page.getByLabel('Name').fill(name);
    await page.getByLabel('Host', { exact: true }).fill('files.corp.example');
    await page.getByLabel('Root path').fill('/srv/reports');
    // why: pasted bare, as some tools print it, to see it pinned normalized.
    await page
      .getByLabel('Host key fingerprint (SHA256)')
      .fill(`${FINGERPRINT.slice('SHA256:'.length)}=`);
    await expect(page.getByText(`Pinned as ${FINGERPRINT}`)).toBeVisible();
    await shot(page, testInfo, 'file-shares-01-sftp-draft-pinned');

    await page.getByRole('button', { name: 'Create share' }).click();
    const row = page.getByRole('listitem').filter({ hasText: name });
    await expect(row).toBeVisible();

    await row.getByRole('link', { name: 'Manage' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
    const status = page.getByTestId('host-key-status');
    await expect(status).toContainText('SSH host key on file');
    await expect(status).toContainText(FINGERPRINT);
    await expect(page.getByLabel('Host key fingerprint (SHA256)')).toHaveValue(FINGERPRINT);
    await shot(page, testInfo, 'file-shares-02-key-on-file');

    await page.setViewportSize(MOBILE_VIEWPORT);
    await expect(status).toBeVisible();
    await expect(page.getByLabel('Host key fingerprint (SHA256)')).toBeVisible();
    await shot(page, testInfo, 'file-shares-03-mobile');
  } finally {
    const listed: { shares: { id: string; name: string }[] } = await (
      await page.request.get('/api/admin/file-shares')
    ).json();
    for (const share of listed.shares.filter((share) => share.name === name)) {
      expect((await page.request.delete(`/api/admin/file-shares/${share.id}`)).ok()).toBe(true);
    }
  }
});
