import { NOT_HANDED_IN, type DeliverableView, type MilestoneView } from './plan';
import type { RiskView } from './risks';
import { riskLine, tickLabel, timeline } from './timeline';

const deliverable = (extra: Partial<DeliverableView>): DeliverableView => ({
  id: 'd1',
  name: 'Flow',
  ownerSubject: null,
  status: 'not_started',
  dueDate: null,
  ...NOT_HANDED_IN,
  ...extra,
});

const milestone = (extra: Partial<MilestoneView>): MilestoneView => ({
  id: 'm1',
  name: 'Design',
  dueDate: '2026-12-18',
  doneOn: null,
  color: null,
  deliverables: [],
  ...extra,
});

const TODAY = '2026-12-10';
const plan = (milestones: MilestoneView[]) => ({ startedOn: '2026-12-01', milestones });

describe('the plan as a timeline', () => {
  it('is nothing when no milestone has a day', () => {
    expect(
      timeline(plan([milestone({ dueDate: null })]), TODAY, { deliverables: false, all: true })
    ).toBeNull();
  });

  it('runs each milestone from where the one before it ends to its own day', () => {
    const chart = timeline(
      plan([milestone({}), milestone({ id: 'm2', name: 'Build', dueDate: '2027-01-15' })]),
      TODAY,
      { deliverables: false, all: true }
    );
    expect(chart?.rows.map((row) => [row.name, row.start, row.end])).toEqual([
      ['Design', '2026-12-01', '2026-12-18'],
      ['Build', '2026-12-18', '2027-01-15'],
    ]);
  });

  it('shows only what is under way today until all of it is asked for, and says how many it left out', () => {
    const milestones = [
      milestone({ id: 'm0', name: 'Discovery', dueDate: '2026-12-04', doneOn: '2026-12-04' }),
      milestone({
        id: 'm1',
        name: 'Research',
        dueDate: '2026-12-08',
        deliverables: [deliverable({})],
      }),
      milestone({ id: 'm2', name: 'Design', dueDate: '2026-12-18' }),
      milestone({ id: 'm3', name: 'Build', dueDate: '2027-01-15' }),
    ];
    // Discovery is done and Build has not begun; Research is past its day with work left.
    const chart = timeline(plan(milestones), TODAY, { deliverables: true });
    expect(chart?.rows.map((row) => row.name)).toEqual(['Research', 'Flow', 'Design']);
    expect(chart?.hidden).toBe(2);
    // The days drawn close in on what is shown; the whole plan's come back with it.
    expect([chart?.from, chart?.to]).toEqual(['2026-11-30', '2026-12-21']);

    const whole = timeline(plan(milestones), TODAY, { deliverables: false, all: true });
    expect(whole?.rows).toHaveLength(4);
    expect([whole?.from, whole?.to]).toEqual(['2026-11-30', '2027-01-18']);
    expect(whole?.hidden).toBe(0);
  });

  it('keeps a milestone that is marked in view though it has not begun', () => {
    const chart = timeline(
      plan([
        milestone({}),
        milestone({ id: 'm2', name: 'Build', dueDate: '2027-01-15' }),
        milestone({
          id: 'm3',
          name: 'Launch',
          dueDate: '2027-02-15',
          deliverables: [deliverable({ status: 'blocked', blockedReason: 'No venue.' })],
        }),
      ]),
      TODAY,
      { deliverables: false }
    );
    expect(chart?.rows.map((row) => row.name)).toEqual(['Design', 'Launch']);
    expect(chart?.to).toBe('2027-02-18');
    expect(chart?.hidden).toBe(1);
  });

  it('keeps today on the chart when all that is shown is late', () => {
    const chart = timeline(
      plan([
        milestone({ id: 'm0', name: 'Discovery', dueDate: '2026-12-02', doneOn: '2026-12-02' }),
        milestone({ dueDate: '2026-12-04', deliverables: [deliverable({})] }),
      ]),
      '2026-12-20',
      { deliverables: false }
    );
    expect(chart?.rows.map((row) => row.name)).toEqual(['Design']);
    expect(chart?.to).toBe('2026-12-23');
    expect(chart?.today).not.toBeNull();
  });

  it('shows the whole plan when nothing is under way today', () => {
    const chart = timeline(
      plan([milestone({}), milestone({ id: 'm2', dueDate: '2027-01-15' })]),
      '2026-11-01',
      {
        deliverables: false,
      }
    );
    expect(chart?.rows).toHaveLength(2);
    expect(chart?.hidden).toBe(0);
  });

  it('draws deliverables only when asked, each from its start, or its milestone’s, to its day', () => {
    const milestones = [
      milestone({
        deliverables: [
          deliverable({ startDate: '2026-12-07', dueDate: '2026-12-11' }),
          deliverable({ id: 'd2', name: 'Emails' }),
        ],
      }),
    ];
    expect(
      timeline(plan(milestones), TODAY, { deliverables: false, all: true })?.rows
    ).toHaveLength(1);
    const chart = timeline(plan(milestones), TODAY, { deliverables: true, all: true });
    expect(chart?.rows.map((row) => [row.kind, row.name, row.start, row.end])).toEqual([
      ['milestone', 'Design', '2026-12-01', '2026-12-18'],
      ['deliverable', 'Flow', '2026-12-07', '2026-12-11'],
      ['deliverable', 'Emails', '2026-12-01', '2026-12-18'],
    ]);
  });

  it('says how far along each bar is, and marks what is blocked or past its day', () => {
    const chart = timeline(
      plan([
        milestone({
          dueDate: '2026-12-08',
          deliverables: [
            deliverable({ status: 'done' }),
            deliverable({ id: 'd2', status: 'in_progress', dueDate: '2026-12-20' }),
            deliverable({ id: 'd3', status: 'in_progress' }),
            deliverable({
              id: 'd4',
              name: 'Emails',
              status: 'blocked',
              dueDate: '2026-12-20',
              blockedReason: 'Waiting on legal',
            }),
            deliverable({ id: 'd5', dueDate: '2026-12-20' }),
          ],
        }),
      ]),
      TODAY,
      { deliverables: true, all: true }
    );
    expect(chart?.rows.map((row) => [row.status, row.flag])).toEqual([
      ['blocked', 'blocked'],
      ['done', null],
      ['under_way', null],
      // Its milestone's day has passed, and it has none of its own.
      ['under_way', 'late'],
      ['blocked', 'blocked'],
      ['not_started', null],
    ]);
    const [design, , , late, emails] = chart?.rows ?? [];
    expect(late.daysLate).toBe(2);
    // The milestone names what is in the way of it; the deliverable says only why.
    expect(design.blockers).toEqual(['Emails: Waiting on legal']);
    expect(emails.blockers).toEqual(['Waiting on legal']);
  });

  it('fills a milestone by its deliverables done, and a deliverable by its done-when lines', () => {
    const chart = timeline(
      plan([
        milestone({
          deliverables: [
            deliverable({ status: 'done' }),
            deliverable({
              id: 'd2',
              status: 'in_progress',
              doneWhen: [
                { text: 'Drafted', met: true },
                { text: 'Reviewed', met: false },
                { text: 'Sent', met: false },
                { text: 'Filed', met: false },
              ],
            }),
          ],
        }),
        milestone({ id: 'm2', name: 'Build', dueDate: '2027-01-15', doneOn: '2026-12-09' }),
      ]),
      TODAY,
      { deliverables: true, all: true }
    );
    expect(chart?.rows.map((row) => [row.name, row.filled, row.progress])).toEqual([
      ['Design', 0.5, '1 of 2 deliverables done'],
      ['Flow', 1, null],
      ['Flow', 0.25, '1 of 4 done'],
      ['Build', 1, null],
    ]);
  });

  it('colours a milestone and its deliverables alike, each milestone its own', () => {
    const chart = timeline(
      plan([
        milestone({ deliverables: [deliverable({})] }),
        milestone({ id: 'm2', name: 'Build', dueDate: '2027-01-15' }),
      ]),
      TODAY,
      { deliverables: true, all: true }
    );
    expect(chart?.rows.map((row) => row.series)).toEqual([0, 0, 1]);
  });

  it('draws a milestone in the colour picked for it, and its deliverables with it', () => {
    const chart = timeline(
      plan([
        milestone({ color: 5, deliverables: [deliverable({})] }),
        milestone({ id: 'm2', name: 'Build', dueDate: '2027-01-15' }),
      ]),
      TODAY,
      { deliverables: true, all: true }
    );
    expect(chart?.rows.map((row) => [row.series, row.picked])).toEqual([
      [5, 5],
      [5, null],
      [1, null],
    ]);
  });

  it('marks a row at risk for an open risk of some weight, its own or one of its deliverables’', () => {
    const risk = (extra: Partial<RiskView>): RiskView => ({
      id: 'r1',
      title: 'The vendor slips',
      severity: 3,
      likelihood: 2,
      plan: null,
      ownerSubject: null,
      status: 'open',
      resolution: null,
      resolvedBy: null,
      resolvedAt: null,
      raisedBy: 'ada',
      raisedAt: '2026-12-01T00:00:00Z',
      milestoneIds: [],
      deliverableIds: [],
      ...extra,
    });
    const chart = timeline(
      {
        ...plan([
          milestone({
            deliverables: [deliverable({ ownerSubject: 'grace' }), deliverable({ id: 'd2' })],
          }),
          milestone({ id: 'm2', name: 'Build', dueDate: '2027-01-15' }),
          milestone({ id: 'm3', name: 'Launch', dueDate: '2027-02-15' }),
        ]),
        risks: [
          risk({ deliverableIds: ['d1'] }),
          // A low one is listed, and marks nothing.
          risk({ id: 'r2', title: 'A typo', severity: 1, likelihood: 1, milestoneIds: ['m2'] }),
          risk({ id: 'r3', status: 'resolved', milestoneIds: ['m3'] }),
        ],
        members: [{ subject: 'grace', name: 'Grace' }],
      },
      TODAY,
      { deliverables: true, all: true }
    );
    expect(chart?.rows.map((row) => [row.name, row.flag, row.risks.map(riskLine)])).toEqual([
      ['Design', 'at_risk', ['High risk: The vendor slips']],
      ['Flow', 'at_risk', ['High risk: The vendor slips']],
      ['Flow', null, []],
      ['Build', null, ['Low risk: A typo']],
      ['Launch', null, []],
    ]);
    expect(chart?.rows[1].owner).toBe('Grace');
  });

  it('places every bar inside the chart, and today on it', () => {
    const chart = timeline(plan([milestone({})]), TODAY, { deliverables: false, all: true });
    const [row] = chart?.rows ?? [];
    expect(row.left).toBeGreaterThanOrEqual(0);
    expect(row.left + row.width).toBeLessThanOrEqual(1);
    expect(chart?.today).toBeGreaterThan(row.left);
    expect(chart?.today).toBeLessThan(row.left + row.width);
  });

  it('counts what has no day to be drawn by', () => {
    const chart = timeline(
      plan([milestone({}), milestone({ id: 'm2', name: 'Later', dueDate: null })]),
      TODAY,
      { deliverables: false, all: true }
    );
    expect(chart?.undated).toEqual(['Later']);
  });

  it('marks the weeks of a short plan and the months of a long one, never more than fit', () => {
    const short = timeline(plan([milestone({})]), TODAY, { deliverables: false, all: true });
    expect(short?.ticks.map((tick) => tick.day)).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
    ]);
    const long = timeline(plan([milestone({ dueDate: '2027-03-12' })]), TODAY, {
      deliverables: false,
    });
    // Past the end of a year, each mark says which year it is in.
    expect(long?.ticks.map((tick) => (long ? tickLabel(tick.day, long) : ''))).toEqual([
      'Dec 2026',
      'Jan 2027',
      'Feb 2027',
      'Mar 2027',
    ]);
    expect(short ? tickLabel('2026-12-07', short) : '').toBe('Dec 7');
    const years = timeline(plan([milestone({ dueDate: '2029-12-01' })]), TODAY, {
      deliverables: false,
    });
    expect(years?.ticks.length).toBeLessThanOrEqual(8);
  });
});
