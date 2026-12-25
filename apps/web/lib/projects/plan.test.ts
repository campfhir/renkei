import {
  attention,
  isMilestoneColour,
  milestoneColour,
  MILESTONE_COLOURS,
  dayDistance,
  dayLabel,
  health,
  milestoneProgress,
  nextMilestone,
  outOfOrder,
  parseDay,
  progress,
  standing,
  NOT_HANDED_IN,
  type DeliverableView,
  type MilestoneView,
} from './plan';

const TODAY = '2026-12-12';

let next = 0;
function work(over: Partial<DeliverableView> = {}): DeliverableView {
  next += 1;
  return {
    id: `d${next}`,
    name: `Deliverable ${next}`,
    ownerSubject: 'kat',
    status: 'not_started',
    dueDate: null,
    ...NOT_HANDED_IN,
    ...over,
  };
}
function step(name: string, over: Partial<MilestoneView> = {}): MilestoneView {
  return { id: name, name, dueDate: null, doneOn: null, color: null, deliverables: [], ...over };
}

const portal = () => ({
  targetDate: '2027-03-12',
  milestones: [
    step('Charter approved', {
      dueDate: '2026-11-20',
      doneOn: '2026-11-20',
      color: null,
      deliverables: [work({ status: 'done' })],
    }),
    step('Design signed off', {
      dueDate: '2026-12-18',
      deliverables: [
        work({ status: 'done' }),
        work({ status: 'in_review' }),
        work({ name: 'Security checklist', ownerSubject: null }),
      ],
    }),
    step('Launch', { dueDate: '2027-03-12' }),
  ],
});

describe('days', () => {
  it('a day is a real calendar day, written YYYY-MM-DD', () => {
    expect(parseDay('2027-03-12')).toBe('2027-03-12');
    expect(parseDay('2027-02-30')).toBeNull();
    expect(parseDay('12/03/2027')).toBeNull();
    expect(parseDay(20270312)).toBeNull();
  });

  it('reads with its weekday, and its year only when that is not this one', () => {
    expect(dayLabel('2026-12-18', TODAY)).toBe('Fri, Dec 18');
    expect(dayLabel('2027-03-12', TODAY)).toBe('Fri, Mar 12, 2027');
  });

  it('says how far off it is', () => {
    expect(dayDistance('2026-12-12', TODAY)).toBe('today');
    expect(dayDistance('2026-12-13', TODAY)).toBe('tomorrow');
    expect(dayDistance('2026-12-18', TODAY)).toBe('in 6 days');
    expect(dayDistance('2026-12-11', TODAY)).toBe('1 day late');
    expect(dayDistance('2026-12-09', TODAY)).toBe('3 days late');
  });
});

describe('a milestone', () => {
  it('has not started until some of its work has', () => {
    expect(milestoneProgress(step('m', { deliverables: [work()] }))).toBe('not_started');
    expect(milestoneProgress(step('m', { deliverables: [work({ status: 'in_progress' })] }))).toBe(
      'in_progress'
    );
  });

  it('is done when it is marked done, not when its work happens to be', () => {
    expect(milestoneProgress(step('m', { deliverables: [work({ status: 'done' })] }))).toBe(
      'in_progress'
    );
    expect(
      milestoneProgress(step('m', { doneOn: TODAY, color: null, deliverables: [work()] }))
    ).toBe('done');
  });

  it('the next one is the first in plan order that is not done', () => {
    expect(nextMilestone(portal())?.name).toBe('Design signed off');
    expect(nextMilestone({ milestones: [step('a', { doneOn: TODAY })] })).toBeNull();
  });
});

describe('how far along a plan is', () => {
  it('is its deliverables done', () => {
    expect(progress(portal())).toBe(0.5);
  });

  it('is its milestones done while it has no deliverables', () => {
    expect(progress({ milestones: [step('a', { doneOn: TODAY }), step('b')] })).toBe(0.5);
    expect(progress({ milestones: [] })).toBe(0);
  });
});

