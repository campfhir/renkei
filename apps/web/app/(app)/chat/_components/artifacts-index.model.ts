/**
 * invariant: the selected file and the ticked files are kept as last seen
 * on a page. The details stay open while a page the file is not on is
 * shown, and a tick survives turning the page, changing a filter or
 * searching, until it is cleared.
 */

import type { BulkJobView } from '@/lib/chat/artifact-bulk-job';
import type { LibraryItem } from '@/lib/chat/artifact-library';
import type { LibraryFilters, LibraryQuery } from '@/lib/chat/artifact-library-params';
import type { LibraryPage } from '@/lib/chat/artifact-library-query';
import { canRunOcr, isPicture } from './artifact-ocr-panel.model';

export type Dialog = 'share' | 'delete' | 'copy' | 'rename' | 'attach' | 'replace';
export type Bulk = 'add' | 'delete';

/** invariant: `loaded` and `bytes` are counted over all the files, not the one named. */
export interface Transfer {
  count: number;
  /** invariant: 1-based. */
  index: number;
  name: string;
  loaded: number;
  bytes: number;
}

export interface IndexState {
  filters: LibraryFilters;
  selected: string | null;
  remembered: LibraryItem | null;
  dragging: boolean;
  transfer: Transfer | null;
  error: string | null;
  dialog: Dialog | null;
  selecting: boolean;
  /** invariant: in the order ticked, each as last seen on a page. The bulk acts act on these,
   *  whichever page is showing. */
  picked: readonly LibraryItem[];
  bulk: Bulk | null;
  /** invariant: the detach in flight, as "file:space". */
  detaching: string | null;
}

export type IndexAction =
  | { type: 'urlChanged'; filters: LibraryFilters }
  | { type: 'filtered'; patch: Partial<LibraryFilters> }
  | { type: 'selected'; item: LibraryItem | null }
  /** why: the file is not on this page yet (a copy just made), so there is only its id. */
  | { type: 'revealed'; id: string }
  | { type: 'seenOnPage'; item: LibraryItem }
  | { type: 'pageArrived'; items: readonly LibraryItem[] }
  | { type: 'dragEntered'; uploads: boolean }
  | { type: 'dragEnded' }
  | { type: 'transferMoved'; transfer: Transfer }
  | { type: 'transferProgress'; loaded: number }
  | { type: 'uploadsAnswered'; failures: string[] }
  | { type: 'actSent' }
  | { type: 'actAnswered'; error: string | null }
  | { type: 'dialogOpened'; dialog: Dialog }
  | { type: 'dialogClosed' }
  | { type: 'selectModeToggled' }
  | { type: 'pickToggled'; item: LibraryItem }
  | { type: 'pagePickToggled'; items: readonly LibraryItem[] }
  | { type: 'pickCleared' }
  | { type: 'picksRemoved'; ids: readonly string[] }
  | { type: 'bulkOpened'; bulk: Bulk }
  | { type: 'bulkClosed' }
  | { type: 'detachSent'; key: string }
  | { type: 'detachFailed'; error: string };

export const filtersOf = (query: LibraryQuery): LibraryFilters => ({
  show: query.show,
  spaceId: query.spaceId,
  query: query.query,
});

/** why: comparing the filters as one string tells the page's own navigation from the back button. */
export const keyOf = (filters: LibraryFilters): string =>
  `${filters.show}|${filters.spaceId ?? ''}|${filters.query}`;

export function initialIndex({
  query,
  items,
  selectedId,
}: {
  query: LibraryQuery;
  items: readonly LibraryItem[];
  selectedId: string | null;
}): IndexState {
  return {
    filters: filtersOf(query),
    selected: selectedId,
    remembered: items.find((item) => item.id === selectedId) ?? null,
    dragging: false,
    transfer: null,
    error: null,
    dialog: null,
    selecting: false,
    picked: [],
    bulk: null,
    detaching: null,
  };
}

const failuresLine = (failures: readonly string[]): string | null =>
  failures.length > 0 ? failures.join('; ') : null;

