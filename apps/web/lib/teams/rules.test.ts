import { canAnswer, canLeave, canManage, canRead, cleanTeamName, isTeamId } from './rules';

const leader = { status: 'active', role: 'leader', admin: false } as const;
const member = { status: 'active', role: 'member', admin: false } as const;
const asked = { status: 'invited', role: 'member', admin: false } as const;
const stranger = { status: null, role: null, admin: false } as const;
const admin = { status: null, role: null, admin: true } as const;

describe('teams: who may do what', () => {
  it('leaders manage, and an administrator does without being on the team', () => {
    expect([leader, member, asked, stranger, admin].map(canManage)).toEqual([
      true,
      false,
      false,
      false,
      true,
    ]);
  });

  it('members read the team; someone only asked, or outside it, does not', () => {
    expect([leader, member, asked, stranger, admin].map(canRead)).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
  });

  it('only someone asked answers, and only a member leaves', () => {
    expect([member, asked, stranger].map(canAnswer)).toEqual([false, true, false]);
    expect([member, asked, admin].map(canLeave)).toEqual([true, false, false]);
  });

  it('a name is kept trimmed with single spaces; empty or too long is refused', () => {
    expect(cleanTeamName('  Finance   ops ')).toBe('Finance ops');
    expect(cleanTeamName('   ')).toBeNull();
    expect(cleanTeamName('x'.repeat(61))).toBeNull();
    expect(cleanTeamName(7)).toBeNull();
  });

  it('only a well-formed id is asked of the database', () => {
    expect(isTeamId('00000000-0000-4000-8000-00000000f1a0')).toBe(true);
    expect(isTeamId('finance')).toBe(false);
  });
});
