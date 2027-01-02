/**
 * What the notification centre holds (notification-center.tsx): the nav
 * badge's counts, the arrivals the corner toasts show, and the polling
 * cursor — and what an open chat does to them.
 *
 * Opening a chat reads everything that chat raised, however the person got
 * there: a reply, a permission ask and three things on a pull request it
 * watches are all answered by looking at it. So is anything it raises while
 * it stays on screen. The component says which page is showing and makes
 * the calls; which rows are toasts and when a chat's rows are to be marked
 * read is decided here (notification-center.model.test.ts).
 */

export interface AppNotification {
  id: string;
  kind: string;
  category: string | null;
  connector: string | null;
  tool: string | null;
  entity: string | null;
  headline: string;
  refUrl: string | null;
  agentId: string | null;
  agentName: string | null;
  runId: string | null;
  /** Batch-job rows carry their counts here — see lib/notifications/batch-meta.ts. */
  meta: unknown;
  readAt: string | null;
  createdAt: string;
}

export interface CenterState {
  /** Unread count for the nav badge. */
  unread: number;
  /** How many cards are waiting on the person's OK: the badge counts them too. */
  needsYou: number;
  /** Arrivals since this tab started watching — what the toasts show. */
  arrivals: AppNotification[];
}

export type CenterAction =
  | {
      type: 'polled';
      unread: number;
      needsYou: number;
      fresh: AppNotification[];
      /**
       * Asked with no cursor, as a tab's first poll is: it only establishes
       * where "now" is. What it lists belongs to the badge and the page,
       * not to the corner of the screen.
       */
      backlog: boolean;
      /** The page on screen as the answer landed. */
      pathname: string;
    }
  /** The page itself has something to say (a save that skipped someone): a toast of this tab alone. */
  | { type: 'said'; notice: AppNotification }
  | { type: 'dismissed'; id: string }
  /** The person is looking at this page. */
  | { type: 'pageShown'; pathname: string };

export const initialCenter: CenterState = {
  unread: 0,
  needsYou: 0,
  arrivals: [],
};

const LOCAL = 'local:';

/**
 * A toast the page raises itself: it is stored nowhere, so it counts in
 * no badge and there is nothing to mark read. The caller gives the id's
 * number and the time.
 */
export function localNotice(serial: number, headline: string, at: string): AppNotification {
  return {
    id: `${LOCAL}${serial}`,
    kind: 'notice',
    category: null,
    connector: null,
    tool: null,
    entity: null,
    headline,
    refUrl: null,
    agentId: null,
    agentName: null,
    runId: null,
    meta: null,
    readAt: null,
    createdAt: at,
  };
}

/** The ids among these the server knows: a page's own toast is not one. */
export const storedIds = (ids: readonly string[]): string[] =>
  ids.filter((id) => !id.startsWith(LOCAL));

/** The chat a path is the page of; null for every other page. */
export function chatOfPath(pathname: string): string | null {
  return /^\/chat\/([0-9a-f-]{36})$/i.exec(pathname)?.[1] ?? null;
}

/** Whether the row leads to the chat this page is. */
function raisedByChatOn(entry: AppNotification, pathname: string): boolean {
  return chatOfPath(pathname) !== null && entry.refUrl === pathname;
}

/**
 * Whether the row is already on screen, so a toast would only repeat it:
 * anything the open chat raised, or a question or approval on the page of
 * the run that is parked behind it. That row carries no `refUrl`; it is
 * matched by its agent and run, against the plain and admin run pages.
 * Everything else (a ticket filed, a run finishing) is worth a toast
 * whatever page this is.
 */
function alreadyVisibleAt(entry: AppNotification, pathname: string): boolean {
  if (entry.kind === 'question' || entry.kind === 'approval') {
    return (
      entry.agentId !== null &&
      entry.runId !== null &&
      pathname.endsWith(`/agents/${entry.agentId}/runs/${entry.runId}`)
    );
  }
  return raisedByChatOn(entry, pathname);
}

export function centerReducer(state: CenterState, action: CenterAction): CenterState {
  switch (action.type) {
    case 'polled': {
      const known = new Set(state.arrivals.map((entry) => entry.id));
      const added = action.backlog
        ? []
        : action.fresh.filter(
            (entry) => !known.has(entry.id) && !alreadyVisibleAt(entry, action.pathname)
          );
      return {
        unread: action.unread,
        needsYou: action.needsYou,
        arrivals: added.length > 0 ? [...added, ...state.arrivals] : state.arrivals,
      };
    }
    case 'said':
      return { ...state, arrivals: [action.notice, ...state.arrivals] };
    case 'dismissed':
      return { ...state, arrivals: state.arrivals.filter((entry) => entry.id !== action.id) };
    case 'pageShown': {
      const arrivals = state.arrivals.filter((entry) => !raisedByChatOn(entry, action.pathname));
      return arrivals.length === state.arrivals.length ? state : { ...state, arrivals };
    }
  }
}

/** Whether a poll brought something unread from the chat on screen, to be marked read at once. */
export function bringsUnreadFrom(fresh: AppNotification[], pathname: string): boolean {
  return fresh.some((entry) => entry.readAt === null && raisedByChatOn(entry, pathname));
}

/** What opening a chat POSTs to /api/notifications: every row that leads to it, read. */
export function chatReadRequest(chatId: string): { chatId: string } {
  return { chatId };
}