export function indexReducer(state: IndexState, action: IndexAction): IndexState {
  switch (action.type) {
    case 'urlChanged':
      return { ...state, filters: action.filters };
    case 'filtered':
      return { ...state, filters: { ...state.filters, ...action.patch } };
    case 'selected':
      return {
        ...state,
        selected: action.item?.id ?? null,
        remembered: action.item ?? state.remembered,
      };
    case 'revealed':
      return { ...state, selected: action.id };
    case 'seenOnPage':
      return state.remembered === action.item ? state : { ...state, remembered: action.item };
    case 'pageArrived': {
      // why: a new page is the server's answer to a detach, so the one in flight is over.
      const fresh = new Map(action.items.map((item) => [item.id, item]));
      const changed = state.picked.some((item) => {
        const now = fresh.get(item.id);
        return now !== undefined && now !== item;
      });
      if (state.detaching === null && !changed) return state;
      return {
        ...state,
        detaching: null,
        picked: changed ? state.picked.map((item) => fresh.get(item.id) ?? item) : state.picked,
      };
    }
    case 'dragEntered':
      return action.uploads && !state.dragging ? { ...state, dragging: true } : state;
    case 'dragEnded':
      return state.dragging ? { ...state, dragging: false } : state;
    case 'transferMoved':
      return { ...state, transfer: action.transfer };
    case 'transferProgress':
      return state.transfer
        ? { ...state, transfer: { ...state.transfer, loaded: action.loaded } }
        : state;
    case 'uploadsAnswered':
      return { ...state, transfer: null, error: failuresLine(action.failures) ?? state.error };
    case 'actSent':
      return { ...state, error: null };
    case 'actAnswered':
      return { ...state, error: action.error ?? state.error };
    case 'dialogOpened':
      return { ...state, dialog: action.dialog };
    case 'dialogClosed':
      return { ...state, dialog: null };
    case 'selectModeToggled':
      return { ...state, selecting: !state.selecting, picked: [] };
    case 'pickToggled':
      return {
        ...state,
        picked: isPicked(state, action.item.id)
          ? state.picked.filter((other) => other.id !== action.item.id)
          : [...state.picked, action.item],
      };
    case 'pagePickToggled': {
      if (action.items.length === 0) return state;
      const onPage = new Set(action.items.map((item) => item.id));
      const rest = state.picked.filter((item) => !onPage.has(item.id));
      return {
        ...state,
        picked: pageCheck(state, action.items).checked ? rest : [...rest, ...action.items],
      };
    }
    case 'pickCleared':
      return { ...state, picked: [] };
    case 'picksRemoved':
      return action.ids.length === 0
        ? state
        : { ...state, picked: state.picked.filter((item) => !action.ids.includes(item.id)) };
    case 'bulkOpened':
      return { ...state, bulk: action.bulk };
    case 'bulkClosed':
      return { ...state, bulk: null };
    case 'detachSent':
      return { ...state, detaching: action.key, error: null };
    case 'detachFailed':
      return { ...state, detaching: null, error: action.error };
  }
}

/**
 * why: the search box waits for typing to pause; a tab or the space asks
 * at once.
 */
export function filterStep(
  state: IndexState,
  patch: Partial<LibraryFilters>
): { filters: LibraryFilters; page: 1; debounce: boolean } {
  return { filters: { ...state.filters, ...patch }, page: 1, debounce: 'query' in patch };
}

export function rowPress(state: IndexState, item: LibraryItem, narrow: boolean): IndexAction {
  if (state.selecting) return { type: 'pickToggled', item };
  // why: on a phone the details cover the list, so a row is only ever a way in.
  return { type: 'selected', item: item.id === state.selected && !narrow ? null : item };
}

export function currentItem(state: IndexState, items: readonly LibraryItem[]): LibraryItem | null {
  const onPage = items.find((item) => item.id === state.selected) ?? null;
  return onPage ?? (state.remembered?.id === state.selected ? state.remembered : null);
}

export function isPicked(state: Pick<IndexState, 'picked'>, id: string): boolean {
  return state.picked.some((item) => item.id === id);
}

export function pickedItems(state: IndexState, items: readonly LibraryItem[]): LibraryItem[] {
  const onPage = new Map(items.map((item) => [item.id, item]));
  return state.picked.map((item) => onPage.get(item.id) ?? item);
}

export interface PageCheck {
  checked: boolean;
  indeterminate: boolean;
  disabled: boolean;
  label: string;
}

/** invariant: the select-all box speaks for this page only. */
export function pageCheck(
  state: Pick<IndexState, 'picked'>,
  items: readonly LibraryItem[]
): PageCheck {
  const ticked = items.filter((item) => isPicked(state, item.id)).length;
  const checked = items.length > 0 && ticked === items.length;
  return {
    checked,
    indeterminate: ticked > 0 && !checked,
    disabled: items.length === 0,
    label: checked ? 'Unselect all on this page' : 'Select all on this page',
  };
}

export function detachSends(state: IndexState, key: string): boolean {
  return state.detaching !== key;
}

