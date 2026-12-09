/**
 * The cards waiting on a person's decision, as the bell's count and
 * Home's line read them (needs-you.ts says what each makes of them).
 */

import { getDataStore } from '@renkei/db';
import { NEEDS_YOU_READ } from './needs-you';

/** The titles of the cards waiting on this person, newest first, NEEDS_YOU_READ at most. */
export async function waitingTitles(subject: string): Promise<string[]> {
  const cards = await getDataStore().actionableItems.listVisible(subject, {
    limit: NEEDS_YOU_READ,
    includeArchived: false,
    status: 'suggested',
  });
  return cards.map((card) => card.title);
}
