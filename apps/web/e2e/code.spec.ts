/**
 * why: the sandbox worker and Bitbucket are both the stub in sandbox-stub.mjs
 * (the app is pointed at it for both), so nothing here needs the network.
 * desktop-dark runs the old `mobile` project's paths at phone width.
 *
 * invariant: the checkout is cloned by the chat's first turn, whose stand-in
 * model (e2e/llm-stub.mjs) deletes a file and commits: the steps the
 * transcript shows.
 *
 * why: rules live beside the components, not here: the new-space form and
 * "Create repository" (new-code-space.model.test.ts), the Commit dialog
 * (commit-dialog.model.test.ts), the tree (repo-tree.model.test.ts), Add
 * files (add-files-modal.model.test.ts) and the branch picker
 * (branch-switcher.model.test.ts), under app/(app)/code/_components/, and the
 * upload queue (components/uploads/upload-queue.model.test.ts).
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { devices, type Browser, type Page, type TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { APP_BASE_URL } from './constants';
import { signIn, type Person } from './support/person';
import { toolStep, removeModel, scripted } from './support/stub-model';
import { askAndWait, setUpCode, stageCodeSpace } from './support/code-host';
import { openToolsDialog } from './support/tools-dialog';
import { hydrated } from './support/settle';
import { importedTheme, vsCodeTheme } from './support/code-themes';
import { reviewShot } from './support/screens';

// why: the stand-in model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const MOBILE_VIEWPORT = { width: 390, height: 844 };

const QUESTION = 'Why does the invoice job retry forever?';
const DELETED = 'src/index.ts';
const TURN = scripted(QUESTION, [
  toolStep('code_delete_file', { path: DELETED }),
  toolStep('code_git_commit', {
    message: 'Cap invoice retries at MAX_ATTEMPTS',
    newBranch: 'fix/retry-cap',
  }),
]);

interface Ids {
  seededSpaceId: string;
  seededChatId: string;
  seededName: string;
  seededChatTitle: string;
  newName: string;
  createdRepoName: string;
  createdRepoSlug: string;
  modelId: string;
}

/**
 * why: staged with no instructions of its own, so the page offers the
 * developer's brief.
 */
async function stage(
  page: Page,
  request: import('@playwright/test').APIRequestContext,
  testInfo: TestInfo
): Promise<Ids> {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await setUpCode(page, request, tag);
  const names = {
    seededName: `Billing service (${tag})`,
    seededChatTitle: `Why does the invoice job retry? (${tag})`,
    newName: `Notifications gateway (${tag})`,
    // why: its own space, so it never collides with the browsed-repo one.
    createdRepoName: `Analytics pipeline (${tag})`,
    createdRepoSlug: `analytics-pipeline-${tag}`,
  };
  const { spaceId, chatIds } = await stageCodeSpace(page.request, {
    name: names.seededName,
    description: 'Invoices, dunning and the nightly jobs.',
    instructions: '',
    repository: 'acme/billing-service',
    branch: 'main',
    chats: [names.seededChatTitle],
    llmModelId: modelId,
  });
  return { ...names, seededSpaceId: spaceId, seededChatId: chatIds[0], modelId };
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * invariant: a phone here is a Chromium device (touch, a phone's viewport and
 * user agent), in a context of its own.
 */
async function phonePage(browser: Browser, person: Person): Promise<Page> {
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    ...devices['Pixel 7'],
    baseURL: APP_BASE_URL,
  });
  await signIn(context, person);
  return context.newPage();
}

/**
 * invariant: `plain` leaves out the model's delete and commit, so the turn is
 * the clone alone.
 */
async function runFirstTurn(page: Page, ids: Ids, plain = false): Promise<void> {
  await askAndWait(page.request, ids.seededChatId, {
    text: plain ? QUESTION : TURN,
    llmModelId: ids.modelId,
  });
}

