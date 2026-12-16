'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';

/**
 * why: polling, not SSE. A notification is written by `worker-agents`, in a
 * different process from whichever web replica holds this tab's connection.
 * Streaming it would mean Postgres LISTEN/NOTIFY or Redis, a long-lived
 * connection per tab through whatever proxy fronts the deployment, and
 * reconnect handling. The latency requirement is soft: a run takes minutes,
 * so twenty seconds is invisible.
 *
 * why: the cadence sits between the two existing pollers on purpose.
 * sync-progress uses 15s for an operation somebody is watching finish, and
 * auto-refresh uses 30s for a whole-page refresh. This is neither.
 *
 * invariant: the cursor advances by the server's clock, never the
 * browser's. A client a few minutes fast would otherwise skip rows
 * permanently, and a slow one would show the same toast over and over.
 *
 * invariant: the first poll after mount seeds the cursor from now, so
 * signing in on Monday does not fire three toasts about Tuesday. The
 * backlog is the badge's job; toasts are for what happens while you are
 * looking.
 */

const POLL_MS = 20_000;
/**
 * why: a hidden tab still updates, four times slower. The badge should be
 * roughly right when somebody comes back, and 80s is cheap.
 */
const HIDDEN_FACTOR = 4;

/**
 * why: these kinds are already rendered inline where they happen: a
 * question or permission ask on the run or chat page parked behind it, a
 * reply in the chat itself. A toast too, while that exact page is the one
 * open, would only repeat what is on screen. Everything else (a ticket
 * filed, a run finishing, a share) is worth a toast whatever page this tab
 * is on.
 */
const CONVERSATIONAL_KINDS = new Set(['question', 'approval', 'chat_reply', 'chat_permission']);

/**
 * invariant: a chat's ask or reply carries its own page as `refUrl`. An
 * agent run's carries no `refUrl` (the row predates that field for these
 * kinds on older data) but always carries `agentId` and `runId`, matched
 * the way the notifications page's own `runHref` is, against both the plain
 * and admin run pages.
 */
function alreadyVisibleAt(entry: AppNotification, pathname: string): boolean {
  if (!CONVERSATIONAL_KINDS.has(entry.kind)) return false;
  if (entry.kind === 'question' || entry.kind === 'approval') {
    return (
      entry.agentId !== null &&
      entry.runId !== null &&
      pathname.endsWith(`/agents/${entry.agentId}/runs/${entry.runId}`)
    );
  }
  return entry.refUrl !== null && pathname === entry.refUrl;
}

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
  /**
   * invariant: batch-job rows carry their counts here
   * (lib/notifications/batch-meta.ts).
   */
  meta: unknown;
  readAt: string | null;
  createdAt: string;
}

interface NotificationState {
  unread: number;
  /**
   * invariant: how many cards are waiting on the person's OK. The badge
   * counts them too.
   */
  needsYou: number;
  /** invariant: arrivals since this tab started watching. */
  arrivals: AppNotification[];
  dismiss: (id: string) => void;
  markRead: (ids: string[]) => void;
  refresh: () => void;
}

const Context = createContext<NotificationState>({
  unread: 0,
  needsYou: 0,
  arrivals: [],
  dismiss: () => undefined,
  markRead: () => undefined,
  refresh: () => undefined,
});

export function useNotifications(): NotificationState {
  return useContext(Context);
}

export function NotificationCenter({ children }: { children: ReactNode }) {
  const [unread, setUnread] = useState(0);
  const [needsYou, setNeedsYou] = useState(0);
  const [arrivals, setArrivals] = useState<AppNotification[]>([]);
  // invariant: the cursor is always a server timestamp.
  //
  // why: in a ref because the polling effect must not restart every time it
  // moves.
  const since = useRef<string | null>(null);
  const seeded = useRef(false);
  // why: read inside `load`, not as a dependency. A route change must not
  // restart the polling interval, only change what the next tick filters.
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const load = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const url = new URL(`/api/notifications`, window.location.origin);
      if (since.current) url.searchParams.set('since', since.current);
      const response = await fetch(url.toString());
      if (!response.ok) return;
      const body: unknown = await response.json();
      if (typeof body !== 'object' || body === null) return;
      const parsed: {
        notifications?: AppNotification[];
        unread?: number;
        needsYou?: number;
        serverTime?: string;
      } = body;

      setUnread(typeof parsed.unread === 'number' ? parsed.unread : 0);
      setNeedsYou(typeof parsed.needsYou === 'number' ? parsed.needsYou : 0);

      const fresh = Array.isArray(parsed.notifications) ? parsed.notifications : [];
      // why: the first pass only establishes where "now" is. Anything
      // already there belongs to the badge and the page, not to the corner
      // of the screen. The badge above still counts everything; only the
      // toast pile skips what is already on screen.
      if (seeded.current && fresh.length > 0) {
        const toastable = fresh.filter((entry) => !alreadyVisibleAt(entry, pathnameRef.current));
        if (toastable.length > 0) {
          setArrivals((current) => {
            const known = new Set(current.map((entry) => entry.id));
            const added = toastable.filter((entry) => !known.has(entry.id));
            return added.length > 0 ? [...added, ...current] : current;
          });
        }
      }
      seeded.current = true;
      if (typeof parsed.serverTime === 'string') since.current = parsed.serverTime;
    } catch {
      // why: offline, a redeploy mid-flight, a 500: the next tick tries
      // again. A notification centre must never be the thing that breaks a
      // page.
    }
  }, []);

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
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const dismiss = useCallback((id: string) => {
    setArrivals((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  const markRead = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      // why: fire and forget. A refusal is reconciled by the next poll.
      void fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
        .then(() => load())
        .catch(() => undefined);
    },
    [load]
  );

  return (
    <Context.Provider value={{ unread, needsYou, arrivals, dismiss, markRead, refresh }}>
      {children}
    </Context.Provider>
  );
}
