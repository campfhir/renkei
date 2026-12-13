/**
 * The app menu's places, with no React: which rows the column shows, which
 * one a path is on, and what sits behind the avatar instead. nav.tsx draws
 * from this, twice (the column and the drawer), and the top bar's search
 * finds its pages here. Tested in nav.model.test.ts.
 *
 * The column is the handful of places a person works, in one list with no
 * headings: Home, New chat, Agents, Library, Projects, Spaces and Code. What a person
 * sets up or looks back on is behind the avatar. Knowledge, Artifacts and
 * Files are one place, the Library, and each keeps its own address under
 * it (components/library-tabs.tsx moves between them).
 */

import type { CoachAnchor } from '@/lib/coach-marks/anchors';

/** The glyph a place is drawn with, by its name in components/icons.tsx. */
export type NavIcon =
  | 'plus'
  | 'home'
  | 'chat'
  | 'agent'
  | 'book'
  | 'layers'
  | 'folder'
  | 'pages'
  | 'planet'
  | 'flag'
  | 'code'
  | 'changeRequest'
  | 'bell'
  | 'sliders'
  | 'plug'
  | 'bulb'
  | 'promptLibrary'
  | 'brain'
  | 'dataTable'
  | 'tool'
  | 'chart'
  | 'activity'
  | 'building'
  | 'info';

export interface NavPlace {
  href: string;
  label: string;
  icon: NavIcon;
  /** Only the exact path counts: Home, whose prefix is every page. */
  exact?: boolean;
  /** Opening it makes something (a chat), so only a press may: never fetched ahead. */
  creates?: boolean;
  /** Paths under `href` that belong to another place, not this one. */
  except?: readonly string[];
  /** Paths elsewhere that are this place too: the Library's three pages. */
  also?: readonly string[];
  /** A count at the row's right edge: changes waiting for approval. */
  badge?: { count: number; label: string };
  /** The coach-mark anchor a tour may spotlight this row by. */
  coach?: CoachAnchor;
}

/** What the menu needs to know about the person looking at it. */
export interface NavFacts {
  isOperator: boolean;
  /** Admin changes waiting for an operator; null when not an operator's to see. */
  pendingChanges: number | null;
  /** Whether this person has connected Microsoft Fabric: its page gets a row. */
  fabricConnected: boolean;
  /** Whether the organization has the tours switched on. */
  toursEnabled: boolean;
}

/**
 * Starting a chat: a row of the column, and a page the search finds. It is
 * the column's one way into chat, in place of a row that opened the most
 * recent one: the person's chats are listed right under the rows, and a
 * chat they are in is lit there, so this row is never the page they are on.
 */
export const NEW_CHAT: NavPlace = {
  href: '/chat/new',
  label: 'New chat',
  icon: 'plus',
  exact: true,
  creates: true,
};

const CHANGES_HREF = '/changes';

/** The Library's three pages, in the order its tabs show them. */
export const LIBRARY_PAGES: readonly NavPlace[] = [
  { href: '/knowledge', label: 'Knowledge', icon: 'book' },
  { href: '/chat/artifacts', label: 'Artifacts', icon: 'layers' },
  { href: '/files', label: 'Files', icon: 'folder' },
];

function isAt(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

/** Whether a path is on this place: its own page, anything under it, or a page it also holds. */
export function isHere(place: NavPlace, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (place.exact) return path === place.href;
  if ((place.except ?? []).some((root) => isAt(path, root))) return false;
  return [place.href, ...(place.also ?? [])].some((root) => isAt(path, root));
}

/** What a badge shows for a count: the number, or "99+" past two digits. */
export function countText(count: number): string {
  return count > 99 ? '99+' : String(count);
}

function changes(facts: NavFacts): NavPlace {
  const waiting = facts.pendingChanges ?? 0;
  return {
    href: CHANGES_HREF,
    label: 'Changes',
    icon: 'changeRequest',
    badge: waiting > 0 ? { count: waiting, label: `${waiting} waiting for approval` } : undefined,
  };
}

/**
 * The column's rows, top to bottom. Changes is an operator's, and only
 * while it matters: when something waits for approval, or while they are
 * on its page (so approving the last one does not take the row from under
 * them). With nothing waiting it is behind the avatar.
 */
export function columnPlaces(facts: NavFacts, pathname: string): NavPlace[] {
  const places: NavPlace[] = [
    { href: '/', label: 'Home', icon: 'home', exact: true },
    NEW_CHAT,
    { href: '/agents', label: 'Bots', icon: 'agent' },
    {
      href: '/library',
      label: 'Library',
      icon: 'book',
      also: LIBRARY_PAGES.map((page) => page.href),
    },
    { href: '/projects', label: 'Projects', icon: 'flag' },
    { href: '/spaces', label: 'Spaces', icon: 'planet' },
    // Code spaces: a repository to work in. A row of its own because the
    // people who use it use it all day.
    { href: '/code', label: 'Code', icon: 'code' },
  ];
  if (facts.isOperator) {
    const row = changes(facts);
    if (row.badge || isHere(row, pathname)) places.push(row);
  }
  return places;
}

/**
 * The account menu behind the avatar, in groups a rule separates: what the
 * person sets up, what the assistant keeps for them, their own records,
 * the organization's doors for an operator, and About.
 */
export function accountPlaces(facts: NavFacts): NavPlace[][] {
  const groups: NavPlace[][] = [
    [
      { href: '/notifications', label: 'Notifications', icon: 'bell' },
      { href: '/preferences', label: 'Preferences', icon: 'sliders' },
      { href: '/connectors', label: 'Connectors', icon: 'plug' },
      // The tours: replay one, or turn off the ones that start unasked.
      ...(facts.toursEnabled
        ? [
            {
              href: '/tutorials',
              label: 'Tutorials',
              icon: 'bulb',
              coach: 'account-tutorials',
            } satisfies NavPlace,
          ]
        : []),
    ],
    [
      { href: '/chat/prompts', label: 'Prompt libraries', icon: 'promptLibrary' },
      { href: '/chat/memory', label: 'Memory', icon: 'brain' },
      // Microsoft Fabric's workspaces, for someone who connected it.
      ...(facts.fabricConnected
        ? [{ href: '/fabric', label: 'Fabric', icon: 'dataTable' } satisfies NavPlace]
        : []),
    ],
    [
      { href: '/batch-jobs', label: 'Batch jobs', icon: 'layers' },
      { href: '/usage', label: 'Tools', icon: 'tool' },
      { href: '/utilization', label: 'My usage', icon: 'chart' },
      // Mail review is deliberately unlinked: mail is no longer indexed, so
      // there is nothing to correct. The route still answers pending its
      // removal; nothing should lead a person there.
      { href: '/logs', label: 'Activity', icon: 'activity' },
    ],
  ];
  if (facts.isOperator) {
    groups.push([{ href: '/admin', label: 'Organization', icon: 'building' }, changes(facts)]);
  }
  groups.push([{ href: '/about', label: 'About', icon: 'info' }]);
  return groups;
}

/**
 * Every place the top bar's search finds by name: the column,
 * the Library's three pages under the names people know them by, and the
 * account menu. Each address once, the column's wording first.
 */
export function searchPlaces(facts: NavFacts): NavPlace[] {
  const all = [...columnPlaces(facts, '/'), ...LIBRARY_PAGES, ...accountPlaces(facts).flat()];
  const seen = new Set<string>();
  return all.filter((place) => {
    if (seen.has(place.href)) return false;
    seen.add(place.href);
    return true;
  });
}
