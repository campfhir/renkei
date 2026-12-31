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
  /**
   * Where its tab sits: in the row at every width, in the row only where
   * there is room (under More on a phone), or always under More.
   */
  place: 'row' | 'wide' | 'more';
}

export const LIBRARY_KINDS: readonly LibraryKind[] = [
  // A file is a file wherever it is kept: a library, a OneDrive, a
  // network share, an upload or something a chat made. The row says which.
  {
    id: 'files',
    label: 'Files',
    sources: ['sharepoint', 'onedrive', 'files', 'shares'],
    live: ['microsoft'],
    place: 'row',
  },
  // Mail is never indexed: Outlook is asked live, or not at all.
  { id: 'mail', label: 'Mail', sources: [], live: ['mail'], place: 'row' },
  // A meeting is one on the calendar (Outlook, asked live) and what was
  // said in one (Zoom's summaries and transcripts).
  { id: 'meetings', label: 'Meetings', sources: ['zoom'], live: ['events'], place: 'row' },
  // What people wrote to each other: WebEx's spaces, and Teams' chats and
  // channels asked live.
  { id: 'messages', label: 'Messages', sources: ['webex'], live: ['teams'], place: 'wide' },
  { id: 'tickets', label: 'Tickets', sources: ['jira'], live: ['jira'], place: 'wide' },
  {
    id: 'pages',
    label: 'Pages',
    sources: ['confluence'],
    live: ['confluence'],
    place: 'wide',
  },
  { id: 'notes', label: 'Notes', sources: ['notes'], live: [], place: 'more' },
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

/**
 * Whether the index is asked at all: not when every kind chosen is one it
 * holds nothing of (mail). No sources there would mean every
 * source, which is the opposite of what was pressed.
 */
export function asksIndex(kinds: readonly string[]): boolean {
  const picked = LIBRARY_KINDS.filter((kind) => kinds.includes(kind.id));
  return picked.length === 0 || picked.some((kind) => kind.sources.length > 0);
}

/** The kind a live tool's results belong to. */
export function kindOfLive(id: LiveSourceId): string | null {
  return LIBRARY_KINDS.find((kind) => kind.live.includes(id))?.id ?? null;
}

/** The tools asked live for a choice of kinds: none chosen asks them all. */
export function liveOfKinds(kinds: readonly string[]): LiveSourceId[] {
  return [...new Set(chosen(kinds).flatMap((kind) => kind.live))];
}

/** The kind an index source belongs to. */
export function kindOfSource(source: string): string | null {
  return LIBRARY_KINDS.find((kind) => kind.sources.includes(source))?.id ?? null;
}
