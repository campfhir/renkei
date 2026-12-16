/**
 * invariant: each test gets a fresh subject and session from the sign-in route,
 * enrolled through the delegate the suite's server runs in-process
 * (e2e/support/person.ts), so the KeyGuard has nothing to show. The page's
 * context carries the person's cookie, so a test stages what it needs through
 * the routes the UI calls, with `page.request`.
 *
 * why: nobody else has the subject, so tests run in parallel, across projects,
 * without racing on one another's rows or "empty" states, and nothing needs
 * forgetting afterwards.
 */

import { test as base, expect } from '@playwright/test';
import { APP_BASE_URL } from './constants';
import { createPerson, signIn, type Person } from './support/person';

export type E2EPerson = Person;

export const test = base.extend<{ person: E2EPerson; roles: string[] }>({
  roles: [['renkei-user'], { option: true }],
  // eslint-disable-next-line no-empty-pattern
  baseURL: async ({}, use) => use(APP_BASE_URL),
  person: async ({ page, request, roles }, use, testInfo) => {
    const person = await createPerson(request, {
      displayName: `E2E Tester ${testInfo.project.name.replace('desktop-', '')}`,
      roles,
    });
    await signIn(page.context(), person);
    await use(person);
  },
});

export { expect };
