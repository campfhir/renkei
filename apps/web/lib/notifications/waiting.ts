import { getDataStore } from '@renkei/db';
import { NEEDS_YOU_READ } from './needs-you';

/** invariant: newest first, NEEDS_YOU_READ at most. */
export async function waitingTitles(subject: string): Promise<string[]> {
  const cards = await getDataStore().actionableItems.listVisible(subject, {
    limit: NEEDS_YOU_READ,
    includeArchived: false,
    status: 'suggested',
  });
  return cards.map((card) => card.title);
}
