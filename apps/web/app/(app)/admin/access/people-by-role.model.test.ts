import { groupsOf, personHref, type ListedPerson } from './people-by-role.model';

const person = (name: string, roleIds: string[], email: string | null = null): ListedPerson => ({
  subject: name.toLowerCase(),
  name,
  email,
  roleIds,
  external: false,
  unverified: false,
  connectors: 0,
  lastActive: null,
});
const ROLES = [
  { id: 'admin', name: 'Administrator' },
  { id: 'user', name: 'User' },
  { id: 'guest', name: 'Guest' },
];
const people = [
  person('Ada', ['admin', 'user'], 'ada@example.com'),
  person('Grace', ['user']),
  person('Noor', []),
  person('Old', ['a-role-since-removed']),
];
const shape = (query = '') =>
  groupsOf(people, ROLES, query).map((group) => [group.name, group.people.map((p) => p.name)]);

describe('Access, grouped by role', () => {
  it('lists everyone under each role they hold, in the roles’ order, then those with none', () => {
    expect(shape()).toEqual([
      ['Administrator', ['Ada']],
      ['User', ['Ada', 'Grace']],
      ['No role', ['Noor', 'Old']],
    ]);
  });

  it('a role nobody holds has no group', () => {
    expect(shape().map(([name]) => name)).not.toContain('Guest');
  });

  it('one search narrows every group, by name or email, and drops the groups it empties', () => {
    expect(shape('example')).toEqual([
      ['Administrator', ['Ada']],
      ['User', ['Ada']],
    ]);
    expect(shape('noor')).toEqual([['No role', ['Noor']]]);
    expect(shape('nobody')).toEqual([]);
  });

  it('a person’s page is at their subject, escaped', () => {
    expect(personHref('auth0|ada lovelace')).toBe('/admin/access/auth0%7Cada%20lovelace');
  });
});
