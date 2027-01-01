'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import RenkeiMark from '@/components/renkei-mark';
import PersonFace from '@/components/person-face';
import { Icon, ICONS } from '@/components/icons';
import ReportProblem from '@/components/report-problem';
import { useNotifications } from '@/components/notification-center';
import { badgeCount, badgeLabel, badgeText } from '@/lib/notifications/needs-you';
import { useMediaQuery } from '@/lib/use-media-query';
import type { CoachAnchor } from '@/lib/coach-marks/anchors';
import { useCoachAnchor, type CoachAnchorProps } from '@/components/coach-marks/anchor';
import { useCoachMarks } from '@/components/coach-marks/context';
import type { ChatSidebarData } from '@/lib/chat/sidebar';
import { ChatList } from './chat/_components/chat-nav';
import { shouldRefreshOnReturn, type ReturnEvent } from './chat/_components/chat-nav.model';
import { OmniSearch, type OmniPage } from './omni-search';
import { GlobalShortcuts } from './global-shortcuts';
import {
  accountPlaces,
  columnPlaces,
  countText,
  isHere,
  searchPlaces,
  type NavFacts,
} from './nav.model';
import { scrollToHash } from '@/lib/hash-scroll';
import { countClass, menuClass, menuItemClass, useMenu } from '@renkei/ui';

interface NavProps {
  /** Display name from the identity spine, falling back to email/subject. */
  /** The signed-in person: whose photo the account button shows. */
  userSubject: string;
  userName: string;
  userEmail: string | null;
  isOperator: boolean;
  /** Bitbucket or GitHub is connected: the column offers Code. */
  hasCodeHost: boolean;
  /** Batch jobs is shown to this person. */
  seesBatchJobs: boolean;
  /** What the person may do (lib/permissions.ts): the menu has a row only for what they may open. */
  permissions: readonly string[];
  /** The person's chats, for the Chat section's list; null when the database is down. */
  chats: ChatSidebarData | null;
  /** Version + commit hash for display in sidebar. */
  version: string;
  children: ReactNode;
}

/** The same breakpoint collapsible-section.tsx flips on, so the app moves together. */
const NARROW = '(max-width: 1023.98px)';
const PINNED_KEY = 'renkei:nav-pinned';

/**
 * The app-wide navigation and the frame around every page: a top bar with
 * the hamburger, org name and the user; the menu itself, one list of the
 * places a person works over their recent chats (which rows, and which
 * one a path is on, is nav.model.ts's). On a wide screen the menu is a column that
 * stays open beside the page (the hamburger tucks it away, and the choice
 * is remembered in this browser); below `lg` it is the drawer that slides
 * in from the left edge. The account menu behind the avatar holds the
 * person's own settings and records, and — for operators only — the way
 * to the Organization page; the pages behind it still guard themselves,
 * the nav just does not advertise doors the user cannot open.
 */
