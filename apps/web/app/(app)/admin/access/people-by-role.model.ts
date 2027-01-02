/**
 * Access, as a list (people-by-role.tsx): everyone under each role they
 * hold, and under "No role" when they hold none. One search narrows
 * every group at once, and a group it leaves empty is not shown. Tested
 * in people-by-role.model.test.ts.
 */

import { matchesSearch } from '@/lib/record-list.model';

export interface ListedPerson {
  subject: string;
  name: string;
  email: string | null;
  /** The ids of the roles they hold, from either source. */
  roleIds: string[];
  external: boolean;
  unverified: boolean;
  connectors: number;
  /** When they last used Renkei, as an ISO time; null for never. */
  lastActive: string | null;
}

export interface RoleGroup {
  /** The role's id; null for the people who hold none. */
  roleId: string | null;
  name: string;
  people: ListedPerson[];
}

export const NO_ROLE = 'No role';

/** The text a person is searched by. */
export const searchText = (person: ListedPerson): string => `${person.name} ${person.email ?? ''}`;

/**
 * The groups to show: each role that somebody the search keeps holds, in
 * the roles' own order, then the people with no role. A person with two
 * roles is in both.
 */
export function groupsOf(
  people: readonly ListedPerson[],
  roles: readonly { id: string; name: string }[],
  query: string
): RoleGroup[] {
  const kept = people.filter((person) => matchesSearch(searchText(person), query));
  const known = new Set(roles.map((role) => role.id));
  const groups: RoleGroup[] = roles.map((role) => ({
    roleId: role.id,
    name: role.name,
    people: kept.filter((person) => person.roleIds.includes(role.id)),
  }));
  groups.push({
    roleId: null,
    name: NO_ROLE,
    people: kept.filter((person) => !person.roleIds.some((id) => known.has(id))),
  });
  return groups.filter((group) => group.people.length > 0);
}

/** Where a person's own page is. */
export const personHref = (subject: string): string =>
  `/admin/access/${encodeURIComponent(subject)}`;
