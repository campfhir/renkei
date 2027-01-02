import { roleLimitsBySubject } from './admin';

const role = (id: string, weekly: number | null, monthly: number | null) => ({
  id,
  tokenLimitWeekly: weekly,
  tokenLimitMonthly: monthly,
});

describe('the limits everyone’s roles give them', () => {
  const limitsOf = roleLimitsBySubject(
    [role('guest', 100, null), role('staff', 1000, 5000), role('plain', null, null)],
    [
      { subject: 'ada', roleId: 'guest' },
      { subject: 'ada', roleId: 'staff' },
      { subject: 'bo', roleId: 'guest' },
      { subject: 'cy', roleId: 'plain' },
      { subject: 'dee', roleId: 'gone' },
    ]
  );

  it('is the highest any of a person’s roles sets, period by period', () => {
    expect(limitsOf('ada')).toEqual({ weekly: 1000, monthly: 5000 });
    expect(limitsOf('bo')).toEqual({ weekly: 100, monthly: null });
  });

  it('is none for roles that set none, a role that is gone, and a person with no role', () => {
    expect(limitsOf('cy')).toEqual({ weekly: null, monthly: null });
    expect(limitsOf('dee')).toEqual({ weekly: null, monthly: null });
    expect(limitsOf('eve')).toEqual({ weekly: null, monthly: null });
  });
});