export default function AppNav({
  userSubject,
  userName,
  userEmail,
  isOperator,
  hasCodeHost,
  seesBatchJobs,
  permissions,
  chats,
  version,
  children,
}: NavProps) {
  const isNarrow = useMediaQuery(NARROW);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  // Reads the layout's poller for the badge on the avatar.
  const { unread, needsYou } = useNotifications();
  const badge = badgeCount(unread, needsYou);
  // The Tutorials door only exists while the org has the tours switched on;
  // the target is what a tour is pointing at right now, for the menu to
  // come out for.
  const { enabled: toursEnabled, activeTarget } = useCoachMarks();
  const [signingOut, setSigningOut] = useState(false);
  const [reporting, setReporting] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const drawerRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // The places a tour may point at in the nav, registered with the
  // coach-mark engine while they are on screen. The menu renders twice
  // (drawer and column), so a group's anchor is carried by both copies.
  const menuButtonAnchor = useCoachAnchor('nav-menu-button');
  const accountAnchor = useCoachAnchor('nav-account');
  const workspaceAnchor = useCoachAnchor('nav-workspace');
  const chatAnchor = useCoachAnchor('nav-chat');
  const tutorialsAnchor = useCoachAnchor('account-tutorials');
  const anchors: Partial<Record<CoachAnchor, CoachAnchorProps>> = {
    'nav-workspace': workspaceAnchor,
    'nav-chat': chatAnchor,
    'account-tutorials': tutorialsAnchor,
  };

  // The avatar menu closes on navigation, Escape, and any click outside it.
  useEffect(() => setMenuOpen(false), [pathname]);
  // A deep link into a page (a setting, a connector) lands on its element.
  useEffect(() => scrollToHash(), [pathname]);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useMenu(menuOpen, menuRef, closeMenu);

  // Whether the column stays open on a wide screen is this browser's
  // choice; read after mount, as the server cannot know it.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(PINNED_KEY) === '0') setPinned(false);
    } catch {
      // No storage: the column simply starts open every visit.
    }
  }, []);
  const togglePinned = () => {
    setPinned((value) => {
      try {
        window.localStorage.setItem(PINNED_KEY, value ? '0' : '1');
      } catch {
        // Not remembered, still toggled.
      }
      return !value;
    });
  };

  // The chat list is the layout's server data, and only a router.refresh()
  // moves it. A phone freezes a backgrounded tab, so a reply that finished
  // while the person was in another app never reached the turn_end refresh
  // in the chat thread; coming back to the tab (or restoring it from the
  // back-forward cache) re-reads the list here, once for both copies of it.
  useEffect(() => {
    if (chats === null) return;
    // When a return re-reads is chat-nav.model.ts's shouldRefreshOnReturn.
    const onReturn = (event: ReturnEvent) => {
      const page = { visible: document.visibilityState === 'visible', online: navigator.onLine };
      if (shouldRefreshOnReturn(event, page)) router.refresh();
    };
    const onVisibility = () => onReturn({ type: 'visibilitychange' });
    const onPageShow = (event: PageTransitionEvent) =>
      onReturn({ type: 'pageshow', persisted: event.persisted });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [chats, router]);

  // The drawer closes on navigation, on Escape, and traps initial focus so a
  // keyboard user is not left tabbing through content hidden behind it.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    drawerRef.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // The column carries the places a person works; what they configure
  // for themselves is behind their avatar, and what they run for the
  // organization is the Organization page.
  const facts: NavFacts = useMemo(
    () => ({ isOperator, toursEnabled, hasCodeHost, seesBatchJobs, permissions }),
    [isOperator, toursEnabled, hasCodeHost, seesBatchJobs, permissions]
  );
  const places = columnPlaces(facts);

  // A step that spotlights something in the menu needs the menu on screen.
  // On a phone the drawer opens for it; on a wide screen a column the
  // hamburger has tucked away comes back for it. Both go when the step
  // moves on — the drawer only if the tour opened it, the column without
  // touching the remembered choice. The overlay finds the anchor once it
  // is in view; nothing here tells it to.
  const menuAnchors: (CoachAnchor | undefined)[] = [
    'nav-workspace',
    'nav-chat',
    ...places.map((place) => place.coach),
  ];
  const wanted = activeTarget !== null && menuAnchors.includes(activeTarget);
  const [revealed, setRevealed] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const openedForTour = useRef(false);
  useEffect(() => {
    setRevealed(wanted && !isNarrow);
    if (wanted && isNarrow) {
      if (!openRef.current) {
        openedForTour.current = true;
        setOpen(true);
      }
    } else if (openedForTour.current) {
      openedForTour.current = false;
      setOpen(false);
    }
  }, [wanted, isNarrow]);

  // The account menu: the person's own settings and records, then the
  // organization's doors for operators. Groups are separated by rules.
  const accountGroups = accountPlaces(facts);

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch('/api/auth/sign-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
    } finally {
      router.push('/');
      router.refresh();
    }
  }

  // Every place in the menu, for the top bar's search to find by name.
  const pages: OmniPage[] = searchPlaces(facts).map(({ href, label, icon }) => ({
    href,
    label,
    icon: ICONS[icon],
  }));

  const menu = (
    <>
      <ul className="mb-4 shrink-0 space-y-1" {...anchors['nav-workspace']}>
        {places.map((place) => {
          const here = isHere(place, pathname);
          return (
            <li key={place.href}>
              <Link
                href={place.href}
                // A row that makes something is opened by a press alone.
                prefetch={place.creates ? false : undefined}
                aria-current={here ? 'page' : undefined}
                className={`flex min-w-0 items-center gap-3 rounded-lg px-3 py-2 text-sm ${
                  here
                    ? 'bg-blue-50 font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                    : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-900'
                }`}
              >
                <Icon
                  path={ICONS[place.icon]}
                  className={`h-4 w-4 shrink-0 ${here ? '' : 'text-gray-500 dark:text-gray-400'}`}
                />
                <span className="truncate">{place.label}</span>
                {place.badge ? (
                  <span
                    data-testid="nav-badge"
                    aria-label={place.badge.label}
                    title={place.badge.label}
                    className={`${countClass()} ml-auto shrink-0`}
                  >
                    {countText(place.badge.count)}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {/*
          The person's chats, under their own day headings, keep room for
          four of them below the rows above and take what is left of the
          column; the list scrolls, the rows and the version under it do
          not (nav-chat-scroll.spec.ts).
      */}
      {chats ? (
        <div
          className="mb-3 flex min-h-[14.5rem] flex-1 flex-col border-t border-gray-200 pt-3 dark:border-gray-800"
          {...anchors['nav-chat']}
        >
          <p className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Recent chats
          </p>
          <ChatList data={chats} />
        </div>
      ) : null}

      {/* Pinned to the foot of the menu: the chat list above scrolls, this does not. */}
      <p
        className="mt-auto shrink-0 truncate border-t border-gray-200 px-2 pt-1.5 text-xs text-gray-500 dark:border-gray-800"
        title={version}
      >
        {version}
      </p>
    </>
  );

  // Below lg the column does not exist, so the hamburger opens the drawer;
  // above it, the same button shows or hides the column.
  const columnOpen = (pinned || revealed) && !isNarrow;

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur dark:border-gray-800 dark:bg-black/80">
        <button
          type="button"
          aria-label={columnOpen ? 'Hide menu' : 'Open menu'}
          aria-expanded={isNarrow ? open : columnOpen}
          onClick={() => (isNarrow ? setOpen(true) : togglePinned())}
          {...menuButtonAnchor}
          className="flex h-9 w-9 flex-col items-center justify-center gap-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-900"
        >
          <span className="h-0.5 w-5 rounded-sm bg-gray-700 dark:bg-gray-300" />
          <span className="h-0.5 w-5 rounded-sm bg-gray-700 dark:bg-gray-300" />
          <span className="h-0.5 w-5 rounded-sm bg-gray-700 dark:bg-gray-300" />
        </button>

        {/* The mark leads home at any width; its name makes room for the search on a phone. */}
        <Link
          href={`/`}
          aria-label="Renkei"
          className="flex shrink-0 items-center gap-2 font-semibold tracking-tight"
        >
          <RenkeiMark className="h-6 w-6 shrink-0" />
          <span className="hidden sm:inline">Renkei</span>
        </Link>

        <OmniSearch pages={pages} chats={chats} isOperator={isOperator} />
        <GlobalShortcuts chats={chats} isOperator={isOperator} />

        <div className="flex items-center gap-2">
          <div ref={menuRef} className="relative">
            <button
              type="button"
              title={userName}
              aria-label="Account menu"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              onClick={() => setMenuOpen((o) => !o)}
              {...accountAnchor}
              className="flex rounded-full ring-blue-300 hover:ring-2 dark:ring-blue-800"
            >
              <PersonFace subject={userSubject} name={userName} />
            </button>
            {/*
                Blue, not red. Red means an error everywhere else in this app
                — the issue counts on every builder node — and an unread
                notification is not one. It counts what is waiting on the
                person's OK beside what is unread: both are in Notifications.
              */}
            {badge > 0 ? (
              <span
                aria-label={badgeLabel(unread, needsYou)}
                className="pointer-events-none absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-semibold text-white ring-2 ring-white dark:ring-gray-950"
              >
                {badgeText(badge)}
              </span>
            ) : null}

            {menuOpen && (
              <div role="menu" className={`${menuClass()} absolute right-0 top-10 z-40 w-60 py-1`}>
                <div className="border-b border-gray-200 px-4 py-2 dark:border-gray-800">
                  <p className="truncate text-sm font-medium" title={userName}>
                    {userName}
                  </p>
                  {userEmail && userEmail !== userName && (
                    <p className="truncate text-xs text-gray-500" title={userEmail}>
                      {userEmail}
                    </p>
                  )}
                </div>
                {accountGroups.map((group, index) => (
                  <div
                    key={index}
                    className={
                      index > 0 ? 'border-t border-gray-200 dark:border-gray-800' : undefined
                    }
                  >
                    {group.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        className={`${menuItemClass()} flex w-full items-center gap-2.5 text-sm`}
                        {...(item.coach ? anchors[item.coach] : {})}
                      >
                        <Icon
                          path={ICONS[item.icon]}
                          className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400"
                        />
                        <span className="flex-1 truncate">{item.label}</span>
                        {item.label === 'Notifications' && badge > 0 ? (
                          <span className="rounded-full bg-blue-100 px-1.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                            {badgeText(badge)}
                          </span>
                        ) : null}
                      </Link>
                    ))}
                  </div>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="report-problem-open"
                  onClick={() => {
                    setMenuOpen(false);
                    setReporting(true);
                  }}
                  className={`${menuItemClass()} flex w-full items-center gap-2.5 border-t border-gray-200 text-sm dark:border-gray-800`}
                >
                  <Icon
                    path={ICONS.flag}
                    className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400"
                  />
                  <span>Report a problem</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void signOut()}
                  disabled={signingOut}
                  className={`${menuItemClass()} flex w-full items-center gap-2.5 border-t border-gray-200 text-sm dark:border-gray-800`}
                >
                  <Icon
                    path={ICONS.signOut}
                    className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400"
                  />
                  <span>{signingOut ? 'Signing out…' : 'Sign out'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      {reporting ? <ReportProblem onClose={() => setReporting(false)} /> : null}

      {/* Backdrop, below lg only */}
      <div
        onClick={() => setOpen(false)}
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity lg:hidden ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
        aria-hidden="true"
      />

      {/* Slides in from the left edge via `left`, not `transform` — a
          transform on this ancestor would create a new containing block
          for any `position: fixed` dialog opened from within it (e.g. the
          chat list's rename modal), clipping it to the drawer's own
          narrow, scrollable box instead of the viewport. */}
      <nav
        ref={drawerRef}
        tabIndex={-1}
        aria-label="Application"
        className={`fixed inset-y-0 z-50 flex w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-gray-200 bg-white p-3 outline-none transition-[left] duration-200 ease-out lg:hidden dark:border-gray-800 dark:bg-gray-950 ${
          open ? 'left-0' : '-left-full'
        }`}
      >
        <div className="mb-4 flex items-center justify-between">
          <Link href={`/`} aria-label="Renkei" className="flex items-center gap-2 font-semibold">
            <RenkeiMark className="h-6 w-6 shrink-0" />
            Renkei
          </Link>
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
            className="rounded-lg px-2 py-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-900"
          >
            ✕
          </button>
        </div>
        {menu}
      </nav>

      <div className="flex items-start">
        {/* The column — the same menu, standing beside the page from lg up */}
        {pinned || revealed ? (
          <nav
            aria-label="Application"
            className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-72 shrink-0 flex-col overflow-y-auto border-r border-gray-200 bg-white p-3 lg:flex dark:border-gray-800 dark:bg-gray-950"
          >
            {menu}
          </nav>
        ) : null}
        {/* Wide enough for the log and grant tables; narrow pages center a
            max-w-3xl block of their own inside it, and one that lays itself
            out over the whole width (Home) says `data-full-width`. */}
        <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 has-data-full-width:max-w-none px-4 py-6 sm:px-6">
          {children}
        </main>
      </div>
    </>
  );
}