test.describe('code spaces', () => {
  let ids: Ids;
  test.beforeEach(async ({ page, request, person: _person }, testInfo) => {
    test.setTimeout(240_000);
    ids = await stage(page, request, testInfo);
    if (testInfo.project.name === 'desktop-dark') await page.setViewportSize(MOBILE_VIEWPORT);
  });
  test.afterEach(async ({ page }) => {
    await removeModel(page.request, ids.modelId);
  });

  test('index, menu, new space, space page, chat, delete @smoke', async ({ page }, testInfo) => {
    // why: desktop-dark is the phone the old `mobile` project was, as a
    // resized viewport.
    const mobile = testInfo.project.name === 'desktop-dark';
    const shot = (name: string) =>
      reviewShot(page, {
        path: path.join(
          import.meta.dirname,
          '..',
          'test-results',
          'screens',
          testInfo.project.name,
          name
        ),
        fullPage: false,
      });
    const menu = page.getByRole('navigation', { name: 'Application' });
    // why: the menu lists the same space and chat, so these steps look at the
    // page's own column.
    const main = page.getByRole('main');
    const openMenu = async () => {
      if (mobile) await page.getByRole('button', { name: 'Open menu' }).click();
    };
    const sectionOf = (name: string) =>
      main.locator('section', { has: page.getByRole('heading', { level: 2, name }) });
    // invariant: the space page shows one tab at a time (space-view.tsx).
    const openTab = async (name: string) => {
      await main.getByRole('tab', { name }).click();
      await expect(main.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    };

    await page.goto(`/code`);
    await expect(page.getByRole('heading', { level: 1, name: 'Code' })).toBeVisible();
    const seededRow = main.getByRole('link', { name: ids.seededName });
    await expect(seededRow).toBeVisible();
    // why: a table row from `sm` up, a card below it.
    await expect(
      main
        .locator('tr, li')
        .filter({ has: page.getByRole('link', { name: ids.seededName }) })
        .filter({ visible: true })
        .first()
    ).toContainText('acme/billing-service');
    await expect(page.getByRole('link', { name: 'New code space' }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot('code-index.png');

    await seededRow.click();
    // why: first hit on a space page in this test: dev-mode's on-demand
    // compile can outrun the default assertion timeout.
    await expect(page.getByRole('heading', { level: 1, name: ids.seededName })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('Your code space')).toBeVisible();
    // why: the seeded chat's creation started the clone in the background
    // (lib/code/checkout.ts) and the Repository card follows it; the layout
    // is measured below, so it settles on Ready first.
    await expect(sectionOf('Repository').getByText('Ready')).toBeVisible({ timeout: 15_000 });
    // invariant: a code space keeps no files of its own, has a toolset of its
    // own (the picker in its header, which its chats start from), and
    // describes itself through its README.
    await expect(main.getByRole('button', { name: 'Add files' })).toHaveCount(0);

    await main.getByRole('button', { name: 'More', exact: true }).click();
    await expect(main.getByRole('menuitem', { name: 'Tools' })).toBeVisible();
    await expect(main.getByRole('menuitem', { name: 'Download offline copy' })).toBeVisible();
    await expect(main.getByRole('menuitem', { name: 'Share' })).toBeVisible();
    await shot('code-space-menu.png');

    await openToolsDialog(page, () => main.getByRole('menuitem', { name: 'Tools' }).click());
    const toolsDialog = page.getByRole('dialog', { name: 'Tools' });
    await expect(toolsDialog.getByText(/Connectors chats in this space start with/)).toBeVisible();
    await expect(toolsDialog.getByRole('checkbox', { name: /Bitbucket/ })).toBeChecked();
    await expect(toolsDialog.getByRole('checkbox', { name: /Bitbucket/ })).toBeDisabled();
    await shot('code-space-tools.png');
    await page.keyboard.press('Escape');
    await expect(toolsDialog).toHaveCount(0);
    await expect(main.getByLabel('Description')).toHaveCount(0);
    await expect(
      main.getByRole('heading', { level: 2, name: 'Chats in this space' })
    ).toBeVisible();
    await expect(main.getByRole('link', { name: ids.seededChatTitle })).toBeVisible();
    // why: the tabs are ordered by how often each part is touched: Chats
    // first (what the page is opened for), then Repository, Knowledge and
    // Settings.
    await expect(main.getByRole('tab')).toHaveText([
      /^Chats/,
      'Repository',
      'Knowledge',
      'Settings',
    ]);
    const level2 = () => main.getByRole('heading', { level: 2 }).allTextContents();
    const at = (headings: string[], name: string) =>
      headings.findIndex((text) => text.startsWith(name));
    const onChats = await level2();
    expect(at(onChats, 'Chats in this space')).toBeGreaterThan(at(onChats, 'Repository'));
    expect(at(onChats, 'Pull requests')).toBe(-1);
    await openTab('Repository');
    const readme = sectionOf('README');
    await expect(readme.getByRole('heading', { name: 'Billing service' })).toBeVisible();
    await expect(readme.getByRole('heading', { name: 'Running it' })).toBeVisible();
    await expect(sectionOf('Environment')).toBeVisible();
    await shot('code-space-repository.png');
    const onRepository = await level2();
    expect(at(onRepository, 'Chats in this space')).toBe(-1);
    expect(at(onRepository, 'Environment')).toBeGreaterThan(at(onRepository, 'Pull requests'));
    expect(at(onRepository, 'README')).toBeGreaterThan(at(onRepository, 'Environment'));

    const pullsBox = async () => (await sectionOf('Pull requests').boundingBox())!;
    const commitsBox = async () => (await sectionOf('Commits').boundingBox())!;
    if (!mobile) {
      expect((await commitsBox()).x).toBeGreaterThan((await pullsBox()).x + 100);
      expect(Math.abs((await commitsBox()).y - (await pullsBox()).y)).toBeLessThan(2);
      const wide = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 844 });
      expect((await commitsBox()).y).toBeGreaterThan((await pullsBox()).y + 10);
      await expectNoHorizontalOverflow(page);
      await shot('code-space-phone.png');
      await page.setViewportSize(wide);
    } else {
      expect((await commitsBox()).y).toBeGreaterThan((await pullsBox()).y + 10);
    }

    const readmeBody = readme.getByTestId('space-readme-body');
    await expect(readmeBody).not.toHaveAttribute('data-expanded', 'true');
    await readme.getByRole('button', { name: 'Read more' }).click();
    await expect(readmeBody).toHaveAttribute('data-expanded', 'true');
    await readme.getByRole('button', { name: 'Show less' }).click();
    await readme.getByRole('heading', { level: 2, name: 'README' }).click();
    await expect(readme.getByRole('heading', { name: 'Running it' })).toBeHidden();
    await expect(readme.getByRole('heading', { level: 2, name: 'README' })).toBeVisible();
    await shot('code-space-readme-folded.png');
    await readme.getByRole('heading', { level: 2, name: 'README' }).click();
    await expect(readme.getByRole('heading', { name: 'Running it' })).toBeVisible();

    await openTab('Knowledge');
    const memoryTitle = main.getByRole('heading', { level: 2, name: 'Memory' });
    const memoryNote = main.getByText("Notes the assistant keeps across this space's chats.");
    expect((await memoryNote.boundingBox())!.y).toBeGreaterThan(
      (await memoryTitle.boundingBox())!.y + 10
    );
    await openTab('Chats');
    const repository = sectionOf('Repository');
    // why: Ready was waited for above; a space with no chat yet reads "Not
    // cloned yet" (the new-space walks below).
    await expect(repository.getByText('acme/billing-service')).toBeVisible();
    await expect(repository.getByText('Ready')).toBeVisible();
    await expect(repository.getByRole('link', { name: 'Open on Bitbucket' })).toHaveAttribute(
      'href',
      'https://bitbucket.org/acme/billing-service'
    );
    // invariant: the space screen carries no file browser. That lives in the
    // code pane beside a chat.
    await expect(main.getByRole('tree', { name: 'Files' })).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await shot('code-space-ready.png');

    await main.getByRole('link', { name: 'Back to Code' }).click();
    await expect(page).toHaveURL(new RegExp(`/code$`));
    await seededRow.click();
    await expect(page.getByRole('heading', { level: 1, name: ids.seededName })).toBeVisible();

    await runFirstTurn(page, ids);
    await page.reload();
    await expect(repository.getByText('Ready')).toBeVisible();
    await expect(repository.getByText(/4\.1 MB on the sandbox/)).toBeVisible();
    await shot('code-space-ready.png');

    // invariant: Code has no "+" of its own in the menu: the Code page's
    // button makes spaces, and the spaces are listed there. A chat is listed
    // in the menu once it has started, among the person's chats, marked as a
    // code chat and naming its space beneath its title.
    await openMenu();
    const codeEntry = menu.getByRole('link', { name: 'Code', exact: true });
    await expect(codeEntry).toBeVisible();
    await expect(codeEntry.locator('svg')).toHaveCount(1);
    await expect(menu.getByRole('link', { name: 'Spaces', exact: true })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'New code space' })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: ids.seededName, exact: true })).toHaveCount(0);
    const chatRow = menu.getByRole('link', { name: ids.seededChatTitle });
    await expect(chatRow).toBeVisible();
    await expect(chatRow.locator('[data-kind="code"]')).toHaveCount(1);
    await expect(chatRow.getByText(ids.seededName)).toBeVisible();
    if (!mobile) await shot('code-menu.png');
    if (mobile) await page.getByRole('button', { name: 'Close menu' }).click();

    await openTab('Knowledge');
    const about = sectionOf('Instructions');
    await expect(about.getByLabel(/^Instructions/)).toHaveValue(/test-first/);
    await shot('code-space-knowledge.png');
    await expect(about.getByText(/not saved yet/)).toBeVisible();
    // why: a save re-renders the whole space page: room for a busy dev
    // server.
    await about.getByRole('button', { name: 'Save' }).click();
    await expect(about.getByText('Saved.')).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await expect(about.getByLabel(/^Instructions/)).toHaveValue(/test-first/);
    await expect(about.getByText(/not saved yet/)).toHaveCount(0);

    await openTab('Repository');
    const environment = sectionOf('Environment');
    await expect(environment.getByText('No environment variables.')).toBeVisible();
    await environment.getByRole('button', { name: 'Add .env' }).click();
    await environment
      .getByLabel('.env contents')
      .fill(
        'NPM_TOKEN=npm_secret_value_123\nDATABASE_URL=postgres://u:p@db/app\nexport DEBUG=1\nthis line is broken\n'
      );
    await environment.getByRole('button', { name: 'Save' }).click();
    await expect(environment.getByText('NPM_TOKEN')).toBeVisible();
    await expect(environment.getByText('DATABASE_URL')).toBeVisible();
    await expect(environment.getByText('DEBUG')).toBeVisible();
    await expect(environment.getByText(/Not read from the pasted \.env: line 4/)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('npm_secret_value_123')).toHaveCount(0);
    await expect(page.getByText('postgres://u:p@db/app')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await shot('code-space-env.png');

    page.once('dialog', (dialog) => void dialog.accept());
    await environment
      .getByRole('listitem')
      .filter({ hasText: 'DEBUG' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(environment.getByText('DEBUG')).toHaveCount(0);
    await environment.getByRole('button', { name: 'Replace .env' }).click();
    await environment.getByLabel('.env contents').fill('API_BASE_URL=https://api.example.test\n');
    await environment.getByRole('button', { name: 'Save' }).click();
    await expect(environment.getByText('API_BASE_URL')).toBeVisible();
    await expect(environment.getByText('NPM_TOKEN')).toHaveCount(0);

    await main.getByRole('button', { name: 'New chat' }).click();
    // why: first hit on the chat page in this test and, beside it, the code
    // pane's own bundle: dev-mode's on-demand compile can outrun the default
    // assertion timeout.
    await expect(page.getByRole('heading', { name: `New chat in ${ids.seededName}` })).toBeVisible({
      timeout: 30_000,
    });
    const crumb = main.getByRole('link', { name: ids.seededName });
    await expect(crumb).toHaveAttribute('href', `/code/${ids.seededSpaceId}`);
    await expect(main.getByRole('link', { name: 'Back to space' })).toHaveAttribute(
      'href',
      `/code/${ids.seededSpaceId}`
    );
    // why: the code pane opens beside a code chat on a wide screen and
    // narrows the chat's column into its compact title bar. These steps are
    // about that bar's own buttons, so the pane is put away first.
    if (!mobile) {
      await main.getByRole('button', { name: 'Hide the code' }).click();
      await expect(main.getByRole('tablist', { name: 'Open files' })).toHaveCount(0);
    }
    await expectNoHorizontalOverflow(page);
    await shot('code-chat-new.png');

    // why: on a phone the title bar keeps Tools and folds the rest into
    // "More".
    const action = async (name: string) => {
      if (mobile) {
        await main.getByRole('button', { name: 'More' }).click();
        await main.getByRole('menuitem', { name, exact: true }).click();
      } else await main.getByRole('button', { name }).click();
    };

    await action('Add files');
    const filesDialog = page.getByRole('dialog', { name: 'Add files' });
    await expect(filesDialog.getByText(/land as untracked files/)).toBeVisible();
    await filesDialog.getByLabel('Folder (optional)').fill('docs');
    await filesDialog.locator('input[type="file"]').setInputFiles({
      name: 'notes.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# Notes\n'),
    });
    await expect(filesDialog.getByText('notes.md')).toBeVisible();
    await shot('code-chat-add-files.png');
    await filesDialog.getByRole('button', { name: 'Add to repository' }).click();

    await expect(
      filesDialog
        .getByTestId('upload-table')
        .getByRole('listitem')
        .filter({ hasText: 'docs/notes.md' })
    ).toContainText('Added');
    await filesDialog.getByRole('button', { name: 'Done' }).click();

    if (mobile) await main.getByRole('button', { name: 'More' }).click();
    const changes = mobile
      ? main.getByRole('menuitem', { name: 'Changes' })
      : main.getByRole('button', { name: 'Changes' });
    await expect(changes).toContainText('+3');
    await expect(changes).toContainText('−1');
    await changes.click();
    const changesDialog = page.getByRole('dialog', { name: 'Changes' });
    await expect(changesDialog.getByText('src/billing.ts')).toBeVisible();
    await expect(changesDialog.getByText(/MAX_ATTEMPTS/).first()).toBeVisible();
    await expect(
      changesDialog.getByRole('button', { name: 'Ask the chat to open a pull request' })
    ).toBeVisible();
    await shot('code-chat-changes.png');
    await changesDialog.getByRole('button', { name: 'Close' }).click();
    await action('Environment');
    const envDialog = page.getByRole('dialog', { name: 'Environment' });
    await expect(envDialog.getByText('API_BASE_URL')).toBeVisible();
    await shot('code-chat-env.png');
    await envDialog.getByRole('button', { name: 'Close' }).click();
    await main.getByRole('link', { name: 'Back to space' }).click();
    await expect(page.getByRole('heading', { level: 1, name: ids.seededName })).toBeVisible();
    await expect(main.getByRole('link', { name: ids.seededChatTitle })).toBeVisible();

    // why: the checkout was prepared when the chat was created, so the turn
    // has no clone step and its work fold holds the model's own calls. The
    // commit is lifted out of the fold as a milestone card of its own.
    await main.getByRole('link', { name: ids.seededChatTitle }).click();
    await expect(main.getByText(QUESTION)).toBeVisible();
    const work = main.locator('details.chat-fold:not([data-milestone])').first();
    await expect(work).toContainText('1 tool call');
    await expect(work).not.toContainText('Cloned the repository');
    await work.locator('> summary').click();
    const steps = work.locator('ol > li > details.chat-fold');

    const deleteStep = steps.filter({ hasText: `Deleted ${DELETED}` });
    await expect(deleteStep).toBeVisible();
    await deleteStep.locator('> summary').click();

    await expect(deleteStep.locator('> summary')).toContainText(`Deleted ${DELETED}`);
    await expect(deleteStep.locator('pre', { hasText: `Deleted ${DELETED}` })).toBeVisible();
    const commitCard = main.locator('details[data-milestone="code_git_commit"]');
    await expect(commitCard).toBeVisible();
    await expect(commitCard).toContainText('Committed');
    await expect(commitCard).toContainText(/c0ffee\d+/);
    await expect(main.getByText('Calling', { exact: false })).toHaveCount(0);
    await shot('code-chat-transcript.png');
    if (!mobile) {
      const wide = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(deleteStep).toBeVisible();
      await expect(deleteStep.locator('pre', { hasText: `Deleted ${DELETED}` })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await shot('code-chat-transcript-phone.png');
      await page.setViewportSize(wide);
    }
    await main.getByRole('link', { name: 'Back to space' }).click();
    await expect(page.getByRole('heading', { level: 1, name: ids.seededName })).toBeVisible();

    await page.goto(`/code/new`);
    await expect(page.getByRole('heading', { level: 1, name: 'New code space' })).toBeVisible();
    await expect(page.getByText('Connect Bitbucket first')).toHaveCount(0);
    const create = page.getByRole('button', { name: 'Create space' });
    await expect(create).toBeDisabled();
    await page.getByLabel(/^Name/).filter({ visible: true }).fill(ids.newName);
    const workspacePick = page.getByRole('combobox', { name: /^Workspace/ });
    await expect(workspacePick).toBeEnabled({ timeout: 15_000 });
    await workspacePick.selectOption('acme');
    const projectPick = page.getByRole('combobox', { name: /^Project/ });
    await expect(projectPick).toBeEnabled({ timeout: 15_000 });
    await projectPick.selectOption('NOTIF');
    const repoList = page.getByRole('list', { name: 'Repositories' });
    await expect(repoList.getByText('acme/notifications-gateway')).toBeVisible();
    await expect(repoList.getByText('acme/billing-service')).toHaveCount(0);
    await shot('code-new-browse.png');
    await repoList.getByRole('button', { name: /notifications-gateway/ }).click();
    await expect(page.getByText('acme/notifications-gateway')).toBeVisible();
    await expect(page.getByLabel('Branch (optional)')).toHaveAttribute('placeholder', 'develop');
    await page.getByLabel(/^\.env/).fill('SENDGRID_KEY=sg_live_abc\n');

    await expect(page.getByLabel(/^Instructions/)).toHaveValue(/test-first/);
    await page.getByLabel(/^Instructions/).fill('Run pnpm test before every commit.');
    await expectNoHorizontalOverflow(page);
    await shot('code-new.png');
    await expect(create).toBeEnabled();
    await create.click();
    await expect(page).toHaveURL(new RegExp(`/code/[0-9a-f-]{36}$`));
    await expect(page.getByRole('heading', { level: 1, name: ids.newName })).toBeVisible();
    const newRepo = sectionOf('Repository');
    await expect(newRepo.getByText('acme/notifications-gateway')).toBeVisible();
    await expect(newRepo.getByText('Not cloned yet')).toBeVisible();
    await openTab('Repository');
    const newEnv = sectionOf('Environment');
    await expect(newEnv.getByText('SENDGRID_KEY')).toBeVisible();
    await expect(page.getByText('sg_live_abc')).toHaveCount(0);
    await openTab('Knowledge');
    await expect(page.getByText('Run pnpm test before every commit.')).toBeVisible();

    await openTab('Settings');
    await shot('code-space-settings.png');
    await page.getByRole('button', { name: 'Delete space' }).click();
    await expect(
      page.getByText(/checkout on the sandbox, its environment variables/)
    ).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/code$`));
    await expect(main.getByRole('link', { name: ids.newName })).toHaveCount(0);
    await expect(main.getByRole('link', { name: ids.seededName })).toBeVisible();
  });

  test('the code pane: read, edit, save, commit and push beside the chat', async ({
    page: desktop,
    browser,
    person,
  }, testInfo) => {
    // why: desktop-dark is the phone the old `mobile` project was: a touch
    // device, not just a narrow window, because the pane picks its plain text
    // area by pointer.
    const mobile = testInfo.project.name === 'desktop-dark';
    const page = mobile ? await phonePage(browser, person) : desktop;
    const shot = (name: string) =>
      reviewShot(page, {
        path: path.join(
          import.meta.dirname,
          '..',
          'test-results',
          'screens',
          testInfo.project.name,
          name
        ),
        fullPage: false,
      });
    const main = page.getByRole('main');
    await runFirstTurn(page, ids, true);
    await page.goto(`/chat/${ids.seededChatId}`);
    await expect(page.getByRole('heading', { name: ids.seededChatTitle })).toBeVisible();

    if (mobile) {
      const tabs = main.getByRole('tablist', { name: 'Chat or code' });
      await expect(tabs.getByRole('tab', { name: /Chat/ })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await tabs.getByRole('tab', { name: /Code/ }).click();
      const tree = main.getByRole('tree', { name: 'Files' });
      await expect(tree.getByText('package.json')).toBeVisible({ timeout: 20_000 });
      await expect(main.getByRole('button', { name: /^Commit/ })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await shot('code-pane-mobile-files.png');

      // why: each row's own "More for <name>" button also matches on a loose
      // name; anchoring at the start keeps this the row's own button.
      await tree.getByRole('button', { name: 'src', exact: true }).click();
      await tree.getByRole('button', { name: /^billing\.ts/ }).click();
      const area = main.getByLabel('Contents of src/billing.ts');
      await expect(area).toBeVisible();
      await expect(area).toHaveValue(/MAX_ATTEMPTS/);
      await expect(main.getByRole('toolbar', { name: 'Keys' })).toBeVisible();

      const backdrop = main.locator('.code-area-backdrop.code-themed');
      const colorOf = (text: string) =>
        backdrop
          .locator('.tk', { hasText: text })
          .first()
          .evaluate((element) => getComputedStyle(element).color);
      await expect(backdrop.locator('.tk', { hasText: 'import' }).first()).toBeVisible();
      // why: the grammar arrives a moment after the text does.
      await expect
        .poll(async () => (await colorOf('import')) !== (await colorOf('./util')))
        .toBe(true);
      const save = main.getByRole('button', { name: 'Save to checkout' });
      await expect(save).toBeDisabled();
      await area.focus();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\n// reviewed by hand\n');
      await expect(save).toBeEnabled();
      await expect(tabs.getByRole('tab', { name: /Code/ })).toContainText('1');

      await expect(backdrop.locator('.tk', { hasText: 'reviewed by hand' })).toBeVisible();
      await expect
        .poll(async () => (await colorOf('reviewed by hand')) !== (await colorOf('import')))
        .toBe(true);
      await expectNoHorizontalOverflow(page);
      await shot('code-pane-mobile-editing.png');
      await save.click();
      await expect(save).toBeDisabled();

      await main.getByRole('button', { name: 'Back to files' }).click();
      await main.getByRole('button', { name: /^Commit/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Commit changes' });
      await expect(dialog.getByText('src/billing.ts')).toBeVisible();
      await expect(dialog.getByText('edited here')).toBeVisible();
      await dialog.getByLabel('Message').fill('Note the manual review');
      await shot('code-pane-mobile-commit.png');
      await dialog.getByRole('button', { name: /^Commit 1 file/ }).click();
      const done = page.getByRole('dialog', { name: 'Committed' });
      await expect(done.getByText(/Committed c0ffee/)).toBeVisible();
      await done.getByRole('button', { name: 'Done' }).click();
      await tabs.getByRole('tab', { name: /Chat/ }).click();
      await expect(main.getByText(/You edited/)).toBeVisible();
      await expect(main.getByText(/You committed c0ffee/)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await shot('code-pane-mobile-chat-notes.png');
      return;
    }

    const openFiles = main.getByRole('tablist', { name: 'Open files' });
    await expect(openFiles).toBeVisible();
    // why: first hits on the tree and diff routes in this test: dev-mode's
    // on-demand compile can outrun the default assertion timeout.
    const tree = main.getByRole('tree', { name: 'Files' });
    await expect(tree.getByText('package.json')).toBeVisible({ timeout: 20_000 });
    await expect(main.locator('[data-testid="pane-branch"]')).toContainText('renkei/');
    const back = main.getByRole('link', { name: 'Back to space' });
    await expect(back).toHaveAttribute('href', `/code/${ids.seededSpaceId}`);
    expect((await back.boundingBox())!.x).toBeLessThan((await tree.boundingBox())!.x);
    expect((await back.boundingBox())!.x).toBeLessThan((await openFiles.boundingBox())!.x);
    // why: the chat column is narrow beside the pane, so its title bar folds.
    await expect(main.getByRole('button', { name: 'More', exact: true })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Changes' })).toHaveCount(0);

    // why: each row's own "More for <name>" button also matches on a loose
    // name; anchoring at the start keeps this the row's own button.
    await tree.getByRole('button', { name: 'src', exact: true }).click();
    await tree.getByRole('button', { name: /^billing\.ts/ }).click();
    await expect(openFiles.getByRole('tab', { name: /billing\.ts/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    const editor = main.locator('.monaco-editor');
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await expect(editor.getByText('MAX_ATTEMPTS').first()).toBeVisible();
    await expect(
      main.getByText('Saved to the checkout · not committed until you commit')
    ).toBeVisible();
    // vendor: Monaco gives each colour of the theme its own class, so tokens
    // painted in several colours carry several classes.
    await expect(main.getByText('TypeScript', { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        editor
          .locator('.view-lines span[class*="mtk"]')
          .evaluateAll((spans) => new Set(spans.map((span) => span.className)).size)
      )
      .toBeGreaterThan(3);
    await expectNoHorizontalOverflow(page);
    await shot('code-pane-desktop.png');

    const saveButton = main.getByRole('button', { name: /^Save/ });
    await expect(saveButton).toBeDisabled();
    await editor.locator('.view-lines').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\n// reviewed by hand\n');
    await expect(main.getByText('1 unsaved')).toBeVisible();
    await expect(saveButton).toBeEnabled();
    await expect(main.getByText('Unsaved edits · Save writes to the checkout')).toBeVisible();
    await shot('code-pane-desktop-editing.png');
    await saveButton.click();
    await expect(main.getByText('1 unsaved')).toHaveCount(0);
    await expect(main.getByText(/You edited/)).toBeVisible();
    await expect(main.getByRole('button', { name: 'src/billing.ts', exact: true })).toBeVisible();

    // why: what the dialog sends, refuses and says is
    // commit-dialog.model.test.ts.
    await main.getByRole('button', { name: /^Commit/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Commit changes' });
    await expect(dialog.getByText('src/billing.ts')).toBeVisible();
    await expect(dialog.getByText('edited here')).toBeVisible();
    await dialog.getByLabel('Message').fill('Note the manual review');
    await shot('code-pane-desktop-commit.png');
    await dialog.getByRole('button', { name: /^Commit 1 file/ }).click();
    const done = page.getByRole('dialog', { name: 'Committed' });
    await expect(done.getByText(/Committed c0ffee/)).toBeVisible();
    await done.getByRole('button', { name: 'Push branch' }).click();
    await expect(done.getByText(/pushed to origin\/renkei\//)).toBeVisible();
    await shot('code-pane-desktop-pushed.png');
    await done.getByRole('button', { name: 'Done' }).click();
    await expect(main.getByText(/You committed c0ffee/)).toBeVisible();
    await expect(main.getByText(/You pushed renkei\//)).toBeVisible();

    await main.getByRole('button', { name: 'Hide the code' }).click();
    await expect(openFiles).toHaveCount(0);
    await expect(main.getByRole('button', { name: 'Changes' })).toBeVisible();
    await expect(main.getByRole('link', { name: 'Back to space' })).toBeVisible();
    await shot('code-pane-desktop-hidden.png');
    await main.getByRole('button', { name: 'Show the code' }).click();
    await expect(openFiles.getByRole('tab', { name: /billing\.ts/ })).toBeVisible();
  });

  test('a file named in a reply opens at its line in the code pane', async ({
    page: desktop,
    browser,
    person,
  }, testInfo) => {
    // why: desktop-dark is the phone the old `mobile` project was, a touch
    // device.
    const mobile = testInfo.project.name === 'desktop-dark';
    const page = mobile ? await phonePage(browser, person) : desktop;
    const main = page.getByRole('main');
    await runFirstTurn(page, ids, true);
    // invariant: a code space's replies are told to name a file as a Markdown
    // link to the repository path, the line after the #.
    await askAndWait(page.request, ids.seededChatId, {
      text: scripted('Where is the retry cap?', [
        { text: 'The cap is read in [src/billing.ts:3](src/billing.ts#L3).' },
      ]),
      llmModelId: ids.modelId,
    });

    const pink = (scheme: 'light' | 'dark') =>
      importedTheme(
        `pink-${scheme}`,
        vsCodeTheme(`Pink ${scheme}`, scheme, {
          background: scheme === 'light' ? '#fffafc' : '#1a1016',
          keywords: '#ff00aa',
          strings: '#00aa55',
        })
      );
    const ruled = await page.request.patch('/api/preferences', {
      data: {
        theme: {
          codeThemes: [pink('light'), pink('dark')],
          codeThemeRules: [{ extensions: ['ts'], light: 'own:pink-light', dark: 'own:pink-dark' }],
        },
      },
    });
    expect(ruled.ok(), await ruled.text()).toBe(true);
    await page.goto(`/chat/${ids.seededChatId}`);
    await expect(page.getByRole('heading', { name: ids.seededChatTitle })).toBeVisible();
    await hydrated(page);

    const link = main.getByRole('button', { name: 'src/billing.ts:3' });
    await expect(link).toHaveAttribute('title', 'Open src/billing.ts:3');
    await link.click();

    if (mobile) {
      const area = main.getByLabel('Contents of src/billing.ts');
      await expect(area).toHaveValue(/MAX_ATTEMPTS/);
      await expect
        .poll(() =>
          area.evaluate((element: HTMLTextAreaElement) => {
            const before = element.value.slice(0, element.selectionStart);
            return { line: before.split('\n').length, atLineStart: /(^|\n)$/.test(before) };
          })
        )
        .toEqual({ line: 3, atLineStart: true });

      await expect(
        main.locator('.code-area-backdrop .tk', { hasText: /^(export|const|import)$/ }).first()
      ).toHaveCSS('color', 'rgb(255, 0, 170)');
      return;
    }

    await expect(main.getByRole('tab', { name: /billing\.ts/ })).toBeVisible({ timeout: 20_000 });
    await expect(main.locator('.monaco-editor .active-line-number')).toHaveText('3', {
      timeout: 20_000,
    });

    await expect(
      main
        .locator('.monaco-editor .view-line span span', { hasText: /^(export|const|import)$/ })
        .first()
    ).toHaveCSS('color', 'rgb(255, 0, 170)');
  });

  test('the code pane: a language server behind the editor', async ({
    page: desktop,
    browser,
    person,
  }, testInfo) => {
    // why: desktop-dark is the phone the old `mobile` project was, a touch
    // device.
    const mobile = testInfo.project.name === 'desktop-dark';
    const page = mobile ? await phonePage(browser, person) : desktop;
    const shot = (name: string) =>
      reviewShot(page, {
        path: path.join(
          import.meta.dirname,
          '..',
          'test-results',
          'screens',
          testInfo.project.name,
          name
        ),
        fullPage: false,
      });
    const main = page.getByRole('main');
    await runFirstTurn(page, ids, true);
    await page.goto(`/chat/${ids.seededChatId}`);
    await expect(page.getByRole('heading', { name: ids.seededChatTitle })).toBeVisible();

    if (mobile) {
      // why: a phone has the text area, which has no language server: the
      // file opens and colours as before, and nothing claims a server.
      const tabs = main.getByRole('tablist', { name: 'Chat or code' });
      await tabs.getByRole('tab', { name: /Code/ }).click();
      const tree = main.getByRole('tree', { name: 'Files' });
      await expect(tree.getByText('package.json')).toBeVisible({ timeout: 20_000 });
      // why: each row's own "More for <name>" button also matches on a loose
      // name; anchoring at the start keeps this the row's own button.
      await tree.getByRole('button', { name: 'src', exact: true }).click();
      await tree.getByRole('button', { name: /^billing\.ts/ }).click();
      await expect(main.getByLabel('Contents of src/billing.ts')).toHaveValue(/MAX_ATTEMPTS/);
      await expect(main.getByText(/language server/)).toHaveCount(0);
      return;
    }

    // invariant: the stub worker has a TypeScript server, which the pane
    // starts and names in the status line.
    const tree = main.getByRole('tree', { name: 'Files' });
    await expect(tree.getByText('package.json')).toBeVisible({ timeout: 20_000 });
    // why: each row's own "More for <name>" button also matches on a loose
    // name; anchoring at the start keeps this the row's own button.
    await tree.getByRole('button', { name: 'src', exact: true }).click();
    await tree.getByRole('button', { name: /^billing\.ts/ }).click();
    const editor = main.locator('.monaco-editor');
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await expect(editor.getByText('MAX_ATTEMPTS').first()).toBeVisible();
    await expect(
      main.getByRole('status').filter({ hasText: 'TypeScript language server' })
    ).toBeVisible({
      timeout: 20_000,
    });

    await expect(editor.locator('.squiggly-warning').first()).toBeVisible({ timeout: 20_000 });

    // vendor: Monaco keeps two hover widgets (the text's and the glyph
    // margin's); the one that shows is the text's. A hover that lands while
    // the editor is still settling is dropped, so the pointer moves off and
    // back.
    const hover = page.locator('.monaco-hover:not(.hidden)');
    await expect(async () => {
      await page.mouse.move(0, 0);
      await editor.getByText('MAX_ATTEMPTS').first().hover();
      await expect(hover).toBeVisible({ timeout: 4_000 });
    }).toPass({ timeout: 40_000 });
    await expect(hover).toContainText('From the stub language server');
    await shot('code-pane-lsp-hover.png');

    await page.keyboard.press('Escape');
    await editor.locator('.view-lines').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('ret');
    const suggest = page.locator('.suggest-widget');
    try {
      await expect(suggest).toBeVisible({ timeout: 5_000 });
    } catch {
      // why: quick suggestions did not open it, so ask outright.
      await page.keyboard.press('Control+Space');
    }
    await expect(suggest).toBeVisible({ timeout: 20_000 });
    // why: the label and its detail line both carry the name; the label is
    // first.
    await expect(suggest.getByText('retryInvoice', { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });
    await shot('code-pane-lsp-completion.png');
    await page.keyboard.press('Escape');

    await page.keyboard.press('Control+Home');
    await page.keyboard.press('F12');
    const openFiles = main.getByRole('tablist', { name: 'Open files' });
    await expect(openFiles.getByRole('tab', { name: /index\.ts/ })).toHaveAttribute(
      'aria-selected',
      'true',
      { timeout: 20_000 }
    );
    await expect(editor.getByText('retryInvoice').first()).toBeVisible();
    await shot('code-pane-lsp-definition.png');

    // invariant: one server per language, not per file, so it is still
    // attached back on the first tab.
    await openFiles
      .getByRole('tab', { name: /billing\.ts/ })
      .getByRole('button')
      .first()
      .click();
    await expect(
      main.getByRole('status').filter({ hasText: 'TypeScript language server' })
    ).toBeVisible();

    // why: the file is also counted in code_language_gaps, which has no UI
    // and no route (an operator's query), so it is not read here.
    await tree.getByRole('button', { name: /^package\.json/ }).click();
    await expect(openFiles.getByRole('tab', { name: /package\.json/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  test('new project via a freshly created Bitbucket repository', async ({ page }, testInfo) => {
    const shot = (name: string) =>
      reviewShot(page, {
        path: path.join(
          import.meta.dirname,
          '..',
          'test-results',
          'screens',
          testInfo.project.name,
          name
        ),
        fullPage: false,
      });
    const main = page.getByRole('main');
    const sectionOf = (name: string) =>
      main.locator('section', { has: page.getByRole('heading', { level: 2, name }) });

    // why: when Create is allowed, what it says it will make and what the
    // form sends are new-code-space.model.test.ts.
    await page.goto(`/code/new`);
    await page.getByLabel(/^Name/).filter({ visible: true }).fill(ids.createdRepoName);
    await page.getByRole('tab', { name: 'Create new' }).click();
    const workspacePick = page.getByRole('combobox', { name: /^Workspace/ });
    await expect(workspacePick).toBeEnabled({ timeout: 15_000 });
    await workspacePick.selectOption('acme');
    const projectPick = page.getByRole('combobox', { name: /^Project/ });
    await expect(projectPick).toBeEnabled({ timeout: 15_000 });
    await projectPick.selectOption('NOTIF');
    const createRepo = page.getByRole('button', { name: 'Create repository', exact: true });
    await page.getByLabel('Repository name').fill(ids.createdRepoName);
    await expect(createRepo).toBeEnabled();
    await shot('code-new-create-repo.png');
    await createRepo.click();

    await expect(page.getByText(`acme/${ids.createdRepoSlug}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose another' })).toBeVisible();
    const create = page.getByRole('button', { name: 'Create space' });
    await expect(create).toBeEnabled();
    await create.click();
    // why: first hit on these routes in this test (the big walkthrough above
    // has already warmed them up for itself): dev-mode's on-demand compile
    // can outrun the default assertion timeout.
    await expect(page).toHaveURL(new RegExp(`/code/[0-9a-f-]{36}$`), {
      timeout: 20_000,
    });
    await expect(page.getByRole('heading', { level: 1, name: ids.createdRepoName })).toBeVisible();
    const newRepo = sectionOf('Repository');
    await expect(newRepo.getByText(`acme/${ids.createdRepoSlug}`)).toBeVisible();
    await expect(newRepo.getByText('Not cloned yet')).toBeVisible();
  });
});