export function clampPage(page: Pick<LibraryPage, 'pageCount'>, toPage: number): number {
  return Math.max(1, Math.min(page.pageCount, toPage));
}

export interface Pager {
  range: string | null;
  pageLabel: string | null;
  previousDisabled: boolean;
  nextDisabled: boolean;
}

export function pager(page: Pick<LibraryPage, 'total' | 'page' | 'pageSize' | 'pageCount'>): Pager {
  const first = page.total === 0 ? 0 : (page.page - 1) * page.pageSize + 1;
  const last = Math.min(page.total, page.page * page.pageSize);
  return {
    range: page.total > 0 ? `${first}–${last} of ${page.total}` : null,
    pageLabel: page.pageCount > 1 ? `Page ${page.page} of ${page.pageCount}` : null,
    previousDisabled: page.page <= 1,
    nextDisabled: page.page >= page.pageCount,
  };
}

export function emptyMessage(libraryCount: number, query: string, digests: boolean): string {
  if (libraryCount === 0) {
    return 'No artifacts yet. Upload a manual, a guide or a design doc, or drop one anywhere on this page; files your chats write land here on their own.';
  }
  return query.trim().length > 0 && digests
    ? 'Nothing matches. Search looks at file names and at the summary and keywords written for each file.'
    : 'Nothing matches.';
}

export interface Toolbar {
  label: string;
  anyPicked: boolean;
  ocrTargets: LibraryItem[];
}

/** invariant: the toolbar acts on every ticked file, on any page. */
export function toolbar(state: IndexState, items: readonly LibraryItem[]): Toolbar {
  const ticked = pickedItems(state, items);
  const here = items.filter((item) => isPicked(state, item.id)).length;
  const elsewhere = here < ticked.length ? ` · ${here} on this page` : '';
  return {
    label: ticked.length > 0 ? `${ticked.length} selected${elsewhere}` : 'Tap files to select',
    anyPicked: ticked.length > 0,
    ocrTargets: ticked.filter(canRunOcr),
  };
}

export function failureLine(failures: readonly string[]): string | null {
  return failuresLine(failures);
}

export function keepsReading(
  items: readonly LibraryItem[],
  digests: boolean,
  readHere: ReadonlySet<string>,
  jobs: readonly Pick<BulkJobView, 'status'>[] = []
): boolean {
  if (jobs.some(isLive)) return true;
  const ocrRunning = items.some((item) => item.ocr !== null);
  const summaryAwaited =
    digests &&
    items.some(
      (item) =>
        readHere.has(item.id) &&
        (item.digestStatus === 'pending' || item.digestStatus === 'running')
    );
  return ocrRunning || summaryAwaited;
}

export function seenReading(
  readHere: ReadonlySet<string>,
  items: readonly LibraryItem[]
): Set<string> {
  const next = new Set(readHere);
  for (const item of items) if (item.ocr !== null) next.add(item.id);
  return next;
}

export function digestLabel(
  item: Pick<LibraryItem, 'digestStatus' | 'contentType'>
): string | null {
  const picture = isPicture(item.contentType);
  switch (item.digestStatus) {
    case 'pending':
    case 'running':
      return picture ? 'Describing the picture…' : 'Summary on its way…';
    case 'failed':
      return picture
        ? 'No description could be written for this picture.'
        : 'No summary could be written for this file.';
    case 'none':
      return picture ? 'Nothing to describe.' : 'No text to summarize.';
    default:
      return null;
  }
}

export function showsAbout(
  item: Pick<LibraryItem, 'summary' | 'keywords'>,
  digests: boolean
): boolean {
  return digests || item.summary !== null || item.keywords.length > 0;
}

/** example: " · generated in “Fix rounding” · shared by Priya". */
export function rowOrigin(item: Pick<LibraryItem, 'origin' | 'chat' | 'ownerName'>): string {
  return (
    (item.origin === 'model' ? ' · generated' : item.chat ? ' · uploaded' : '') +
    (item.chat ? ` in “${item.chat.title ?? 'a chat'}”` : '') +
    (item.ownerName ? ` · shared by ${item.ownerName}` : '')
  );
}

export function rowSpaces<P>(spaces: readonly P[]): { named: P[]; more: number } {
  return { named: spaces.slice(0, 2), more: Math.max(0, spaces.length - 2) };
}

export function originWord(item: Pick<LibraryItem, 'origin'>): string {
  return item.origin === 'model' ? 'generated' : 'uploaded';
}

