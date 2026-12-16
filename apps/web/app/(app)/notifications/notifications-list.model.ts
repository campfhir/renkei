/**
 * invariant: the server page hands the component the newest PAGE_SIZE rows
 * (`rows`), re-queried on every refresh. They are never copied into this state,
 * so every selector that needs them takes them as an argument.
 */

import { isRecord, isString } from '@renkei/guards';
import {
  batchNotificationHref,
  batchNotificationProgress,
  isBatchNotificationKind,
  parseBatchNotificationMeta,
  type BatchNotificationMeta,
} from '@/lib/notifications/batch-meta';

export interface NotificationCard {
  id: string;
  /**
   * invariant: one of 'run_started' | 'run_finished' | 'run_failed' |
   * 'run_paused' | 'act' | 'agent_edited' | 'agent_disabled' | 'batch_started'
   * | 'batch_finished' | 'batch_failed' | 'approval' | 'question' |
   * 'chat_shared' | 'agent_shared' | 'chat_reply' | 'chat_permission' |
   * 'artifact_shared' | 'artifact_copied' | 'artifact_transferred'.
   */
  kind: string;
  connector: string | null;
  /**
   * example: a singular noun for the linked thing: 'issue', 'note', 'meeting',
   * 'batch'.
   */
  entity: string | null;
  headline: string;
  refUrl: string | null;
  agentId: string | null;
  agentName: string | null;
  runId: string | null;
  /**
   * invariant: batch-job rows carry their counts here
   * (lib/notifications/batch-meta.ts).
   */
  meta: unknown;
  unread: boolean;
  /** invariant: an ISO timestamp, serialized by the server page. */
  createdAt: string;
}

/**
 * invariant: one row as the polling and paging API
 * (app/api/notifications/route.ts) shapes it.
 */
export interface NotificationApiRow {
  id: string;
  kind: string;
  connector: string | null;
  entity: string | null;
  headline: string;
  refUrl: string | null;
  agentId: string | null;
  agentName: string | null;
  runId: string | null;
  meta: unknown;
  readAt: string | null;
  createdAt: string;
}

/** invariant: the route's MAX_LIMIT. */
export const MORE_LIMIT = 100;

export function toCard(row: NotificationApiRow): NotificationCard {
  return {
    id: row.id,
    kind: row.kind,
    connector: row.connector,
    entity: row.entity,
    headline: row.headline,
    refUrl: row.refUrl,
    agentId: row.agentId,
    agentName: row.agentName,
    runId: row.runId,
    meta: row.meta ?? null,
    unread: row.readAt === null,
    createdAt: row.createdAt,
  };
}

const nullableString = (value: unknown): string | null => (isString(value) ? value : null);

/**
 * why: a row missing its id, kind, headline or timestamp is dropped, not drawn
 * half-empty.
 */
export function parseMorePage(body: unknown): NotificationCard[] {
  const list = isRecord(body) && Array.isArray(body.notifications) ? body.notifications : [];
  return list.flatMap((row: unknown): NotificationCard[] => {
    if (!isRecord(row)) return [];
    const { id, kind, headline, createdAt } = row;
    if (!isString(id) || !isString(kind) || !isString(headline) || !isString(createdAt)) return [];
    return [
      toCard({
        id,
        kind,
        headline,
        createdAt,
        connector: nullableString(row.connector),
        entity: nullableString(row.entity),
        refUrl: nullableString(row.refUrl),
        agentId: nullableString(row.agentId),
        agentName: nullableString(row.agentName),
        runId: nullableString(row.runId),
        meta: row.meta,
        readAt: nullableString(row.readAt),
      }),
    ];
  });
}

export interface FeedState {
  /** invariant: appended after `rows`; only ever grows. */
  extraRows: NotificationCard[];
  hasMore: boolean;
  loadingMore: boolean;
  /** invariant: deleted this visit: hidden at once, gone for real on the next refresh. */
  removed: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  /** invariant: one menu open at a time. */
  menuFor: string | null;
  /** invariant: null when the delete confirmation is closed. */
  confirming: string[] | null;
  deleting: boolean;
  markingAll: boolean;
  /**
   * why: sits between the real unread count and "0 unread now", so a
   * still-loading server refresh doesn't flash the button back.
   */
  allMarkedRead: boolean;
  /** invariant: read state changed this visit: id to whether it is now read. */
  readOverride: ReadonlyMap<string, boolean>;
}

