import type { MemberView } from '@/lib/projects/plan';
import type { ProjectRole } from '@/lib/projects/roles';
import {
  initPeople,
  peopleReducer,
  peopleRows,
  roleFilterOptions,
  sortOf,
  type PeopleAction,
} from './people-tab.model';

const member = (name: string, role: ProjectRole, note: string | null = null): MemberView => ({
  subject: name.toLowerCase(),
  name,
  role,
  note,
  sponsor: false,
  botsLead: false,
});

const MEMBERS = [
  member('Hedy', 'stakeholder', 'Sponsor'),
  member('Ada', 'manager'),
  member('Grace', 'contributor', 'Design'),
  member('alan', 'stakeholder'),
  member('Fay', 'follower'),
];

const fold = (...actions: PeopleAction[]) => actions.reduce(peopleReducer, initPeople());
const names = (...actions: PeopleAction[]) =>
  peopleRows(MEMBERS, fold(...actions)).map((row) => row.name);
const press = (column: 'name' | 'role' | 'note'): PeopleAction => ({
  type: 'headerPressed',
  column,
});

describe("a project's people, as a table", () => {
  it('lists everyone by role, each role as its people joined', () => {
    expect(names()).toEqual(['Ada', 'Grace', 'Hedy', 'alan', 'Fay']);
  });

  it('a press on Name orders by name, a second turns it round, a third puts it back', () => {
    expect(names(press('name'))).toEqual(['Ada', 'alan', 'Fay', 'Grace', 'Hedy']);
    expect(names(press('name'), press('name'))).toEqual(['Hedy', 'Grace', 'Fay', 'alan', 'Ada']);
    expect(names(press('name'), press('name'), press('name'))).toEqual(names());
  });

  it('Role orders by the roles’ own order, not by their spelling', () => {
    expect(names(press('role'), press('role'))).toEqual(['Fay', 'Hedy', 'alan', 'Grace', 'Ada']);
  });

  it('ordered by what people are there for, those with nothing said come last either way', () => {
    expect(names(press('note')).slice(0, 2)).toEqual(['Grace', 'Hedy']);
    expect(names(press('note'), press('note')).slice(0, 2)).toEqual(['Hedy', 'Grace']);
  });

  it('a press on another heading starts that one going up', () => {
    const state = fold(press('name'), press('name'), press('role'));
    expect(sortOf(state, 'role')).toBe('ascending');
    expect(sortOf(state, 'name')).toBe('none');
  });

  it('the roles box narrows to the roles chosen, and nothing chosen is everyone', () => {
    const chosen: PeopleAction = { type: 'rolesChosen', roles: ['stakeholder', 'follower'] };
    expect(names(chosen)).toEqual(['Hedy', 'alan', 'Fay']);
    expect(names(chosen, { type: 'rolesChosen', roles: [] })).toHaveLength(5);
    // Something that is not a role is not kept.
    expect(fold({ type: 'rolesChosen', roles: ['owner'] }).roles).toEqual([]);
  });

  it('the roles box says how many people hold each role', () => {
    expect(roleFilterOptions(MEMBERS).map((option) => [option.label, option.note])).toEqual([
      ['Project manager', '1'],
      ['Product owner', '0'],
      ['Contributor', '1'],
      ['Stakeholder', '2'],
      ['Follower', '1'],
    ]);
  });
});
