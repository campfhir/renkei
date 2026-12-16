/**
 * vendor: Chrome refuses the Push API in any context it treats as
 * incognito-like (crbug.com/401439), which Playwright's default browser
 * contexts are, and there is no way to feature-detect around it. So only the
 * browser's own subscribe() and getSubscription() are stood in for, with a
 * canned subscription object. The service worker registration, the public-key
 * fetch and the POSTs to /push/subscribe and /unsubscribe go through the real
 * Preferences UI to the real server.
 *
 * why: no route reads the stored subscription back, so what the server was
 * handed, and that it took it, is the assertion.
 */

import type { Page, Request } from '@playwright/test';
import { test, expect } from './fixtures';
import { painted } from './support/settle';

const FAKE_ENDPOINT = 'https://fake-push-service.example.test/subscription-abc';

async function mockPushManager(page: Page): Promise<void> {
  // why: assigned with defineProperty, not a direct prototype write. A fake
  // subscription cannot satisfy PushSubscription's full DOM interface (getKey,
  // options, expirationTime, none of which anything here reads), and
  // PropertyDescriptor.value is untyped.
  await page.addInitScript(
    ({ endpoint }) => {
      if (!('PushManager' in window)) return;
      const subscriptionJson = {
        endpoint,
        keys: { p256dh: 'fake-p256dh-value', auth: 'fake-auth-value' },
      };
      let current: typeof subscriptionJson | null = null;
      Object.defineProperty(window.PushManager.prototype, 'subscribe', {
        value: () => {
          current = subscriptionJson;
          return Promise.resolve({
            endpoint,
            toJSON: () => subscriptionJson,
            unsubscribe: () => {
              current = null;
              return Promise.resolve(true);
            },
          });
        },
      });
      Object.defineProperty(window.PushManager.prototype, 'getSubscription', {
        value: () =>
          Promise.resolve(
            current
              ? {
                  endpoint: current.endpoint,
                  toJSON: () => current,
                  unsubscribe: () => Promise.resolve(true),
                }
              : undefined
          ),
      });
    },
    { endpoint: FAKE_ENDPOINT }
  );
}

const isPush = (request: Request, path: 'subscribe' | 'unsubscribe') =>
  request.method() === 'POST' && new URL(request.url()).pathname === `/api/push/${path}`;

test('flipping the switch on subscribes this device and records it, off removes it @smoke', async ({
  page,
  context,
  person: _person,
}) => {
  await context.grantPermissions(['notifications']);
  await mockPushManager(page);

  await page.goto(`/preferences/notifications`);
  const checkbox = page.getByRole('checkbox', { name: /Show system notifications/i });
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();

  // why: not .check(). The box is a controlled input whose onChange does async
  // work (fetch the VAPID key, subscribe, POST it) before React flips
  // `checked`, so .check()'s click-then-verify can see it unchanged. A plain
  // click plus a retrying assertion gives that chain room to land.
  const subscribed = page.waitForResponse((response) => isPush(response.request(), 'subscribe'));
  await checkbox.click();
  await expect(checkbox).toBeChecked({ timeout: 10_000 });
  const subscribe = await subscribed;
  expect(subscribe.ok()).toBe(true);
  expect(subscribe.request().postDataJSON()).toMatchObject({
    endpoint: FAKE_ENDPOINT,
    keys: { p256dh: 'fake-p256dh-value', auth: 'fake-auth-value' },
  });

  const unsubscribed = page.waitForResponse((response) =>
    isPush(response.request(), 'unsubscribe')
  );
  await checkbox.click();
  await expect(checkbox).not.toBeChecked({ timeout: 10_000 });
  const unsubscribe = await unsubscribed;
  expect(unsubscribe.ok()).toBe(true);
  expect(unsubscribe.request().postDataJSON()).toMatchObject({ endpoint: FAKE_ENDPOINT });
});

test('with the switch left off, nothing gets subscribed', async ({
  page,
  context,
  person: _person,
}) => {
  await context.grantPermissions(['notifications']);
  await mockPushManager(page);
  const subscribes: string[] = [];
  const keys: string[] = [];
  page.on('request', (request) => {
    if (isPush(request, 'subscribe')) subscribes.push(request.url());
    if (new URL(request.url()).pathname === '/api/push/public-key') keys.push(request.url());
  });

  await page.goto(`/preferences/notifications`);
  const checkbox = page.getByRole('checkbox', { name: /Show system notifications/i });
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();

  // why: DesktopNotifications' mount-time self-heal
  // (components/desktop-notifications.tsx) waits on the service worker before
  // it would fetch the push key and subscribe. Once the worker is ready and the
  // page has painted since, it has had its chance, and found nothing to heal.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await painted(page);
  expect(keys).toEqual([]);
  expect(subscribes).toEqual([]);
});
