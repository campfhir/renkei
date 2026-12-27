/**
 * The box a person is chosen in, on the real server: the list opens over
 * the page and fits a phone, the keyboard works it without sending or
 * closing the dialog around it, and the choice is what the server is
 * asked with. What typing finds and what each key does is
 * combobox.model.test.ts's (packages/ui); who is offered is
 * person-combobox.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { createChat } from './support/chat';
import { choosePerson } from './support/people';
import { createPerson } from './support/person';
import { hydrated } from './support/settle';
import { addStubModel, removeModel } from './support/stub-model';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a chat is shared with someone found by typing, from the keyboard alone', async ({
  page,
  person: _person,
  request,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const grace = await createPerson(request, { displayName: `Grace ${tag}` });
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    await page.getByRole('main').getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Share' }).click();
    const dialog = page.getByRole('dialog');
    const box = dialog.getByRole('combobox', { name: 'Add a person' });

    // Escape closes the list, and only the list.
    await box.fill(tag);
    const option = page.getByRole('option').filter({ hasText: `Grace ${tag}` });
    await expect(option).toBeVisible();
    await box.press('Escape');
    await expect(option).toHaveCount(0);
    await expect(dialog).toBeVisible();

    await box.fill(`grace ${tag}`);
    await expect(option).toHaveCount(1);
    await box.press('Enter');
    await expect(box).toHaveValue(`Grace ${tag}`);
    await expect(box).toBeFocused();

    const shared = page.waitForRequest(
      (sent) => sent.method() === 'POST' && sent.url().includes(chatId)
    );
    await dialog.getByRole('button', { name: 'Share', exact: true }).click();
    expect((await shared).postDataJSON()).toMatchObject({ granteeSubject: grace.subject });
    await expect(dialog.getByRole('listitem').filter({ hasText: `Grace ${tag}` })).toBeVisible();
    // Ready for the next person.
    await expect(box).toHaveValue('');
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('organization usage is narrowed to one person, and back to everyone, at a phone’s width too', async ({
  page,
  person,
}) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto('/admin/usage');
  await hydrated(page);
  const box = page.getByRole('combobox', { name: 'Person' });
  await expect(box).toHaveValue('Everyone');
  await box.click();
  await expect(page.getByRole('option', { name: 'Everyone' })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);

  await choosePerson(box, person.subject);
  await expect(page.getByRole('heading', { name: person.displayName })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(person.subject)));
  await expect(box).toHaveValue(person.displayName);

  await box.click();
  await page.getByRole('option', { name: 'Everyone' }).click();
  await expect(box).toHaveValue('Everyone');
  await expect(page.getByRole('heading', { name: person.displayName })).toHaveCount(0);
});
