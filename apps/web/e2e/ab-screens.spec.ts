/**
 * The same high-use screens, captured the same way, for a before/after
 * comparison of a look that changed — a dev aid, not part of the suite or
 * CI (`playwright.config.ts` ignores it unless `E2E_AB` is set). Run it on
 * the commit before a change and on the one after:
 *
 *   E2E_AB=before npx playwright test ab-screens.spec.ts --project=desktop-light
 *   E2E_AB=after  npx playwright test ab-screens.spec.ts --project=desktop-light
 *
 * Each run writes test-results/ab/<label>/<width>-<theme>/<screen>.png: a
 * desktop and a phone width, each light and dark. What the screens show is staged the same on every run — fixed
 * names, the stand-in model's fixed reply — so the two sets differ only
 * where the look did.
 *
 * The screens: a chat with the menu beside it, the Artifacts and Memory
 * pages, the agents list, a new agent's setup, an existing agent and its
 * editor, the Code index, a code project and a code chat, Home, Connectors,
 * Preferences and the chat projects.
 */

import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { createAgent } from './support/agents';
import { createChat, send } from './support/chat';
import { setUpCode, stageCodeProject } from './support/code-host';
import { settled } from './support/settle';

// Adding a model to the roster, and connecting a code host for the org, are an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const WIDTHS = [
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
  { name: 'phone', viewport: { width: 390, height: 844 } },
];

const LABEL = process.env.E2E_AB || 'after';
const OUT = path.join(import.meta.dirname, '..', 'test-results', 'ab', LABEL);
/** The first hit on a route compiles it (`next dev` builds lazily). */
const COLD = { timeout: 60_000 };

interface Screen {
  name: string;
  path: string;
  /** What says the screen has drawn. */
  ready: (page: Page) => ReturnType<Page['getByRole']>;
}

/**
 * The page as it will stay: a screen that sends the person on (Home to
 * their landing page) navigates under the first look, so that look is
 * taken again once the navigation has landed.
 */
async function drawn(page: Page): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await page.waitForLoadState('load');
      // The dev server's own badge is not the app's.
      await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
      await settled(page);
      return;
    } catch (error) {
      if (attempt >= 3) throw error;
    }
  }
}

async function capture(page: Page, screens: Screen[]): Promise<void> {
  for (const width of WIDTHS) {
    await page.setViewportSize(width.viewport);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const screen of screens) {
        await page.goto(screen.path);
        await expect(screen.ready(page).first()).toBeVisible(COLD);
        // The dev server's own badge is not the app's.
        await drawn(page);
        await page.screenshot({
          path: path.join(OUT, `${width.name}-${theme}`, `${screen.name}.png`),
          fullPage: true,
          // A clock time on the page differs between two runs and is not the look.
          mask: [page.getByText(/expires .*\d{1,2}:\d{2}/)],
          maskColor: '#9ca3af',
        });
      }
    }
  }
}

test('the high-use screens, light and dark', async ({ page, person: _person, request }) => {
  test.setTimeout(600_000);
  // --- Staged the same on every run. ---
  const modelId = await setUpCode(page, request, 'ab');
  const chatId = await createChat(page.request, { llmModelId: modelId, title: 'Quarterly review' });
  await send(page.request, chatId, 'Summarize the quarterly review for me.', modelId);
  const agentId = await createAgent(page.request, {
    name: 'Invoice triage (ab)',
    instructions: 'Read new invoices and flag the ones over budget.',
    llmModelId: modelId,
  });
  const { projectId, chatIds } = await stageCodeProject(page.request, {
    name: 'Billing service',
    description: 'Invoices, dunning and the nightly jobs.',
    instructions: '',
    repository: 'acme/billing-service',
    branch: 'main',
    chats: ['Why does the invoice job retry?'],
    llmModelId: modelId,
  });

  const heading =
    (name: string | RegExp, level = 1) =>
    (p: Page) =>
      p.getByRole('heading', { name, level });
  await capture(page, [
    {
      name: '01-chat',
      path: `/chat/${chatId}`,
      ready: (p) => p.getByRole('textbox', { name: 'Message' }),
    },
    { name: '02-chat-artifacts', path: '/chat/artifacts', ready: heading('Artifacts') },
    { name: '03-chat-memory', path: '/chat/memory', ready: heading('Memory') },
    { name: '04-agents', path: '/agents', ready: heading('Bots') },
    { name: '05-agent-new', path: '/agents/new', ready: (p) => p.getByRole('main') },
    { name: '06-agent', path: `/agents/${agentId}`, ready: (p) => p.getByRole('main') },
    { name: '07-code', path: '/code', ready: heading('Code') },
    { name: '08-code-project', path: `/code/${projectId}`, ready: heading('Billing service') },
    {
      name: '09-code-chat',
      path: `/chat/${chatIds[0]}`,
      ready: (p) => p.getByRole('textbox', { name: 'Message' }),
    },
    { name: '10-home', path: '/home', ready: (p) => p.getByRole('main') },
    { name: '11-connectors', path: '/connectors', ready: heading('Connect what you use') },
    { name: '12-preferences', path: '/preferences', ready: (p) => p.getByRole('main') },
    { name: '13-chat-projects', path: '/chat/projects', ready: (p) => p.getByRole('main') },
    {
      name: '14-agent-watches',
      path: `/agents/${agentId}?tab=watches`,
      ready: (p) => p.getByRole('main'),
    },
  ]);
});
