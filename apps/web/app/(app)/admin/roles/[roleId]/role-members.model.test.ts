import {
  addLabel,
  canAdd,
  canRemove,
  membersRequest,
  notAddable,
  skippedNotice,
  type Member,
} from './role-members.model';

const member = (subject: string, given: boolean, fromProvider: boolean): Member => ({
  subject,
  name: subject,
  email: null,
  given,
  fromProvider,
});
const ada = member('ada', true, false);
const grace = member('grace', false, true);
const both = member('both', true, true);

describe('who holds a role', () => {
  it('offers everyone but those already given it and the administrator looking', () => {
    expect(notAddable([ada, grace, both], 'root')).toEqual(['ada', 'both', 'root']);
  });

  it('a role an administrator gave can be taken back; the provider’s and one’s own cannot', () => {
    expect(canRemove(ada, 'root')).toBe(true);
    expect(canRemove(both, 'root')).toBe(true);
    expect(canRemove(grace, 'root')).toBe(false);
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

  it('says who was skipped for being gone, by name for one and by count for more', () => {
    const name = (subject: string) => subject.toUpperCase();
    expect(skippedNotice([], name)).toBeNull();
    expect(skippedNotice(['ada'], name)).toBe('ADA is no longer here and was skipped.');
    expect(skippedNotice(['ada', 'bo'], name)).toBe(
      '2 people are no longer here and were skipped.'
    );
  });

  it('sends everyone chosen at once, and whether they hold it', () => {
    expect(membersRequest('r1', ['ada', 'bo'], true)).toEqual({
      url: '/api/admin/roles/r1/people',
      body: { subjects: ['ada', 'bo'], held: true },
    });
    expect(membersRequest('r1', ['ada'], false).body).toEqual({ subjects: ['ada'], held: false });
  });
});
