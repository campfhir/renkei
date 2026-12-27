/**
 * Choosing a person in the app's one person box
 * (components/person-combobox.tsx): type who, press them in the list.
 * `who` is a name or an email that only they have: a person the suite makes
 * without a name of its own shares it with the others, so give their subject, which is their email.
 */

import { expect, type Locator } from '@playwright/test';

export async function choosePerson(box: Locator, who: string): Promise<void> {
  await box.fill(who);
  const listed = box.page().getByRole('option').filter({ hasText: who });
  await expect(listed).toHaveCount(1);
  await listed.click();
  await expect(box).toHaveAttribute('aria-expanded', 'false');
}
