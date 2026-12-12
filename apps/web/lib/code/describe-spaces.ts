/**
 * Fills in the description of code spaces that have none, from the
 * repository's README, with the owner's own access to the git host. Run
 * after a response (`after()`), never in it. A space whose host does not
 * answer, or whose README has no prose, is left as it is and tried again
 * on a later visit.
 */

import { getSpaceRow, updateSpace, type SpaceRow } from '@/lib/chat/spaces';
import { loadCodeReadme } from './space-view';
import { summarizeReadme } from './readme-summary';

/** At most this many spaces are read per visit, a few at a time. */
const BATCH = 10;
const PARALLEL = 3;

export async function describeSpacesFromReadme(
  ownerSubject: string,
  spaces: Pick<SpaceRow, 'id'>[]
): Promise<number> {
  const queue = spaces.slice(0, BATCH);
  let filled = 0;
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        const space = await getSpaceRow(next.id);
        if (!space || space.ownerSubject !== ownerSubject || !space.repo) continue;
        if (space.description?.trim()) continue;
        const readme = await loadCodeReadme(ownerSubject, space);
        const description = readme ? summarizeReadme(readme.text) : null;
        if (!description) continue;
        // Written only while still empty: a description typed meanwhile wins.
        const fresh = await getSpaceRow(space.id);
        if (fresh?.description?.trim()) continue;
        if (await updateSpace(space.id, { description, keepUpdatedAt: true })) filled += 1;
      } catch {
        // A host that errors costs this space its fill this visit.
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return filled;
}