describe('what wants attention', () => {
  it('nothing, in a plan with its dates ahead and its work owned', () => {
    const plan = portal();
    plan.milestones[1].deliverables[2].ownerSubject = 'ada';
    expect(attention(plan, TODAY)).toEqual([]);
  });

  it('work due soon that nobody has', () => {
    expect(attention(portal(), TODAY)).toEqual([
      expect.objectContaining({
        kind: 'no_owner',
        name: 'Security checklist',
        dueDate: '2026-12-18',
      }),
    ]);
  });

  it('not work nobody has that is still far off', () => {
    const plan = {
      milestones: [
        step('Launch', { dueDate: '2027-03-12', deliverables: [work({ ownerSubject: null })] }),
      ],
    };
    expect(attention(plan, TODAY)).toEqual([]);
  });

  it('an open milestone past its day, and its unfinished work with it', () => {
    const plan = {
      milestones: [
        step('Design', {
          dueDate: '2026-12-10',
          deliverables: [work({ status: 'done' }), work({ name: 'Flow', ownerSubject: null })],
        }),
      ],
    };
    expect(attention(plan, TODAY).map((item) => `${item.kind} ${item.name}`)).toEqual([
      'late_milestone Design',
      'late_deliverable Flow',
    ]);
  });

  it("a deliverable past its own day, whatever its milestone's", () => {
    const plan = {
      milestones: [
        step('Design', { dueDate: '2026-12-18', deliverables: [work({ dueDate: '2026-12-11' })] }),
      ],
    };
    expect(attention(plan, TODAY).map((item) => item.kind)).toEqual(['late_deliverable']);
  });

  it('nothing in a milestone that is done', () => {
    const plan = {
      milestones: [
        step('Charter', {
          dueDate: '2026-11-20',
          doneOn: '2026-11-25',
          color: null,
          deliverables: [work()],
        }),
      ],
    };
    expect(attention(plan, TODAY)).toEqual([]);
  });
});

describe('how a project is going', () => {
  it('planning, until anything has started', () => {
    expect(health({ milestones: [] }, TODAY)).toBe('planning');
    expect(
      health({ milestones: [step('a', { dueDate: '2027-01-01', deliverables: [work()] })] }, TODAY)
    ).toBe('planning');
  });

  it('on track, once it has and nothing is late', () => {
    expect(health(portal(), TODAY)).toBe('on_track');
  });

  it('work nobody has does not make it late', () => {
    expect(attention(portal(), TODAY)).toHaveLength(1);
    expect(health(portal(), TODAY)).toBe('on_track');
  });

  it('needs attention when something is past its day, started or not', () => {
    expect(health(portal(), '2026-12-19')).toBe('needs_attention');
    expect(health({ milestones: [step('a', { dueDate: '2026-12-01' })] }, TODAY)).toBe(
      'needs_attention'
    );
  });

  it('done when every milestone is', () => {
    expect(
      health(
        { milestones: [step('a', { doneOn: TODAY, color: null, dueDate: '2026-12-01' })] },
        TODAY
      )
    ).toBe('done');
  });
});

describe('where things stand', () => {
  it("says how it is going, what is next and what is nobody's", () => {
    expect(standing(portal(), TODAY)).toBe(
      'On track for Fri, Mar 12, 2027. Design signed off is next, due Fri, Dec 18 (in 6 days). 1 of its 3 deliverables is done. Security checklist still needs an owner.'
    );
  });

  it('says what is late', () => {
    expect(standing(portal(), '2026-12-20')).toBe(
      'Needs attention to stay on course for Fri, Mar 12, 2027. Design signed off is next, due Fri, Dec 18 (2 days late). 1 of its 3 deliverables is done. 2 deliverables are late.'
    );
  });

  it('asks for a first milestone when there is no plan', () => {
    expect(standing({ targetDate: null, milestones: [] }, TODAY)).toMatch(/no plan yet/);
  });

  it('is brief about a plan that is planned or finished', () => {
    expect(standing({ targetDate: null, milestones: [step('Kickoff')] }, TODAY)).toBe(
      'Still planning. Kickoff is next.'
    );
    expect(standing({ targetDate: null, milestones: [step('a', { doneOn: TODAY })] }, TODAY)).toBe(
      'Every milestone is done.'
    );
  });
});

