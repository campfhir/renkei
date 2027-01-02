import { missingFor, permissionLabels, ROLE_NEEDS, rolesWithin, roleWithin } from './ceiling';
import { PERMISSIONS } from '@/lib/permissions';
import { PROJECT_ROLES } from './roles';

const GUEST = ['projects.use', 'project.read', 'project.ask', 'project.vote'];
const PARTNER = [...GUEST, 'project.deliverables', 'project.risks', 'project.files'];

describe('what a person’s permissions allow them to be on a project', () => {
  it('an administrator may be anything', () => {
    expect(rolesWithin(['*'])).toEqual([...PROJECT_ROLES]);
    expect(roleWithin('manager', ['*'])).toBe('manager');
  });

  it('each role needs everything the one below it needs, and only permissions there are', () => {
    const ladder = [...PROJECT_ROLES].reverse();
    ladder.slice(1).forEach((role, index) => {
      expect(ROLE_NEEDS[role]).toEqual(expect.arrayContaining([...ROLE_NEEDS[ladder[index]!]]));
    });
    const known = new Set<string>(PERMISSIONS.map(({ id }) => id));
    expect(
      Object.values(ROLE_NEEDS)
        .flat()
        .filter((one) => !known.has(one))
    ).toEqual([]);
  });

  it('every "In a project" permission is needed by some role', () => {
    const needed = new Set<string>(Object.values(ROLE_NEEDS).flat());
    expect(
      PERMISSIONS.filter(({ group }) => group === 'In a project')
        .map(({ id }) => id)
        .filter((id) => !needed.has(id))
    ).toEqual([]);
  });

  it('a partner who may do the work can contribute, and not run the plan or the people', () => {
    expect(rolesWithin(PARTNER)).toEqual(['contributor', 'stakeholder', 'follower']);
    expect(missingFor('product_owner', PARTNER)).toEqual([
      'project.plan',
      'project.updates',
      'project.decide',
      'project.sign_off',
    ]);
    expect(missingFor('contributor', PARTNER)).toEqual([]);
  });

  it('someone given more than they may now hold acts as the most they may', () => {
    expect(roleWithin('manager', PARTNER)).toBe('contributor');
    expect(roleWithin('contributor', GUEST)).toBe('stakeholder');
    expect(roleWithin('contributor', ['project.read', 'project.ask'])).toBe('follower');
  });

  it('never acts as more than they were given', () => {
    expect(roleWithin('follower', ['*'])).toBe('follower');
    expect(roleWithin('stakeholder', PARTNER)).toBe('stakeholder');
  });

  it('someone who may not read a project is not on it', () => {
    expect(roleWithin('contributor', ['projects.use'])).toBeNull();
    expect(roleWithin('follower', ['project.read'])).toBeNull();
    expect(rolesWithin([])).toEqual([]);
  });

  it('says what is missing in the words the role editor uses', () => {
    const labels = permissionLabels(['project.risks', 'project.deliverables']);
    expect(labels.split(', ')).toHaveLength(2);
    expect(permissionLabels([])).toBe('');
  });
});
