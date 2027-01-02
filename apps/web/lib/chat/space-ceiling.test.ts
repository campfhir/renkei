import { PERMISSIONS } from '@/lib/permissions';
import {
  mayShareSpace,
  missingForSpace,
  SPACE_ROLE_NEEDS,
  SPACE_SHARING,
  spaceRoleWithin,
} from './space-ceiling';

describe('what a person’s permissions allow them to be in a shared space', () => {
  it('an administrator may be anything', () => {
    expect(spaceRoleWithin('editor', ['*'])).toBe('editor');
    expect(mayShareSpace(['*'])).toBe(true);
  });

  it('someone shared a space to edit who may only read one reads it', () => {
    expect(spaceRoleWithin('editor', ['space.read', 'space.chat'])).toBe('viewer');
    expect(missingForSpace('editor', ['space.read', 'space.chat'])).toEqual([
      'space.files',
      'space.instructions',
      'space.bots',
    ]);
  });

  it('never acts as more than they were given', () => {
    expect(spaceRoleWithin('viewer', [...SPACE_ROLE_NEEDS.editor])).toBe('viewer');
  });

  it('someone who may not read a space does not have it', () => {
    expect(spaceRoleWithin('viewer', ['spaces.use'])).toBeNull();
    expect(spaceRoleWithin('editor', [])).toBeNull();
  });

  it('sharing is for whoever may manage a space’s people', () => {
    expect(mayShareSpace(['spaces.use', 'spaces.start'])).toBe(false);
    expect(mayShareSpace(['space.people'])).toBe(true);
  });

  it('every "In a space" permission is asked for somewhere', () => {
    const asked = new Set<string>([...Object.values(SPACE_ROLE_NEEDS).flat(), SPACE_SHARING]);
    expect(
      PERMISSIONS.filter(({ group }) => group === 'In a space')
        .map(({ id }) => id)
        .filter((id) => !asked.has(id))
    ).toEqual([]);
  });
});