export type FeedAction =
  | { type: 'toggle'; id: string }
  | { type: 'selectAll'; ids: string[] }
  | { type: 'selectNone' }
  | { type: 'menuToggled'; id: string }
  | { type: 'menuClosed' }
  | { type: 'deleteAsked'; ids: string[] }
  | { type: 'deleteCancelled' }
  | { type: 'deleteSent' }
  | { type: 'deleted'; ids: string[] }
  /** invariant: the delete was refused or never arrived: nothing was deleted. */
  | { type: 'deleteFailed' }
  /** invariant: optimistic: the row changes before the POST answers. */
  | { type: 'readChanged'; ids: string[]; read: boolean }
  | { type: 'markAllSent' }
  /** why: `ids` is every row loaded, so each one dims at once. */
  | { type: 'markedAll'; ids: string[] }
  | { type: 'markAllFailed' }
  | { type: 'moreSent' }
  | { type: 'moreLoaded'; rows: NotificationCard[] }
  /** why: leaves "Show more" up, so the person can just try again. */
  | { type: 'moreFailed' };

export function initFeed(initialHasMore: boolean): FeedState {
  return {
    extraRows: [],
    hasMore: initialHasMore,
    loadingMore: false,
    removed: new Set(),
    selected: new Set(),
    menuFor: null,
    confirming: null,
    deleting: false,
    markingAll: false,
    allMarkedRead: false,
    readOverride: new Map(),
  };
}

function withRead(
  current: ReadonlyMap<string, boolean>,
  ids: string[],
  read: boolean
): ReadonlyMap<string, boolean> {
  const next = new Map(current);
  for (const id of ids) next.set(id, read);
  return next;
}

export function feedReducer(state: FeedState, action: FeedAction): FeedState {
  switch (action.type) {
    case 'toggle': {
      const selected = new Set(state.selected);
      if (selected.has(action.id)) selected.delete(action.id);
      else selected.add(action.id);
      return { ...state, selected };
    }
    case 'selectAll':
      return { ...state, selected: new Set(action.ids) };
    case 'selectNone':
      return { ...state, selected: new Set() };
    case 'menuToggled':
      return { ...state, menuFor: state.menuFor === action.id ? null : action.id };
    case 'menuClosed':
      return { ...state, menuFor: null };
    case 'deleteAsked':
      return { ...state, menuFor: null, confirming: action.ids };
    case 'deleteCancelled':
      // why: not while the delete is on its way: the answer still has to land.
      return state.deleting ? state : { ...state, confirming: null };
    case 'deleteSent':
      return { ...state, deleting: true };
    case 'deleted':
      return {
        ...state,
        deleting: false,
        confirming: null,
        selected: new Set(),
        removed: new Set([...state.removed, ...action.ids]),
      };
    case 'deleteFailed':
      // why: the dialog stays up and the rows stay, so the person can retry.
      return { ...state, deleting: false };
    case 'readChanged':
      if (action.ids.length === 0) return state;
      return { ...state, readOverride: withRead(state.readOverride, action.ids, action.read) };
    case 'markAllSent':
      return { ...state, markingAll: true };
    case 'markedAll':
      return {
        ...state,
        markingAll: false,
        allMarkedRead: true,
        readOverride: withRead(state.readOverride, action.ids, true),
      };
    case 'markAllFailed':
      return { ...state, markingAll: false };
    case 'moreSent':
      return { ...state, loadingMore: true };
    case 'moreLoaded':
      return {
        ...state,
        loadingMore: false,
        extraRows: [...state.extraRows, ...action.rows],
        // why: fewer than asked for means the table ran out, not the limit.
        hasMore: state.hasMore && action.rows.length >= MORE_LIMIT,
      };
    case 'moreFailed':
      return { ...state, loadingMore: false };
  }
}

/**
 * why: deduped by id. A refresh can shift `rows`' window enough to overlap the
 * oldest page at the edges, and `rows` (always the current truth) wins.
 */
export function allRows(state: FeedState, rows: NotificationCard[]): NotificationCard[] {
  const seen = new Set(rows.map((row) => row.id));
  return [...rows, ...state.extraRows.filter((row) => !seen.has(row.id))];
}

export function visibleRows(state: FeedState, rows: NotificationCard[]): NotificationCard[] {
  return allRows(state, rows).filter((row) => !state.removed.has(row.id));
}

export function isUnread(state: FeedState, row: NotificationCard): boolean {
  const override = state.readOverride.get(row.id);
  return override === undefined ? row.unread : !override;
}

export function selectionMode(state: FeedState): boolean {
  return state.selected.size > 0;
}

export function allSelected(state: FeedState, rows: NotificationCard[]): boolean {
  return selectionMode(state) && state.selected.size === visibleRows(state, rows).length;
}

/**
 * invariant: `unreadCount` is the server's true total, which can be more than
 * are loaded.
 */
export function markAllBanner(
  state: FeedState,
  rows: NotificationCard[],
  unreadCount: number
): string | null {
  if (state.allMarkedRead || unreadCount <= 0 || selectionMode(state)) return null;
  const shown = visibleRows(state, rows).length;
  return `${unreadCount} unread${unreadCount > shown ? ' (some not shown below)' : ''}`;
}

