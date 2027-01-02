/**
 * Access, as a list (people-list.tsx): everyone, each with the roles
 * they hold, narrowed by a search and by role. Tested in
 * people-list.model.test.ts.
 */

export interface ListedPerson {
  subject: string;
  name: string;
  email: string | null;
  /** The ids of the roles they hold, from either source. */
  roleIds: string[];
  external: boolean;
  unverified: boolean;
  deactivated: boolean;
  connectors: number;
  /** When they last used Renkei, as an ISO time; null for never. */
  lastActive: string | null;
}

export interface Role {
  id: string;
  name: string;
}

/** The filter's choice for the people who hold no role. */
export const NO_ROLE = { id: 'none', label: 'No role' } as const;

/** What the role filter offers: every role in the roles' own order, then "No role". */
export const roleOptions = (roles: readonly Role[]): { id: string; label: string }[] => [
  ...roles.map((role) => ({ id: role.id, label: role.name })),
  NO_ROLE,
];

/** The roles a person holds, in the roles' own order; a role that is gone is left out. */
export const rolesOf = (person: ListedPerson, roles: readonly Role[]): Role[] =>
  roles.filter((role) => person.roleIds.includes(role.id));

/**
 * The people the role filter keeps: whoever holds any of the roles
 * chosen ("No role" being whoever holds none), and everyone when
 * nothing is chosen.
 */
export function peopleWith(
  people: readonly ListedPerson[],
  roles: readonly Role[],
  chosen: readonly string[]
): ListedPerson[] {
  if (chosen.length === 0) return [...people];
  return people.filter((person) => {
    const held = rolesOf(person, roles);
    if (held.length === 0) return chosen.includes(NO_ROLE.id);
    return held.some((role) => chosen.includes(role.id));
  });
}

/** Whom the list shows by how they stand: everyone who can sign in, by default. */
export type Standing = 'active' | 'away' | 'deactivated' | 'everyone';

export const STANDING_OPTIONS: { id: Standing; label: string }[] = [
  { id: 'active', label: 'Active' },
  { id: 'away', label: 'Not seen for 30 days' },
  { id: 'deactivated', label: 'Deactivated' },
  { id: 'everyone', label: 'Everyone' },
];

export const isStanding = (value: string): value is Standing =>
  STANDING_OPTIONS.some((option) => option.id === value);

const AWAY_MS = 30 * 24 * 60 * 60_000;

/** Someone who may sign in and has not for thirty days, or ever. `now` is an ISO time. */
export const isAway = (person: ListedPerson, now: string): boolean =>
  !person.deactivated &&
  (person.lastActive === null || Date.parse(now) - Date.parse(person.lastActive) > AWAY_MS);

/**
 * The people a standing keeps. "Active" is whoever is not deactivated,
 * the away among them; "Not seen for 30 days" is the ones to look at
 * when clearing out who has left.
 */
export function peopleStanding(
  people: readonly ListedPerson[],
  standing: Standing,
  now: string
): ListedPerson[] {
  switch (standing) {
    case 'everyone':
      return [...people];
    case 'deactivated':
      return people.filter((person) => person.deactivated);
    case 'away':
      return people.filter((person) => isAway(person, now));
    case 'active':
      return people.filter((person) => !person.deactivated);
  }
}

/** The text a person is searched by: their name, their email and their roles. */
export const searchText = (person: ListedPerson, roles: readonly Role[]): string =>
  [person.name, person.email ?? '', ...rolesOf(person, roles).map((role) => role.name)].join(' ');

/** Where a person's own page is. */
export const personHref = (subject: string): string =>
  `/admin/access/${encodeURIComponent(subject)}`;
