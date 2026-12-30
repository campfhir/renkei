/**
 * The Library's kinds: what a person narrows a search by. A kind is a
 * handful of index sources (the names search accepts,
 * KNOWLEDGE_SOURCE_NAMES) and the connected tools asked live for it.
 *
 * A plain module, so kinds.test.ts can hold the list to the vocabulary
 * search accepts: a source in no kind could be found and never narrowed
 * to.
 */

import type { LiveSourceId } from '@/lib/library/live-search';

export interface LibraryKind {
  id: string;
  label: string;
  /** Index source names. */
  sources: readonly string[];
  /** The tools asked live when this kind is in the search. */
  live: readonly LiveSourceId[];
}

export const LIBRARY_KINDS: readonly LibraryKind[] = [
  { id: 'documents', label: 'Documents', sources: ['sharepoint', 'onedrive'], live: ['microsoft'] },
  { id: 'tickets', label: 'Tickets', sources: ['jira'], live: ['jira'] },
  { id: 'pages', label: 'Pages', sources: ['confluence'], live: ['confluence'] },
  // No mail or calendar: neither is indexed.
  { id: 'conversations', label: 'Conversations', sources: ['zoom', 'webex'], live: [] },
  { id: 'mine', label: 'My files', sources: ['files', 'notes'], live: [] },
];

/** The kinds chosen, or every kind when none is. */
function chosen(kinds: readonly string[]): readonly LibraryKind[] {
  const picked = LIBRARY_KINDS.filter((kind) => kinds.includes(kind.id));
  return picked.length > 0 ? picked : LIBRARY_KINDS;
}

/** The index sources a choice of kinds narrows to: none chosen is no narrowing. */
export function sourcesOfKinds(kinds: readonly string[]): string[] {
  const picked = LIBRARY_KINDS.filter((kind) => kinds.includes(kind.id));
  return picked.flatMap((kind) => kind.sources);
}

/** The tools asked live for a choice of kinds: none chosen asks them all. */
export function liveOfKinds(kinds: readonly string[]): LiveSourceId[] {
  return [...new Set(chosen(kinds).flatMap((kind) => kind.live))];
}

/** The kind an index source belongs to. */
export function kindOfSource(source: string): string | null {
  return LIBRARY_KINDS.find((kind) => kind.sources.includes(source))?.id ?? null;
}
