import { canRemove, memberRequest, notAddable, type Member } from './role-members.model';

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

  it('sends the person and whether they hold it', () => {
    expect(memberRequest('r1', 'ada', true)).toEqual({
      url: '/api/admin/roles/r1/people',
      body: { subject: 'ada', held: true },
    });
    expect(memberRequest('r1', 'ada', false).body).toEqual({ subject: 'ada', held: false });
  });
});