describe('blocked work', () => {
  const stuck = () => ({
    targetDate: null,
    milestones: [
      step('UAT', {
        dueDate: '2026-12-31',
        deliverables: [work({ name: 'Test scripts', status: 'blocked' }), work()],
      }),
    ],
  });

  it('makes its milestone read blocked, and the project need attention', () => {
    expect(milestoneProgress(stuck().milestones[0])).toBe('blocked');
    expect(health(stuck(), TODAY)).toBe('needs_attention');
  });

  it('wants attention whatever its day, and is said once, as blocked', () => {
    const late = stuck();
    late.milestones[0].deliverables[0].dueDate = '2026-12-01';
    expect(attention(late, TODAY)).toEqual([
      expect.objectContaining({ kind: 'blocked', name: 'Test scripts', dueDate: '2026-12-01' }),
    ]);
    expect(standing(stuck(), TODAY)).toMatch(/Test scripts is blocked\./);
  });

  it('a milestone marked done is done, whatever is still blocked under it', () => {
    const done = stuck().milestones[0];
    expect(milestoneProgress({ ...done, doneOn: TODAY })).toBe('done');
  });
});

describe('milestones whose days are out of order', () => {
  it('a milestone due before one placed earlier says which', () => {
    const plan = [
      step('Charter', { dueDate: '2026-12-24', doneOn: '2026-12-24' }),
      step('Launch', { dueDate: '2027-01-07' }),
      step('UAT', { dueDate: '2026-12-31' }),
    ];
    expect([...outOfOrder(plan)]).toEqual([['UAT', 'Launch']]);
  });

  it('a plan in order, or the same day twice, says nothing', () => {
    expect(
      outOfOrder([
        step('a', { dueDate: '2026-12-01' }),
        step('b', { dueDate: '2026-12-01' }),
        step('c', { dueDate: '2026-12-02' }),
      ]).size
    ).toBe(0);
  });

  it('milestones with no day, and done ones, are neither flagged nor measured against', () => {
    const plan = [
      step('Done late', { dueDate: '2027-02-01', doneOn: '2027-02-01' }),
      step('No day'),
      step('Next', { dueDate: '2027-01-07' }),
    ];
    expect(outOfOrder(plan).size).toBe(0);
  });

  it('each one out of order is measured against the latest day before it', () => {
    const plan = [
      step('Launch', { dueDate: '2027-01-07' }),
      step('UAT', { dueDate: '2026-12-31' }),
      step('Training', { dueDate: '2027-01-04' }),
    ];
    expect([...outOfOrder(plan)]).toEqual([
      ['UAT', 'Launch'],
      ['Training', 'Launch'],
    ]);
  });
});

describe('a milestone’s colour', () => {
  it('is the one picked for it, else its turn by where it comes in the plan', () => {
    expect(milestoneColour({ color: 5 }, 0)).toBe(5);
    expect(milestoneColour({ color: null }, 2)).toBe(2);
    // A ninth milestone starts round again.
    expect(milestoneColour({ color: null }, MILESTONE_COLOURS.length)).toBe(0);
  });

  it('is one of the twenty, by its place among them', () => {
    expect(MILESTONE_COLOURS).toHaveLength(20);
    expect([0, 19].every(isMilestoneColour)).toBe(true);
    expect([-1, 20, 1.5, '2', null].every((value) => !isMilestoneColour(value))).toBe(true);
  });
});