export function ownerLabel(item: Pick<LibraryItem, 'via' | 'ownerName'>): string {
  return item.via === 'owner' ? 'owned by you' : `${item.ownerName ?? 'someone'}’s`;
}

export function usedInNowhere(item: Pick<LibraryItem, 'chat'>): string {
  return item.chat
    ? 'In its chat only; it goes when the chat does unless a space takes it.'
    : 'Not attached to a space.';
}

export function canAttach(item: Pick<LibraryItem, 'via'>, spaceCount: number): boolean {
  return spaceCount > 0 && (item.via === 'owner' || item.via === 'grant');
}

export function accessLine(item: Pick<LibraryItem, 'via' | 'sharedWith' | 'spaces'>): string {
  if (item.via === 'owner') {
    const shared =
      item.sharedWith > 0
        ? `; shared with ${item.sharedWith} ${item.sharedWith === 1 ? 'person' : 'people'}`
        : '';
    const spaces =
      item.spaces.length > 0
        ? 'Everyone in the spaces above reads it; their owners and editors may detach it.'
        : '';
    return `You own it${shared}. ${spaces}`;
  }
  return item.via === 'grant'
    ? 'Shared with you: use it in your own spaces, read it, copy it. Only its owner changes it.'
    : 'You read it through a space or chat it is used in.';
}

export interface Acts {
  /** invariant: gates Share, Replace, Rename and Delete. */
  owner: boolean;
  copy: boolean;
  /** invariant: gates "Remove from my artifacts", for a person it was shared with. */
  leave: boolean;
  note: string;
}

export function acts(item: Pick<LibraryItem, 'via'>): Acts {
  const owner = item.via === 'owner';
  return {
    owner,
    copy: !owner,
    leave: item.via === 'grant',
    note: owner
      ? 'Replacing keeps every attachment and re-reads the text. Deleting shows who loses it and offers to hand it over instead.'
      : 'A copy is a separate file you own; the owner is told. Removing it keeps their file and their shares.',
  };
}

type Job = Pick<
  BulkJobView,
  'action' | 'status' | 'spaceId' | 'total' | 'answered' | 'pendingIds' | 'failures' | 'lastError'
>;

const isLive = (job: Pick<BulkJobView, 'status'>) =>
  job.status === 'queued' || job.status === 'running';

const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;

export const FAILURES_NAMED = 5;

export interface JobLine {
  text: string;
  progress: string | null;
  /** invariant: 0–1 while it works, for the bar. */
  fraction: number | null;
  /** invariant: a job that is not live is one something failed in, and it can be closed. */
  live: boolean;
  failures: string[];
}

export function jobLine(job: Job, spaces: readonly { id: string; name: string }[]): JobLine {
  const space = spaces.find((p) => p.id === job.spaceId)?.name ?? 'a space';
  if (isLive(job)) {
    const doing =
      job.action === 'delete'
        ? `Deleting ${files(job.total)}`
        : job.action === 'ocr'
          ? `Running OCR on ${files(job.total)}`
          : `Adding ${files(job.total)} to ${space}`;
    return {
      text: doing,
      progress:
        job.status === 'queued' && job.answered === 0
          ? 'waiting to start'
          : `${job.answered} of ${job.total} done`,
      fraction: job.total > 0 ? job.answered / job.total : 0,
      live: true,
      failures: [],
    };
  }
  const verb =
    job.action === 'delete' ? 'deleted' : job.action === 'ocr' ? 'read' : `added to ${space}`;
  const failed = job.failures.length;
  const named = job.failures
    .slice(0, FAILURES_NAMED)
    .map((failure) => `${failure.filename ?? 'A file'}: ${failure.error}`);
  const more = failed - named.length;
  const notReached = job.total - job.answered;
  return {
    text:
      failed > 0
        ? `${failed} of ${files(job.total)} could not be ${verb}`
        : `${files(notReached)} of ${job.total} could not be ${verb}`,
    progress: null,
    fraction: null,
    live: false,
    failures: [
      ...named,
      ...(more > 0 ? [`and ${more} more`] : []),
      ...(job.lastError ? [job.lastError] : []),
    ],
  };
}

export function rowJobStatus(
  id: string,
  jobs: readonly Job[],
  spaces: readonly { id: string; name: string }[]
): string | null {
  const job = jobs.find((candidate) => isLive(candidate) && candidate.pendingIds.includes(id));
  if (!job) return null;
  if (job.action === 'delete') return 'Deleting…';
  if (job.action === 'ocr') return 'Waiting for OCR';
  return `Adding to ${spaces.find((p) => p.id === job.spaceId)?.name ?? 'a space'}…`;
}
