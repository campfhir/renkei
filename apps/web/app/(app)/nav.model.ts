/**
 * invariant: the column is the handful of places a person works, in one list
 * with no headings. What a person sets up or looks back on is behind the
 * avatar. Knowledge, Artifacts and Files are one place, the Library, and each
 * keeps its own address under it (components/library-tabs.tsx moves between
 * them).
 */

import type { CoachAnchor } from '@/lib/coach-marks/anchors';

/** invariant: a glyph's name in components/icons.tsx. */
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
  | 'info';

export interface NavPlace {
  href: string;
  label: string;
  icon: NavIcon;
  /** why: only the exact path counts for Home, whose prefix is every page. */
  exact?: boolean;
  /**
   * invariant: opening it makes something (a chat), so only a press may. Never
   * fetched ahead.
   */
  creates?: boolean;
  /** invariant: paths under `href` that belong to another place, not this one. */
  except?: readonly string[];
  /** invariant: paths elsewhere that are this place too: the Library's three pages. */
  also?: readonly string[];
  badge?: { count: number; label: string };
  coach?: CoachAnchor;
}

export interface NavFacts {
  isOperator: boolean;
  toursEnabled: boolean;
  /**
   * invariant: the person has Bitbucket or GitHub connected (lib/code/access.ts
   * `hasCodeHost`).
   */
  hasCodeHost: boolean;
}

/**
 * why: the column's one way into chat, in place of a row that opened the most
 * recent one. The person's chats are listed right under the rows, and a chat
 * they are in is lit there, so this row is never the page they are on.
 */
export const NEW_CHAT: NavPlace = {
  href: '/chat/new',
  label: 'New chat',
  icon: 'plus',
  exact: true,
  creates: true,
};

/** invariant: in the order the Library's tabs show them. */
export const LIBRARY_PAGES: readonly NavPlace[] = [
  { href: '/knowledge', label: 'Knowledge', icon: 'book' },
  { href: '/chat/artifacts', label: 'Artifacts', icon: 'layers' },
  { href: '/files', label: 'Files', icon: 'folder' },
];

function isAt(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

export function isHere(place: NavPlace, pathname: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (place.exact) return path === place.href;
  if ((place.except ?? []).some((root) => isAt(path, root))) return false;
  return [place.href, ...(place.also ?? [])].some((root) => isAt(path, root));
}

/** example: 7 gives "7"; past two digits, "99+". */
export function countText(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/**
 * why: Code is there only for someone with a code host connected. Without one
 * there is no repository to work in.
 */
export function columnPlaces(facts: Pick<NavFacts, 'hasCodeHost'>): NavPlace[] {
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
    // why: a row of its own because the people who use Code use it all day.
    ...(facts.hasCodeHost ? [{ href: '/code', label: 'Code', icon: 'code' } as const] : []),
  ];
  return places;
}

/**
 * invariant: groups a rule separates: what the person sets up, what the
 * assistant keeps for them, their own records, the organization's doors for an
 * operator, and About.
 */
export function accountPlaces(facts: NavFacts): NavPlace[][] {
  const groups: NavPlace[][] = [
    [
      { href: '/notifications', label: 'Notifications', icon: 'bell' },
      { href: '/preferences', label: 'Preferences', icon: 'sliders' },
      { href: '/connectors', label: 'Connectors', icon: 'plug' },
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
    ],
    [
      { href: '/batch-jobs', label: 'Batch jobs', icon: 'layers' },
      { href: '/utilization', label: 'My usage', icon: 'chart' },
      // why: Mail review is deliberately unlinked. Mail is no longer indexed,
      // so there is nothing to correct. The route still answers pending its
      // removal; nothing should lead a person there.
      { href: '/logs', label: 'Activity', icon: 'activity' },
    ],
  ];
  if (facts.isOperator) {
    groups.push([{ href: '/admin', label: 'Organization', icon: 'building' }]);
  }
  groups.push([{ href: '/about', label: 'About', icon: 'info' }]);
  return groups;
}

/** invariant: each address once, the column's wording first. */
export function searchPlaces(facts: NavFacts): NavPlace[] {
  const all = [...columnPlaces(facts), ...LIBRARY_PAGES, ...accountPlaces(facts).flat()];
  const seen = new Set<string>();
  return all.filter((place) => {
    if (seen.has(place.href)) return false;
    seen.add(place.href);
    return true;
  });
}
