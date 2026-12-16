/**
 * why: the page is chosen in the database and the sealed text is never read: a
 * search costs an indexed predicate, and the browser is sent one page.
 *
 * invariant: a word matches in the file's name as a substring (`invoice` finds
 * `invoices-march.csv`) or in its digest (artifact-digest.ts) as a full-text
 * term against the indexed `search_vector`.
 *
 * invariant: owned files come first, newest first, then shared ones, whatever
 * the search, so a page is the same page on the way back.
 */

import { getDataStore, type LibraryFilter } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { listGrantedResources } from './access';
import { libraryItems, type LibraryItem } from './artifact-library';
import { LIBRARY_PAGE_SIZE, queryTermsOf, type LibraryQuery } from './artifact-library-params';

export interface LibraryPage {
  artifacts: LibraryItem[];
  /** invariant: files matching the filters, across every page. */
  total: number;
  /** invariant: 1-based; the page shown, which is the one `focus` sits on when it was asked for. */
  page: number;
  pageCount: number;
  pageSize: number;
  /** invariant: everything in the library, filters aside; zero is the empty state. */
  libraryCount: number;

  owned: { count: number; bytes: number };
}

export async function queryLibrary(
  viewerSubject: string,
  query: LibraryQuery,
  pageSize: number = LIBRARY_PAGE_SIZE
): Promise<LibraryPage> {
  const store = getDataStore();
  const granted = await listGrantedResources(viewerSubject, 'artifact');
  const sharedIds = granted.map((grant) => grant.resourceId).filter(isUuid);
  const terms = queryTermsOf(query.query);
  const filter: LibraryFilter = {
    viewerSubject,
    sharedIds,
    show: query.show,
    spaceId: query.spaceId && isUuid(query.spaceId) ? query.spaceId : null,
    query: terms.length > 0 ? query.query : '',
    terms,
  };

  const [total, owned, sharedCount] = await Promise.all([
    store.artifacts.libraryCount(filter),
    store.artifacts.ownedTotals(viewerSubject),
    store.artifacts.countExisting(sharedIds),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  // why: a link to one file opens to the page it is on: its place in the order
  // is the number of rows that sort before it.
  let page = Math.min(query.page, pageCount);
  if (query.focus && query.page === 1 && isUuid(query.focus)) {
    const before = await store.artifacts.libraryPosition(filter, query.focus);
    if (before !== null) page = Math.floor(before / pageSize) + 1;
  }

  // invariant: owned first, newest first; then shared, newest first.
  const rows = await store.artifacts.libraryRows(filter, {
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });

  return {
    artifacts: await libraryItems(viewerSubject, rows, () => 'grant'),
    total,
    page,
    pageCount,
    pageSize,
    libraryCount: owned.count + sharedCount,
    owned,
  };
}
