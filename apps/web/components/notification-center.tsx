'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { closeBannersFor } from '@/lib/notification-banners';
import {
  bringsUnreadFrom,
  centerReducer,
  chatOfPath,
  chatReadRequest,
  initialCenter,
  localNotice,
  storedIds,
  type AppNotification,
} from './notification-center.model';

export type { AppNotification } from './notification-center.model';

/**
 * The one place that asks "has anything happened?", shared by the nav
 * badge and the toast stack.
 *
 * ## Why polling, and not SSE
 *
 * A notification is written by `worker-agents`, in a different process from
 * whichever web replica holds this tab's connection. Streaming it would
 * mean Postgres LISTEN/NOTIFY or Redis, a long-lived connection per tab
 * through whatever proxy fronts the deployment, and reconnect handling —
 * a lot of moving parts for a payload that says "an agent sent an email".
 * The latency requirement is soft: a run takes minutes, so twenty seconds
 * is invisible.
 *
 * The cadence sits between the two existing pollers on purpose:
 * sync-progress uses 15s for an operation somebody is watching finish, and
 * auto-refresh uses 30s for a whole-page refresh. This is neither.
 *
 * ## The two rules that stop it being annoying
 *
 * The cursor advances by the SERVER's clock, never the browser's. A client
 * a few minutes fast would otherwise skip rows permanently, and a slow one
 * would show the same toast over and over.
 *
 * And the first poll after mount seeds the cursor from now, so signing in
 * on Monday does not fire three toasts about Tuesday. The backlog is the
 * badge's job; toasts are for what happens while you are looking.
 *
 * What a poll adds, and what opening a chat takes away, is decided in
 * notification-center.model.ts.
 */

const POLL_MS = 20_000;
/** A hidden tab still updates, four times slower — the badge should be
 *  roughly right when somebody comes back, and 80s is cheap. */
const HIDDEN_FACTOR = 4;

interface NotificationState {
  /** Unread count for the nav badge. */
  unread: number;
  /** How many cards are waiting on the person's OK: the badge counts them too. */
  needsYou: number;
  /** Arrivals since this tab started watching — what the toasts show. */
  arrivals: AppNotification[];
  dismiss: (id: string) => void;
  /** Puts a toast of the page's own on the pile: said in this tab, stored nowhere. */
  say: (headline: string) => void;
  /** Marks rows read on the server (toast dismissed or opened), then resyncs the badge. */
  markRead: (ids: string[]) => void;
  /** Called after the page marks things read, to resync the badge. */
  refresh: () => void;
}

const Context = createContext<NotificationState>({
  unread: 0,
  needsYou: 0,
  arrivals: [],
  dismiss: () => undefined,
  say: () => undefined,
  markRead: () => undefined,
  refresh: () => undefined,
});

export function useNotifications(): NotificationState {
  return useContext(Context);
}

export function NotificationCenter({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(centerReducer, initialCenter);
  // The cursor, always a server timestamp. In a ref because the polling
  // effect must not restart every time it moves.
  const since = useRef<string | null>(null);
  // Read inside `load`, not as a dependency — a route change must not
  // restart the polling interval, only change what the NEXT tick filters.
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  /** One poll; whether it brought something unread from the chat on screen. */
  const poll = useCallback(async (): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    try {
      const url = new URL(`/api/notifications`, window.location.origin);
      const cursor = since.current;
      if (cursor) url.searchParams.set('since', cursor);
      const response = await fetch(url.toString());
      if (!response.ok) return false;
      const body: unknown = await response.json();
      if (typeof body !== 'object' || body === null) return false;
      const parsed: {
        notifications?: AppNotification[];
        unread?: number;
        needsYou?: number;
        serverTime?: string;
      } = body;
      const fresh = Array.isArray(parsed.notifications) ? parsed.notifications : [];
      dispatch({
        type: 'polled',
        unread: typeof parsed.unread === 'number' ? parsed.unread : 0,
        needsYou: typeof parsed.needsYou === 'number' ? parsed.needsYou : 0,
        fresh,
        backlog: cursor === null,
        pathname: pathnameRef.current,
      });
      if (typeof parsed.serverTime === 'string') since.current = parsed.serverTime;
      return bringsUnreadFrom(fresh, pathnameRef.current);
    } catch {
      // Offline, a redeploy mid-flight, a 500 — the next tick tries again.
      // A notification centre must never be the thing that breaks a page.
      return false;
    }
  }, []);

  /** Marks rows read on the server; whether it took. A refusal is reconciled by the next poll. */
  const postRead = useCallback(async (body: { ids: string[] } | { chatId: string }) => {
    try {
      const response = await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return response.ok;
    } catch {
      return false;
    }
  }, []);

  /**
   * The person is looking at this page: if it is a chat, everything it
   * raised is read — its rows, its toasts, and its banners on this device.
   * A tab in the background is not being looked at; it catches up when it
   * comes to the front.
   */
  const readOpenChat = useCallback(async (): Promise<boolean> => {
    const chatId = chatOfPath(pathnameRef.current);
    if (!chatId || document.visibilityState !== 'visible') return false;
    dispatch({ type: 'pageShown', pathname: pathnameRef.current });
    void closeBannersFor(pathnameRef.current);
    return postRead(chatReadRequest(chatId));
  }, [postRead]);

  const load = useCallback(async () => {
    // Read again once marked, so the badge does not keep what was just read.
    if ((await poll()) && (await readOpenChat())) await poll();
  }, [poll, readOpenChat]);

  useEffect(() => {
    void readOpenChat().then((marked) => (marked ? poll() : undefined));
  }, [pathname, readOpenChat, poll]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const tick = () => {
      void load().finally(() => {
        if (cancelled) return;
        const hidden = typeof document !== 'undefined' && document.visibilityState !== 'visible';
        timer = setTimeout(tick, hidden ? POLL_MS * HIDDEN_FACTOR : POLL_MS);
      });
    };
    tick();

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer);
        // Marked first, so the poll's count is without them.
        void readOpenChat().finally(() => {
          if (!cancelled) tick();
        });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, readOpenChat]);

  const dismiss = useCallback((id: string) => dispatch({ type: 'dismissed', id }), []);

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  const serial = useRef(0);
  const say = useCallback((headline: string) => {
    serial.current += 1;
    dispatch({
      type: 'said',
      notice: localNotice(serial.current, headline, new Date().toISOString()),
    });
  }, []);

  const markRead = useCallback(
    (all: string[]) => {
      const ids = storedIds(all);
      if (ids.length === 0) return;
      void postRead({ ids }).then(() => load());
    },
    [postRead, load]
  );

  const { unread, needsYou, arrivals } = state;
  const value = useMemo(
    () => ({ unread, needsYou, arrivals, dismiss, say, markRead, refresh }),
    [unread, needsYou, arrivals, dismiss, say, markRead, refresh]
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
