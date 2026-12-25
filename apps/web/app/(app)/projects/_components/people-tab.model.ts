/**
 * A project's People, as one table: every person on it with their role
 * and what they are there for. A press on a heading orders the table by
 * it, a second turns it round and a third puts it back; the roles box
 * narrows it to the roles chosen.
 */

import type { MemberView } from '@/lib/projects/plan';
import { PROJECT_ROLES, ROLE_LABEL, type ProjectRole } from '@/lib/projects/roles';

export type PeopleColumn = 'name' | 'role' | 'note';

export const PEOPLE_COLUMNS: { column: PeopleColumn; label: string }[] = [
  { column: 'name', label: 'Name' },
  { column: 'role', label: 'Role' },
  { column: 'note', label: 'Here for' },
];

export interface PeopleState {
  /** The column the table is ordered by; null for by role, each as they joined. */
  sortColumn: PeopleColumn | null;
  descending: boolean;
  /** The roles shown; none chosen is all of them. */
  roles: ProjectRole[];
}

export type PeopleAction =
  { type: 'headerPressed'; column: PeopleColumn } | { type: 'rolesChosen'; roles: string[] };

export const initPeople = (): PeopleState => ({ sortColumn: null, descending: false, roles: [] });

export function peopleReducer(state: PeopleState, action: PeopleAction): PeopleState {
  switch (action.type) {
    case 'headerPressed':
      if (state.sortColumn !== action.column) {
        return { ...state, sortColumn: action.column, descending: false };
      }
      if (!state.descending) return { ...state, descending: true };
      return { ...state, sortColumn: null, descending: false };
    case 'rolesChosen':
      return { ...state, roles: PROJECT_ROLES.filter((role) => action.roles.includes(role)) };
  }
}

/** The roles the box offers, with how many people hold each. */
export function roleFilterOptions(
  members: readonly MemberView[]
): { id: ProjectRole; label: string; note: string }[] {
  return PROJECT_ROLES.map((role) => ({
    id: role,
    label: ROLE_LABEL[role],
    note: String(members.filter((member) => member.role === role).length),
  }));
}

const byText = (a: string, b: string): number =>
  a.localeCompare(b, 'en-US', { numeric: true, sensitivity: 'base' });

const rank = (role: ProjectRole): number => PROJECT_ROLES.indexOf(role);

/** The people the roles box keeps, in the order the headings give. */
export function peopleRows(members: readonly MemberView[], state: PeopleState): MemberView[] {
  const kept = members
    .filter((member) => state.roles.length === 0 || state.roles.includes(member.role))
    .map((member, index) => ({ member, index }));
  const direction = state.descending ? -1 : 1;
  const compare = (a: MemberView, b: MemberView): number => {
    switch (state.sortColumn) {
      case null:
      case 'role':
        return direction * (rank(a.role) - rank(b.role));
      case 'name':
        return direction * byText(a.name, b.name);
      case 'note':
        // Someone with nothing said comes last whichever way the order runs.
        if (!a.note || !b.note) return a.note ? -1 : b.note ? 1 : 0;
        return direction * byText(a.note, b.note);
    }
  };
  // People who tie keep the order they joined in.
  return kept.sort((a, b) => compare(a.member, b.member) || a.index - b.index).map((e) => e.member);
}

/** How a heading says it is ordered, for a screen reader. */
export const sortOf = (state: PeopleState, column: PeopleColumn) =>
  state.sortColumn !== column ? 'none' : state.descending ? 'descending' : 'ascending';
