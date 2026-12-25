import type { MilestoneView } from '@/lib/projects/plan';
import { NOT_HANDED_IN } from '@/lib/projects/plan';
import type { RiskView } from '@/lib/projects/risks';
import {
  initRisks,
  removeCall,
  reopenCall,
  resolveCall,
  riskOffers,
  risksReducer,
  saveCall,
  shownRisks,
  tieOptions,
  type RisksAction,
} from './risks-tab.model';

const risk = (over: Partial<RiskView> = {}): RiskView => ({
  id: 'r1',
  title: 'Staging not ready',
  severity: 3,
  likelihood: 2,
  plan: 'IT loads test data.',
  ownerSubject: 'kat',
  status: 'open',
  resolution: null,
  resolvedBy: null,
  resolvedAt: null,
  raisedBy: 'ada',
  raisedAt: '2026-12-20T09:00:00.000Z',
  milestoneIds: ['m1'],
  deliverableIds: ['d1'],
  ...over,
});

const milestones: MilestoneView[] = [
  {
    id: 'm1',
    name: 'UAT',
    dueDate: null,
    doneOn: null,
    color: null,
    deliverables: [
      {
        id: 'd1',
        name: 'Test scripts',
        ownerSubject: null,
        status: 'not_started',
        dueDate: null,
        ...NOT_HANDED_IN,
      },
    ],
  },
];

const project = (
  myRole: 'manager' | 'contributor' | 'stakeholder' = 'contributor',
  risks: RiskView[] = [risk(), risk({ id: 'r0', status: 'resolved' })]
) => ({ id: 'p1', myRole, risks }) as const;

const after = (...actions: RisksAction[]) => actions.reduce(risksReducer, initRisks());

describe('the Risks tab', () => {
  it('opens on the open risks and counts both lists', () => {
    expect(shownRisks(after(), project())).toMatchObject({ open: 1, resolved: 1 });
    expect(shownRisks(after(), project()).risks.map((item) => item.id)).toEqual(['r1']);
    const resolved = after({ type: 'shelfChosen', shelf: 'resolved' });
    expect(shownRisks(resolved, project()).risks.map((item) => item.id)).toEqual(['r0']);
  });

  it('a stakeholder reads; a contributor changes; whoever runs the plan also deletes', () => {
    expect(riskOffers(project('stakeholder'))).toEqual({ change: false, remove: false });
    expect(riskOffers(project('contributor'))).toEqual({ change: true, remove: false });
    expect(riskOffers(project('manager'))).toEqual({ change: true, remove: true });
  });

  it('offers every milestone, then every deliverable with the milestone it is under', () => {
    expect(tieOptions(milestones)).toEqual([
      { id: 'm:m1', label: 'UAT', note: 'milestone' },
      { id: 'd:d1', label: 'Test scripts', note: 'UAT' },
    ]);
  });
});

describe('adding a risk', () => {
  const typed: RisksAction[] = [
    { type: 'addOpened', watcher: 'kat' },
    { type: 'fieldChanged', field: 'title', value: ' Night shift cannot attend ' },
  ];

  it('opens with the person adding it watching, and neither question answered', () => {
    expect(after({ type: 'addOpened', watcher: 'kat' }).form).toMatchObject({
      id: null,
      severity: null,
      likelihood: null,
      ownerSubject: 'kat',
      ties: [],
    });
  });

  it('has nothing to send until it says what, how bad and how likely', () => {
    expect(saveCall(after(...typed), project())).toBeNull();
    const half = after(...typed, { type: 'scaleChosen', scale: 'severity', value: 2 });
    expect(saveCall(half, project())).toBeNull();
    const untitled = after(
      { type: 'addOpened', watcher: 'kat' },
      { type: 'scaleChosen', scale: 'severity', value: 2 },
      { type: 'scaleChosen', scale: 'likelihood', value: 2 }
    );
    expect(saveCall(untitled, project())).toBeNull();
  });

  it('sends the two answers and no level; touching nothing is the whole project', () => {
    const filled = after(
      ...typed,
      { type: 'scaleChosen', scale: 'severity', value: 2 },
      { type: 'scaleChosen', scale: 'likelihood', value: 3 }
    );
    expect(saveCall(filled, project())).toEqual({
      method: 'POST',
      url: '/api/projects/p1/risks',
      body: {
        title: 'Night shift cannot attend',
        severity: 2,
        likelihood: 3,
        milestoneIds: [],
        deliverableIds: [],
        plan: null,
        ownerSubject: 'kat',
      },
    });
  });

  it('what it touches goes out as milestones and deliverables apart', () => {
    const tied = after(
      ...typed,
      { type: 'scaleChosen', scale: 'severity', value: 1 },
      { type: 'scaleChosen', scale: 'likelihood', value: 1 },
      { type: 'tiesChanged', ties: ['d:d1', 'm:m1'] },
      { type: 'fieldChanged', field: 'ownerSubject', value: '' }
    );
    expect(saveCall(tied, project())?.body).toMatchObject({
      milestoneIds: ['m1'],
      deliverableIds: ['d1'],
      ownerSubject: null,
    });
  });

  it('a stakeholder has nothing to send', () => {
    const filled = after(
      ...typed,
      { type: 'scaleChosen', scale: 'severity', value: 2 },
      { type: 'scaleChosen', scale: 'likelihood', value: 3 }
    );
    expect(saveCall(filled, project('stakeholder'))).toBeNull();
  });
});

describe('changing and resolving a risk', () => {
  it('Edit opens with what the risk says and touches, and saves over it', () => {
    const opened = after({ type: 'editOpened', risk: risk() });
    expect(opened.form).toMatchObject({
      id: 'r1',
      title: 'Staging not ready',
      severity: 3,
      likelihood: 2,
      ties: ['m:m1', 'd:d1'],
      plan: 'IT loads test data.',
      ownerSubject: 'kat',
    });
    const lowered = risksReducer(opened, { type: 'scaleChosen', scale: 'likelihood', value: 1 });
    expect(saveCall(lowered, project())).toMatchObject({
      method: 'PATCH',
      url: '/api/projects/p1/risks/r1',
      body: { likelihood: 1, milestoneIds: ['m1'], deliverableIds: ['d1'] },
    });
  });

  it('resolving asks how it ended, and sends nothing until that is said', () => {
    const asked = after({ type: 'resolveOpened', id: 'r1' });
    expect(resolveCall(asked, project())).toBeNull();
    const said = risksReducer(asked, { type: 'resolveTyped', note: ' Data loaded Dec 28. ' });
    expect(resolveCall(said, project())).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/risks/r1',
      body: { resolve: 'Data loaded Dec 28.' },
    });
  });

  it('opening the form puts a resolving away, and the other way round', () => {
    const both = after({ type: 'resolveOpened', id: 'r1' }, { type: 'editOpened', risk: risk() });
    expect(both.resolving).toBeNull();
    expect(risksReducer(both, { type: 'resolveOpened', id: 'r1' }).form).toBeNull();
  });

  it('a resolved risk is opened again, and one raised by mistake is deleted', () => {
    expect(reopenCall(project(), 'r0')).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/risks/r0',
      body: { reopen: true },
    });
    expect(removeCall(project(), 'r1')).toEqual({
      method: 'DELETE',
      url: '/api/projects/p1/risks/r1',
    });
  });

  it('once a call goes through, the form is put away and the chip chosen stays', () => {
    const saved = after(
      { type: 'shelfChosen', shelf: 'resolved' },
      { type: 'editOpened', risk: risk() },
      { type: 'saved' }
    );
    expect(saved).toEqual({ shelf: 'resolved', form: null, resolving: null });
  });
});
