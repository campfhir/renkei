/**
 * The chat's Tools dialog shows the connectors it asks the server for when
 * it first opens (GET /api/chat/tools), and its Tool permissions dialog what
 * the person has answered for its tools (GET …/chats/:id/tool-answers). Each
 * answer is the first thing to hit its route: half a second on a
 * production build, several on a dev server that compiles the route on
 * first sight — longer than an assertion's own five-second wait. A spec
 * that looks at either opens the dialog through here, and looks once it
 * has arrived.
 *
 * Only the first opening of Tools on a page asks; opened again it shows
 * what it has.
 */

import type { Page } from '@playwright/test';

async function openAndAwait(
  page: Page,
  open: () => Promise<void>,
  answered: (pathname: string) => boolean
): Promise<void> {
  const arrived = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' && answered(new URL(response.url()).pathname)
  );
  await open();
  await arrived;
}

/** Opens the dialog and waits for its list of connectors. */
export function openToolsDialog(page: Page, open: () => Promise<void>): Promise<void> {
  return openAndAwait(page, open, (pathname) => pathname === '/api/chat/tools');
}

/** Opens a chat's Tool permissions from its "More" menu and waits for what it lists. */
export function openToolPermissions(page: Page): Promise<void> {
  return openAndAwait(
    page,
    async () => {
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Tool permissions' }).click();
    },
    (pathname) => pathname.endsWith('/tool-answers')
  );
}
