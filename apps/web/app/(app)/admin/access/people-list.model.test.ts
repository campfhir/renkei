import {
  peopleWith,
  personHref,
  roleOptions,
  rolesOf,
  searchText,
  type ListedPerson,
} from './people-list.model';

const roles = [
  { id: 'admin', name: 'Administrator' },
  { id: 'user', name: 'User' },
  { id: 'guest', name: 'Project guest' },
];

const person = (subject: string, roleIds: string[]): ListedPerson => ({
  subject,
  name: subject.toUpperCase(),
  email: `${subject}@example.com`,
  roleIds,
  external: false,
  unverified: false,
  connectors: 0,
  lastActive: null,
});

const ada = person('ada', ['user', 'admin']);
const bo = person('bo', ['guest']);
const cy = person('cy', []);
const dee = person('dee', ['gone']);
const everyone = [ada, bo, cy, dee];
const subjects = (people: ListedPerson[]) => people.map((one) => one.subject);

describe('the people on Access', () => {
  it('each show the roles they hold, in the roles’ own order, a gone role left out', () => {
    expect(rolesOf(ada, roles).map((role) => role.name)).toEqual(['Administrator', 'User']);
    expect(rolesOf(dee, roles)).toEqual([]);
  });

  it('are all listed while no role is chosen', () => {
    expect(subjects(peopleWith(everyone, roles, []))).toEqual(['ada', 'bo', 'cy', 'dee']);
  });

  it('are narrowed to whoever holds any of the roles chosen', () => {
    expect(subjects(peopleWith(everyone, roles, ['guest']))).toEqual(['bo']);
    expect(subjects(peopleWith(everyone, roles, ['guest', 'admin']))).toEqual(['ada', 'bo']);
  });

  it('“No role” is whoever holds none, a role that is gone counting as none', () => {
    expect(subjects(peopleWith(everyone, roles, ['none']))).toEqual(['cy', 'dee']);
    expect(subjects(peopleWith(everyone, roles, ['none', 'guest']))).toEqual(['bo', 'cy', 'dee']);
  });

  it('the filter offers every role, then “No role”', () => {
    expect(roleOptions(roles).map((option) => option.label)).toEqual([
      'Administrator',
      'User',
      'Project guest',
      'No role',
    ]);
  });

  it('are searched by name, email and role', () => {
    expect(searchText(bo, roles)).toBe('BO bo@example.com Project guest');
  });

  it('each have a page at their subject, whatever characters it holds', () => {
    expect(personHref('a b@x')).toBe('/admin/access/a%20b%40x');
  });
});
