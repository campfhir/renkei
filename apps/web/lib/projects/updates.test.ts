import type { ProjectView } from './plan';
import {
  canPostUpdates,
  draftOf,
  plainUpdate,
  postedUpdates,
  readUpdateText,
  updateFacts,
  updatePeriod,
  updatePrompt,
  updatesFor,
  type UpdateView,
} from './updates';

type Deliverable = ProjectView['milestones'][number]['deliverables'][number];

const deliverable = (extra: Partial<Deliverable>): Deliverable => ({
  id: 'd1',
  name: 'Onboarding flow',
  ownerSubject: 'ada',
  status: 'not_started',
  dueDate: null,
  startDate: null,
  doneWhen: [],
  handedInAt: null,
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  helperAgentId: null,
  blockedReason: null,
  tickets: [],
  ...extra,
});

const PERIOD = { start: '2026-12-07', end: '2026-12-13' };

const looked = (
  deliverables: Deliverable[],
  extra: Partial<Pick<ProjectView, 'requests' | 'charters'>> = {}
): Pick<ProjectView, 'members' | 'milestones' | 'charters' | 'requests'> => ({
  members: [
    { subject: 'ada', name: 'Ada', role: 'manager', note: null, sponsor: false, botsLead: false },
  ],
  milestones: [
    {
      id: 'm1',
      name: 'Design signed off',
      dueDate: '2026-12-18',
      doneOn: null,
      color: null,
      deliverables,
    },
  ],
  charters: [],
  requests: [],
  ...extra,
});

const update = (extra: Partial<UpdateView> = {}): UpdateView => ({
  id: 'u1',
  status: 'posted',
  text: 'On track.',
  periodStart: PERIOD.start,
  periodEnd: PERIOD.end,
  draftedBy: 'ada',
  draftedByBot: null,
  postedBy: 'ada',
  postedAt: '2026-12-13T10:00:00.000Z',
  editedAt: null,
  createdAt: '2026-12-13T09:00:00.000Z',
  ...extra,
});

describe('who sees and posts updates', () => {
  it('lets whoever runs the plan post', () => {
    expect(canPostUpdates('manager')).toBe(true);
    expect(canPostUpdates('product_owner')).toBe(true);
    expect(canPostUpdates('contributor')).toBe(false);
    expect(canPostUpdates('stakeholder')).toBe(false);
  });

  it('keeps the draft from everyone who cannot post it', () => {
    const all = [update({ id: 'u2', status: 'draft' }), update()];
    expect(updatesFor(all, 'manager').map((item) => item.id)).toEqual(['u2', 'u1']);
    expect(updatesFor(all, 'stakeholder').map((item) => item.id)).toEqual(['u1']);
    expect(updatesFor(all, 'contributor').map((item) => item.id)).toEqual(['u1']);
    expect(draftOf(all)?.id).toBe('u2');
    expect(postedUpdates(all).map((item) => item.id)).toEqual(['u1']);
  });
});

describe('what a draft covers', () => {
  it('covers the seven days ending today', () => {
    expect(updatePeriod('2026-12-13')).toEqual(PERIOD);
    expect(updatePeriod('2027-01-03')).toEqual({ start: '2026-12-28', end: '2027-01-03' });
  });

  it('refuses an empty note and trims one that has words', () => {
    expect(readUpdateText({ text: '  ' }).ok).toBe(false);
    expect(readUpdateText({})).toEqual({ ok: false, error: 'An update needs something in it.' });
    expect(readUpdateText({ text: ' On track. ' })).toEqual({ ok: true, value: 'On track.' });
  });
});

describe('the facts a draft is written from', () => {
  it('says what was signed off in the period, and by whose work', () => {
    const facts = updateFacts(
      looked([
        deliverable({ status: 'done', reviewedAt: '2026-12-10T09:00:00.000Z' }),
        deliverable({
          id: 'd2',
          name: 'Old work',
          status: 'done',
          reviewedAt: '2026-11-30T09:00:00.000Z',
        }),
      ]),
      PERIOD
    );
    expect(facts.done).toEqual(['Onboarding flow was signed off (Ada).']);
  });

  it('says what is waiting to be signed off and what was sent back', () => {
    const facts = updateFacts(
      looked([
        deliverable({ status: 'in_review' }),
        deliverable({
          id: 'd2',
          name: 'Welcome emails',
          status: 'in_progress',
          reviewedAt: '2026-12-12T09:00:00.000Z',
          reviewNote: 'Tone is off.',
        }),
      ]),
      PERIOD
    );
    expect(facts.waiting).toEqual([
      'Onboarding flow is handed in and waiting to be signed off.',
      'Welcome emails was sent back with a note.',
    ]);
  });

  it('says what is late and what nobody has', () => {
    const facts = updateFacts(
      looked([
        deliverable({ dueDate: '2026-12-10' }),
        deliverable({
          id: 'd2',
          name: 'Welcome emails',
          ownerSubject: null,
          dueDate: '2026-12-15',
        }),
      ]),
      PERIOD
    );
    expect(facts.attention).toEqual([
      'Onboarding flow was due Dec 10 and is not done.',
      'Welcome emails is due Dec 15 and nobody has it yet.',
    ]);
  });

  it('says what comes next and who has it', () => {
    const facts = updateFacts(looked([deliverable({ status: 'in_progress' })]), PERIOD);
    expect(facts.next).toEqual([
      'Next milestone: Design signed off, due Dec 18.',
      'Onboarding flow: in progress, Ada.',
    ]);
  });

  it('counts the requests that came in and those still waiting', () => {
    const request = {
      id: 'r1',
      askedBy: 'hedy',
      kind: 'request' as const,
      title: null,
      decisionId: null,
      text: 'Add a pricing page',
      status: 'open' as const,
      answeredBy: null,
      answeredAt: null,
      note: null,
      deliverableId: null,
      askedAt: '2026-12-12T10:00:00.000Z',
    };
    const facts = updateFacts(looked([], { requests: [request] }), PERIOD);
    expect(facts.other).toEqual(['1 request came in; 1 is waiting for an answer.']);
  });
});

describe('the note with no model to write it', () => {
  it('sets the facts out under plain headings, leaving out what has nothing to say', () => {
    expect(
      plainUpdate({
        done: ['A was signed off.'],
        waiting: [],
        attention: ['B is late.'],
        next: [],
        other: [],
      })
    ).toBe('Done\n- A was signed off.\n\nNeeds attention\n- B is late.');
  });

  it('says so when nothing happened', () => {
    expect(plainUpdate({ done: [], waiting: [], attention: [], next: [], other: [] })).toBe(
      'Nothing changed on the plan in these days, and nothing is late.'
    );
  });

  it('shows the model the project, the days and the facts', () => {
    const prompt = updatePrompt(
      { name: 'Client portal', goal: null, targetDate: '2027-03-12' },
      PERIOD,
      { done: ['A was signed off.'], waiting: [], attention: [], next: [], other: [] }
    );
    expect(prompt).toContain('Project: Client portal');
    expect(prompt).toContain('This update covers 2026-12-07 to 2026-12-13.');
    expect(prompt).toContain('- A was signed off.');
  });
});
