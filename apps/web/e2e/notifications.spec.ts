/**
 * why: the feed's rules are not pressed through here. What it shows and each
 * press sends are app/(app)/notifications/notifications-list.model.test.ts's;
 * the feed newest first and somebody else's rows never shown are
 * app/api/notifications/route.test.ts's.
 *
 * why: the notifications are the app's own. A colleague shares agents with
 * the person through each agent's access route (e2e/support/share-agents.ts),
 * and one is marked read through the feed's route, as its menu does.
 */

import path from 'node:path';
import { test, expect } from './fixtures';
import { shareAgentsWith } from './support/share-agents';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');

test('the feed renders, and Mark all as read sticks', async ({
  page,
  request,
  person,
}, testInfo) => {
  const [oldest, middle, newest] = await shareAgentsWith(request, person, [
    'Oldest: triage',
    'Middle: reply drafts',
    'Newest: duplicates',
  ]);
  const markedRead = await page.request.post('/api/notifications', {
    data: { ids: [oldest.notificationId] },
  });
  expect(markedRead.ok()).toBe(true);

  await page.goto('/notifications');
  // why: a reload can leave a streamed copy of the count in the page for a
  // moment, hidden (AGENTS.md, "Pitfalls"): only the one shown counts.
  const unread = (text: string) => page.getByText(text, { exact: true }).filter({ visible: true });
  const headlines = page.getByText(/shared the bot "(Oldest|Middle|Newest):/);
  await expect(headlines).toHaveText([newest.headline, middle.headline, oldest.headline]);
  await expect(unread('2 unread')).toBeVisible();
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, 'notifications-01-feed.png'),
    fullPage: true,
  });

  // why: on a cold dev server the first click can land before hydration, and
  // the route compiles on its first hit. The press is retried until the
  // request has been answered (the button hides on any answer).
  await expect(async () => {
    const button = page.getByRole('button', { name: 'Mark all as read' });
    if ((await button.count()) === 0) await page.reload();
    const marked = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/notifications') && response.request().method() === 'POST',
      { timeout: 5_000 }
    );
    await button.click({ timeout: 2_000 });
    expect((await marked).ok()).toBe(true);
  }).toPass({ timeout: 30_000 });
  await page.reload();
  await expect(unread('2 unread')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0);
});
