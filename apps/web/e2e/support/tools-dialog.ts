/**
 * why: the dialog shows what it asks the server for when it first opens:
 * the connectors (GET /api/chat/tools) and, in a chat, the person's
 * answers for its tools (GET …/chats/:id/tool-answers). Each answer is the
 * first thing to hit its route: half a second on a production build,
 * several on a dev server that compiles the route on first sight, longer
 * than an assertion's own five-second wait. A spec that looks at either
 * opens the dialog through here, and looks once it has arrived.
 *
 * invariant: only the first opening on a page asks; a dialog opened again
 * shows what it has.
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

export function openToolsDialog(page: Page, open: () => Promise<void>): Promise<void> {
  return openAndAwait(page, open, (pathname) => pathname === '/api/chat/tools');
}

export function openToolPermissions(page: Page, open: () => Promise<void>): Promise<void> {
  return openAndAwait(page, open, (pathname) => pathname.endsWith('/tool-answers'));
}
