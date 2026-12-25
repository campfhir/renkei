import { NOT_HANDED_IN, type MilestoneView } from './plan';
import {
  canChangeRisks,
  holdingUp,
  levelLine,
  madeOf,
  openRisks,
  readRisk,
  readRiskChange,
  resolvedRisks,
  riskLevel,
  risksOn,
  touches,
  type RiskScale,
  type RiskView,
} from './risks';

const M1 = '00000000-0000-4000-8000-000000000001';
const D1 = '00000000-0000-4000-8000-000000000011';
const D2 = '00000000-0000-4000-8000-000000000012';

const risk = (over: Partial<RiskView> = {}): RiskView => ({
  id: 'r1',
  title: 'Staging not ready',
  severity: 3,
  likelihood: 3,
  plan: null,
  ownerSubject: 'ada',
  status: 'open',
  resolution: null,
  resolvedBy: null,
  resolvedAt: null,
  raisedBy: 'ada',
  raisedAt: '2026-12-20T09:00:00.000Z',
  milestoneIds: [],
  deliverableIds: [],
  ...over,
});

const plan: MilestoneView[] = [
  {
    id: M1,
    name: 'UAT',
    dueDate: null,
    doneOn: null,
    color: null,
    deliverables: [
      {
        id: D1,
        name: 'Test scripts',
        ownerSubject: 'kat',
        status: 'blocked',
        dueDate: null,
        ...NOT_HANDED_IN,
      },
      {
        id: D2,
        name: 'Sign-off sheet',
        ownerSubject: 'kat',
        status: 'in_progress',
        dueDate: null,
        ...NOT_HANDED_IN,
      },
    ],
  },
  { id: 'm2', name: 'Launch', dueDate: null, doneOn: null, color: null, deliverables: [] },
];

describe('a risk’s level', () => {
  it('is read off how bad and how likely: nobody picks it', () => {
    const scale: RiskScale[] = [1, 2, 3];
    const levels = scale.map((severity) =>
      scale.map((likelihood) => riskLevel(severity, likelihood))
    );
    expect(levels).toEqual([
      // Minor: unlikely, possible, likely
      ['low', 'low', 'medium'],
      // Serious
      ['low', 'medium', 'high'],
      // Severe
      ['medium', 'high', 'high'],
    ]);
  });

  it('says what it came from', () => {
    expect(madeOf(risk())).toBe('Severe if it happens · Likely');
    expect(levelLine(2, 1)).toBe('Serious and unlikely makes this a low risk.');
  });
});

describe('a project’s risks', () => {
  it('everyone but a stakeholder raises and resolves them', () => {
    expect(canChangeRisks('contributor')).toBe(true);
    expect(canChangeRisks('product_owner')).toBe(true);
    expect(canChangeRisks('stakeholder')).toBe(false);
  });

  it('the open ones come highest first, and as raised among equals', () => {
    const risks = [
      risk({ id: 'low', severity: 1, likelihood: 1 }),
      risk({ id: 'high-1' }),
      risk({ id: 'medium', severity: 2, likelihood: 2 }),
      risk({ id: 'high-2', likelihood: 2 }),
      risk({ id: 'gone', status: 'resolved' }),
    ];
    expect(openRisks(risks).map((item) => item.id)).toEqual(['high-1', 'high-2', 'medium', 'low']);
  });

  it('the resolved ones come latest first', () => {
    const risks = [
      risk({ id: 'a', status: 'resolved', resolvedAt: '2026-12-20T00:00:00.000Z' }),
      risk({ id: 'b', status: 'resolved', resolvedAt: '2026-12-22T00:00:00.000Z' }),
      risk({ id: 'open' }),
    ];
    expect(resolvedRisks(risks).map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('a risk touches milestones and deliverables by name, or the whole project', () => {
    expect(touches(risk({ milestoneIds: ['m2'], deliverableIds: [D2] }), plan)).toEqual([
      'Launch',
      'Sign-off sheet',
    ]);
    expect(touches(risk(), plan)).toEqual([]);
  });

  it('an open risk names the blocked work it touches, directly or through its milestone', () => {
    expect(holdingUp(risk({ deliverableIds: [D1, D2] }), plan)).toEqual(['Test scripts']);
    expect(holdingUp(risk({ milestoneIds: [M1] }), plan)).toEqual(['Test scripts']);
    expect(holdingUp(risk({ milestoneIds: [M1], status: 'resolved' }), plan)).toEqual([]);
    expect(holdingUp(risk(), plan)).toEqual([]);
  });

  it('a deliverable shows the open risks on it or on its milestone', () => {
    const risks = [
      risk({ id: 'whole' }),
      risk({ id: 'mine', deliverableIds: [D2], severity: 1 }),
      risk({ id: 'step', milestoneIds: [M1] }),
      risk({ id: 'done', deliverableIds: [D2], status: 'resolved' }),
    ];
    expect(risksOn(risks, D2, M1).map((item) => item.id)).toEqual(['step', 'mine']);
  });
});

describe('what a risk must say', () => {
  const said = { title: ' Staging not ready ', severity: 3, likelihood: 2 };

  it('what could go wrong, how bad and how likely; the rest is optional', () => {
    expect(readRisk(said)).toEqual({
      ok: true,
      value: {
        title: 'Staging not ready',
        severity: 3,
        likelihood: 2,
        plan: null,
        ownerSubject: null,
        milestoneIds: [],
        deliverableIds: [],
      },
    });
    expect(readRisk({ ...said, title: ' ' })).toMatchObject({ ok: false });
    expect(readRisk({ title: 'x', severity: 3 })).toMatchObject({ ok: false });
    expect(readRisk({ ...said, likelihood: 4 })).toMatchObject({ ok: false });
  });

  it('a level sent with it is not read: it is worked out', () => {
    expect(readRisk({ ...said, level: 'low' })).toMatchObject({
      ok: true,
      value: { severity: 3, likelihood: 2 },
    });
  });

  it('what it touches is named by id, each once', () => {
    expect(readRisk({ ...said, milestoneIds: [M1, M1], deliverableIds: [D1] })).toMatchObject({
      ok: true,
      value: { milestoneIds: [M1], deliverableIds: [D1] },
    });
    expect(readRisk({ ...said, milestoneIds: ['UAT'] })).toMatchObject({ ok: false });
  });

  it('resolving says how it ended; opening again says nothing', () => {
    expect(readRiskChange({ resolve: ' Data loaded. ' })).toEqual({
      ok: true,
      value: { step: 'resolve', resolution: 'Data loaded.' },
    });
    expect(readRiskChange({ resolve: ' ' })).toMatchObject({ ok: false });
    expect(readRiskChange({ reopen: true })).toEqual({ ok: true, value: { step: 'reopen' } });
  });

  it('a change keeps what it does not name, and what it touches is one answer', () => {
    expect(readRiskChange({ likelihood: 1 })).toEqual({
      ok: true,
      value: { step: 'edit', likelihood: 1 },
    });
    expect(readRiskChange({ deliverableIds: [D1] })).toEqual({
      ok: true,
      value: { step: 'edit', milestoneIds: [], deliverableIds: [D1] },
    });
    expect(readRiskChange({ plan: '' })).toEqual({ ok: true, value: { step: 'edit', plan: null } });
    expect(readRiskChange({})).toMatchObject({ ok: false });
    expect(readRiskChange({ title: '' })).toMatchObject({ ok: false });
  });
});
