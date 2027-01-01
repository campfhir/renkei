/**
 * The app menu's places, with no React: which rows the column shows, which
 * one a path is on, and what sits behind the avatar instead. nav.tsx draws
 * from this, twice (the column and the drawer), and the top bar's search
 * finds its pages here. Tested in nav.model.test.ts.
 *
 * The column is the handful of places a person works, in one list with no
 * headings: Home, New chat, Agents, Library, Projects, Spaces and Code. What a person
 * sets up or looks back on is behind the avatar. The Library is one page,
 * its search; Artifacts and Files keep pages of their own, linked from it
 * and lit under its row.
 */

import { mayUse } from '@/lib/permissions';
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
  | 'people'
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
  /** Paths elsewhere that are this place too: the pages the Library links to. */
  also?: readonly string[];
  /** A count at the row's right edge. */
  badge?: { count: number; label: string };
  /** The coach-mark anchor a tour may spotlight this row by. */
  coach?: CoachAnchor;
}

/** What the menu needs to know about the person looking at it. */
export interface NavFacts {
  isOperator: boolean;
  /** Whether the organization has the tours switched on. */
  toursEnabled: boolean;
  /** The person has Bitbucket or GitHub connected (lib/code/access.ts `hasCodeHost`). */
  hasCodeHost: boolean;
  /** Batch jobs is shown to this person (lib/batch-jobs/access.ts): most people never see it. */
  seesBatchJobs: boolean;
  /** What the person may do (lib/permissions.ts); absent, every place is theirs. */
  permissions?: readonly string[];
}

/** The places among these the person may go to: a row leading nowhere is not drawn. */
function theirs(places: NavPlace[], facts: Pick<NavFacts, 'permissions'>): NavPlace[] {
  const held = facts.permissions;
  return held ? places.filter((place) => mayUse(held, place.href)) : places;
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

/**
 * The two pages the Library links to and does not hold: managing one's
 * own files, and the organization's network shares. The menu's Library
 * row is lit on them too.
 */
export const LIBRARY_LINKS: readonly NavPlace[] = [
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

/**
 * The column's rows, top to bottom. Code is there only for someone with a
 * code host connected: without one there is no repository to work in.
 */
export function columnPlaces(facts: Pick<NavFacts, 'hasCodeHost' | 'permissions'>): NavPlace[] {
  const places: NavPlace[] = [
    { href: '/', label: 'Home', icon: 'home', exact: true },
    NEW_CHAT,
    { href: '/agents', label: 'Bots', icon: 'agent' },
    {
      href: '/library',
      label: 'Library',
      icon: 'book',
      // Knowledge's old addresses lead here, and are lit until they have.
      also: ['/knowledge', ...LIBRARY_LINKS.map((page) => page.href)],
    },
    { href: '/projects', label: 'Projects', icon: 'flag' },
    { href: '/spaces', label: 'Spaces', icon: 'planet' },
    // Code spaces: a repository to work in. A row of its own because the
    // people who use it use it all day.
    ...(facts.hasCodeHost ? [{ href: '/code', label: 'Code', icon: 'code' } as const] : []),
  ];
  return theirs(places, facts);
}

/**
 * The three Preferences sections people look for by name: the search
 * finds each as a page of its own, though the menu reaches them through
 * Preferences.
 */
export const PREFERENCES_LINKS: readonly NavPlace[] = [
  { href: '/preferences/connectors', label: 'Connectors', icon: 'plug' },
  { href: '/preferences/prompts', label: 'Prompt libraries', icon: 'promptLibrary' },
  { href: '/preferences/memory', label: 'Memory', icon: 'brain' },
];

/**
 * The account menu behind the avatar, in groups a rule separates: what the
 * person sets up, their own records, the organization's doors for an
 * operator, and About. Connectors, Prompt libraries and Memory are
 * sections of Preferences, and usage is Activity's first tab.
 */
export function accountPlaces(facts: NavFacts): NavPlace[][] {
  const groups: NavPlace[][] = [
    [
      { href: '/notifications', label: 'Notifications', icon: 'bell' },
      { href: '/preferences', label: 'Preferences', icon: 'sliders' },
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
      ...(facts.seesBatchJobs
        ? [{ href: '/batch-jobs', label: 'Batch jobs', icon: 'layers' } as const]
        : []),
      // Mail review is deliberately unlinked: mail is no longer indexed, so
      // there is nothing to correct. The route still answers pending its
      // removal; nothing should lead a person there.
      { href: '/activity', label: 'Activity', icon: 'activity' },
    ],
  ];
  if (facts.isOperator) {
    groups.push([{ href: '/admin', label: 'Organization', icon: 'building' }]);
  }
  groups.push([{ href: '/about', label: 'About', icon: 'info' }]);
  return groups.map((group) => theirs(group, facts)).filter((group) => group.length > 0);
}

/**
 * Every place the top bar's search finds by name: the column,
 * the two pages the Library links to under the names people know them by, the
 * account menu, and the Preferences sections people ask for by name. Each
 * address once, the column's wording first.
 */
export function searchPlaces(facts: NavFacts): NavPlace[] {
  const all = [
    ...columnPlaces(facts),
    ...theirs([...LIBRARY_LINKS], facts),
    ...accountPlaces(facts).flat(),
    ...PREFERENCES_LINKS,
  ];
  const seen = new Set<string>();
  return all.filter((place) => {
    if (seen.has(place.href)) return false;
    seen.add(place.href);
    return true;
  });
}