export function showMoreVisible(state: FeedState, nearBottom: boolean): boolean {
  return state.hasMore && nearBottom && !selectionMode(state);
}

export function confirmWording(count: number): { title: string; body: string } {
  return count === 1
    ? { title: 'Delete this notification?', body: 'It disappears' }
    : { title: `Delete ${count} notifications?`, body: 'They disappear' };
}

export function readRequest(ids: string[], read: boolean): { ids: string[]; unread?: true } {
  return read ? { ids } : { ids, unread: true };
}

/**
 * why: one `{ all: true }`, not one id per row, so it reaches rows past the
 * page that never loaded.
 */
export const MARK_ALL_REQUEST = { all: true } as const;

export function deleteRequest(ids: string[]): { ids: string[] } {
  return { ids };
}

/**
 * why: cursored on the oldest loaded row's own timestamp so no row is skipped
 * or repeated.
 *
 * invariant: null when there is nothing to ask: already loading, nothing more,
 * or no row to cursor on.
 */
export function moreQuery(
  state: FeedState,
  rows: NotificationCard[]
): { before: string; limit: string } | null {
  if (state.loadingMore || !state.hasMore) return null;
  const loaded = allRows(state, rows);
  const oldest = loaded[loaded.length - 1];
  if (!oldest) return null;
  return { before: oldest.createdAt, limit: String(MORE_LIMIT) };
}

export function rowClick(
  state: FeedState,
  modifiers: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }
): 'select' | 'open' {
  return selectionMode(state) || modifiers.shiftKey || modifiers.metaKey || modifiers.ctrlKey
    ? 'select'
    : 'open';
}

/**
 * why: a `refUrl` on this origin (a chat, a permission ask) opens in this tab,
 * like every other in-app link; the provider's own link opens in a new one.
 */
export function refLinkAttrs(refUrl: string): { target?: string; rel?: string } {
  return refUrl.startsWith('/') && !refUrl.startsWith('//')
    ? {}
    : { target: '_blank', rel: 'noopener noreferrer' };
}

/**
 * why: a row that leaves the feed is marked read without redrawing the feed
 * behind it. A redraw landing while the next page is still loading can call the
 * load off.
 */
export function openLeavesFeed(row: NotificationCard): boolean {
  if (row.refUrl) return refLinkAttrs(row.refUrl).target === undefined;
  return rowLinks(row).primaryInAppHref !== null;
}

export interface RowLinks {
  openLabel: string;
  runHref: string | null;
  /** invariant: the in-app thing the row is about: an agent, or a batch's own page. */
  agentHref: string | null;
  inAppLabel: string;
  /**
   * why: what the headline opens when there is no `refUrl`: `agentHref`, else
   * the run. A row with neither a link nor an agent still belongs to a run, and
   * must not be unopenable.
   */
  primaryInAppHref: string | null;
  /** why: the run is already the headline's link, so the menu has no "Show run". */
  runIsPrimary: boolean;
  batch: BatchNotificationMeta | null;
  /** example: a batch row's counts, "3 of 10 done"; '' otherwise. */
  batchProgress: string;
}

export function rowLinks(row: NotificationCard): RowLinks {
  const openLabel =
    row.kind === 'chat_reply' || row.kind === 'chat_permission'
      ? 'Open chat'
      : `Open ${row.entity ?? 'link'}`;
  const runHref = row.runId && row.agentId ? `/agents/${row.agentId}/runs/${row.runId}` : null;
  const batch = isBatchNotificationKind(row.kind) ? parseBatchNotificationMeta(row.meta) : null;
  const agentHref = batch
    ? batchNotificationHref(batch)
    : (row.kind === 'agent_edited' ||
          row.kind === 'agent_disabled' ||
          row.kind === 'agent_shared') &&
        row.agentId
      ? `/agents/${row.agentId}`
      : null;
  const runIsPrimary = !row.refUrl && !agentHref && runHref !== null;
  return {
    openLabel,
    runHref,
    agentHref,
    inAppLabel: batch ? 'Open batch' : 'Open bot',
    primaryInAppHref: agentHref ?? (runIsPrimary ? runHref : null),
    runIsPrimary,
    batch,
    batchProgress: batch ? batchNotificationProgress(batch) : '',
  };
}

export function dayLabel(when: Date, today: Date): string {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((day(today).getTime() - day(when).getTime()) / 86_400_000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return when.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

/** invariant: the rows arrive newest first, and the order is kept. */
export function groupByDay(
  rows: NotificationCard[],
  now: Date
): { label: string; rows: NotificationCard[] }[] {
  const days: { label: string; rows: NotificationCard[] }[] = [];
  for (const row of rows) {
    const label = dayLabel(new Date(row.createdAt), now);
    const last = days[days.length - 1];
    if (last && last.label === label) last.rows.push(row);
    else days.push({ label, rows: [row] });
  }
  return days;
}
