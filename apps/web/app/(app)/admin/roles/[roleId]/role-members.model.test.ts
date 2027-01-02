import {
  addLabel,
  canAdd,
  canRemove,
  membersRequest,
  notAddable,
  type Member,
} from './role-members.model';

const member = (subject: string): Member => ({ subject, name: subject, email: null });
const ada = member('ada');
const grace = member('grace');

describe('who holds a role', () => {
  it('offers everyone but those who hold it and the administrator looking', () => {
    expect(notAddable([ada, grace], 'root')).toEqual(['ada', 'grace', 'root']);
  });

  it('can be taken back from anyone but oneself', () => {
    expect(canRemove(ada, 'root')).toBe(true);
    expect(canRemove(ada, 'ada')).toBe(false);
  });

  it('Add is off until somebody is chosen, and says how many it adds', () => {
    expect(canAdd([], false)).toBe(false);
    expect(canAdd(['ada'], false)).toBe(true);
    expect(canAdd(['ada'], true)).toBe(false);
    expect(addLabel([])).toBe('Add');
    expect(addLabel(['ada'])).toBe('Add 1 person');
    expect(addLabel(['ada', 'bo'])).toBe('Add 2 people');
  });

  it('sends everyone chosen at once, and whether they hold it', () => {
    expect(membersRequest('r1', ['ada', 'bo'], true)).toEqual({
      url: '/api/admin/roles/r1/people',
      body: { subjects: ['ada', 'bo'], held: true },
    });
    expect(membersRequest('r1', ['ada'], false).body).toEqual({ subjects: ['ada'], held: false });
  });
});
