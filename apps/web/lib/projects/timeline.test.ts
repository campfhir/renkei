import { NOT_HANDED_IN, type DeliverableView, type MilestoneView } from './plan';
import { tickLabel, timeline } from './timeline';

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
  deliverables: [],
  ...extra,
});

const TODAY = '2026-12-10';
const plan = (milestones: MilestoneView[]) => ({ startedOn: '2026-12-01', milestones });

describe('the plan as a timeline', () => {
  it('is nothing when no milestone has a day', () => {
    expect(
      timeline(plan([milestone({ dueDate: null })]), TODAY, { deliverables: false })
    ).toBeNull();
  });

  it('runs each milestone from where the one before it ends to its own day', () => {
    const chart = timeline(
      plan([milestone({}), milestone({ id: 'm2', name: 'Build', dueDate: '2027-01-15' })]),
      TODAY,
      { deliverables: false }
    );
    expect(chart?.rows.map((row) => [row.name, row.start, row.end])).toEqual([
      ['Design', '2026-12-01', '2026-12-18'],
      ['Build', '2026-12-18', '2027-01-15'],
    ]);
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
    expect(timeline(plan(milestones), TODAY, { deliverables: false })?.rows).toHaveLength(1);
    const chart = timeline(plan(milestones), TODAY, { deliverables: true });
    expect(chart?.rows.map((row) => [row.kind, row.name, row.start, row.end])).toEqual([
      ['milestone', 'Design', '2026-12-01', '2026-12-18'],
      ['deliverable', 'Flow', '2026-12-07', '2026-12-11'],
      ['deliverable', 'Emails', '2026-12-01', '2026-12-18'],
    ]);
  });

  it('says what is done, under way, late and not started', () => {
    const chart = timeline(
      plan([
        milestone({
          dueDate: '2026-12-08',
          deliverables: [
            deliverable({ status: 'done' }),
            deliverable({ id: 'd2', status: 'in_progress', dueDate: '2026-12-20' }),
            deliverable({ id: 'd3', status: 'in_progress' }),
            deliverable({ id: 'd4', status: 'blocked', dueDate: '2026-12-20' }),
            deliverable({ id: 'd5', dueDate: '2026-12-20' }),
          ],
        }),
      ]),
      TODAY,
      { deliverables: true }
    );
    expect(chart?.rows.map((row) => row.tone)).toEqual([
      'late',
      'done',
      'under_way',
      'late',
      'late',
      'not_started',
    ]);
  });

  it('places every bar inside the chart, and today on it', () => {
    const chart = timeline(plan([milestone({})]), TODAY, { deliverables: false });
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
      { deliverables: false }
    );
    expect(chart?.undated).toEqual(['Later']);
  });

  it('marks the weeks of a short plan and the months of a long one, never more than fit', () => {
    const short = timeline(plan([milestone({})]), TODAY, { deliverables: false });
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
