/**
 * why: the search (`?q=`) and the pages (`?page=`) are in the URL so a view is
 * linkable (the shape the runs list has).
 *
 * invariant: both tables page ten at a time. How many rows show at once (five
 * of mine, three shared) is the component's height, the rest scrolling inside.
 */

import type { SpaceListItem } from '@/lib/chat/sidebar';
import { listPage, pageFromParam, type ListPage } from '../../agents/agents-page.model';

export { pageFromParam };

export const PAGE_SIZE = 10;

export interface CodeIndexQuery {
  /** invariant: trimmed; empty for none. */
  q: string;
  /** invariant: 1-based, as asked (the view clamps it). */
  page: number;
  /** invariant: the shared spaces' page; each table pages on its own. */
  sharedPage: number;
}

export function codeIndexQuery(params: {
  q?: string;
  page?: string;
  shared?: string;
}): CodeIndexQuery {
  return {
    q: (params.q ?? '').trim().slice(0, 200),
    page: pageFromParam(params.page),
    sharedPage: pageFromParam(params.shared),
  };
}

export function matchingSpaces(spaces: SpaceListItem[], q: string): SpaceListItem[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return spaces;
  return spaces.filter((space) => {
    const haystack = [space.name, space.repoFullName, space.description, space.ownerName]
      .filter(Boolean)
      .join('\n')
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

export interface CodeIndexGroup {
  paging: ListPage<SpaceListItem>;
  /** Why the table is empty, when it is: nothing exists yet, or the search found nothing. */
  empty: 'none' | 'no-match' | null;
}

export interface CodeIndexView {
  mine: CodeIndexGroup;
  shared: CodeIndexGroup;
}

function groupOf(all: SpaceListItem[], q: string, page: number): CodeIndexGroup {
  const matches = matchingSpaces(all, q);
  return {
    paging: listPage(matches, page, PAGE_SIZE),
    empty: matches.length > 0 ? null : all.length === 0 ? 'none' : 'no-match',
  };
}

export function codeIndexView(spaces: SpaceListItem[], query: CodeIndexQuery): CodeIndexView {
  return {
    mine: groupOf(
      spaces.filter((space) => space.role === 'owner'),
      query.q,
      query.page
    ),
    shared: groupOf(
      spaces.filter((space) => space.role !== 'owner'),
      query.q,
      query.sharedPage
    ),
  };
}

export function codeIndexHref({ q, page, sharedPage }: CodeIndexQuery): string {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (page > 1) params.set('page', String(page));
  if (sharedPage > 1) params.set('shared', String(sharedPage));
  const search = params.toString();
  return `/code${search ? `?${search}` : ''}`;
}

export function ownerLabel(space: SpaceListItem): string {
  return space.ownerName ?? 'Someone';
}
