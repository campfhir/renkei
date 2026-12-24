import type { DecisionView, Vote } from '@/lib/projects/decisions';
import type { MemberView } from '@/lib/projects/plan';
import type { ProjectRole } from '@/lib/projects/roles';
import {
  carried,
  decisionOffers,
  decisionsReducer,
  formCall,
  formProblem,
  initDecisions,
  mayRaise,
  maySetRules,
  shownDecisions,
  voteCall,
  voters,
  withdrawCall,
  type DecisionForm,
  type DecisionsAction,
} from './decisions-tab.model';

const member = (subject: string, role: ProjectRole): MemberView => ({
  subject,
  name: subject[0].toUpperCase() + subject.slice(1),
  role,
  note: null,
  sponsor: false,
  botsLead: false,
});

const MEMBERS = [
  member('ada', 'manager'),
  member('grace', 'product_owner'),
  member('kat', 'contributor'),
  member('hedy', 'stakeholder'),
  member('fay', 'follower'),
];

const decision = (
  extra: Partial<DecisionView> = {},
  votes: Record<string, Vote> = {}
): DecisionView => ({
  id: 'd1',
  title: 'Ship the pricing page in March',
  detail: null,
  requestId: null,
  askedBy: null,
  status: 'open',
  rule: 'majority',
  stakeholdersVote: true,
  reason: null,
  overrideNote: null,
  deferredUntil: null,
  decidedBy: null,
  decidedAt: null,
  raisedBy: 'kat',
  raisedAt: '2026-12-10T10:00:00.000Z',
  deliverableId: null,
  votes: Object.entries(votes).map(([subject, vote]) => ({ subject, vote })),
  ...extra,
});

const looking = (myRole: ProjectRole) => ({ myRole, closed: null, members: MEMBERS });
const fold = (...actions: DecisionsAction[]) => actions.reduce(decisionsReducer, initDecisions());
const deciding = (
  extra: Partial<Extract<DecisionForm, { kind: 'decide' }>> = {}
): DecisionForm => ({
  kind: 'decide',
  decisionId: 'd1',
  outcome: 'accept',
  reason: '',
  overrideNote: '',
  until: '',
  name: '',
  milestoneId: 'm1',
  ...extra,
});
const withForm = (form: DecisionForm) => fold({ type: 'opened', form });

describe('what the Decisions tab lists', () => {
  it('what waits oldest first, a deferred one among them; what was decided newest first', () => {
    const shown = shownDecisions({
      decisions: [
        decision({ id: 'new', raisedAt: '2026-12-12T10:00:00.000Z' }),
        decision({ id: 'old' }),
        decision({ id: 'later', status: 'deferred', raisedAt: '2026-12-11T10:00:00.000Z' }),
        decision({ id: 'yes', status: 'accepted', decidedAt: '2026-12-13T10:00:00.000Z' }),
        decision({ id: 'no', status: 'rejected', decidedAt: '2026-12-14T10:00:00.000Z' }),
      ],
    });
    expect(shown.open.map((item) => item.id)).toEqual(['old', 'later', 'new']);
    expect(shown.decided.map((item) => item.id)).toEqual(['no', 'yes']);
  });
});

describe('what each person is offered on a decision', () => {
  it('the team votes and its vote is counted; the manager or product owner decides', () => {
    expect(decisionOffers(looking('contributor'), 'kat', decision({}, { kat: 'for' }))).toEqual({
      votes: 'team',
      myVote: 'for',
      decide: false,
      withdraw: true,
    });
    expect(decisionOffers(looking('product_owner'), 'grace', decision())).toMatchObject({
      votes: 'team',
      decide: true,
      withdraw: true,
    });
  });

  it('a stakeholder votes for context unless left out, and never decides', () => {
    expect(decisionOffers(looking('stakeholder'), 'hedy', decision())).toMatchObject({
      votes: 'advisory',
      decide: false,
    });
    expect(
      decisionOffers(looking('stakeholder'), 'hedy', decision({ stakeholdersVote: false })).votes
    ).toBeNull();
  });

  it('a follower reads it and is offered nothing', () => {
    expect(decisionOffers(looking('follower'), 'fay', decision())).toEqual({
      votes: null,
      myVote: null,
      decide: false,
      withdraw: false,
    });
  });

  it('nothing is offered on one that was decided', () => {
    expect(
      decisionOffers(looking('manager'), 'ada', decision({ status: 'accepted' }))
    ).toMatchObject({
      votes: null,
      decide: false,
      withdraw: false,
    });
  });

  it('the team writes decisions down; only the project manager sets the rules', () => {
    expect(mayRaise({ myRole: 'contributor', closed: null })).toBe(true);
    expect(mayRaise({ myRole: 'stakeholder', closed: null })).toBe(false);
    expect(maySetRules({ myRole: 'manager', closed: null })).toBe(true);
    expect(maySetRules({ myRole: 'product_owner', closed: null })).toBe(false);
  });
});

describe('who voted', () => {
  it('lists everyone who votes, the team first, with what each said; a follower is not on it', () => {
    expect(
      voters(decision({}, { ada: 'for', hedy: 'against' }), MEMBERS).map((row) => [
        row.name,
        row.as,
        row.vote,
      ])
    ).toEqual([
      ['Ada', 'team', 'for'],
      ['Grace', 'team', null],
      ['Kat', 'team', null],
      ['Hedy', 'advisory', 'against'],
    ]);
  });

  it('leaves the stakeholders off one they do not vote on', () => {
    expect(voters(decision({ stakeholdersVote: false }), MEMBERS)).toHaveLength(3);
  });
});

describe('voting and deciding', () => {
  it('a vote is one call, and so is taking a decision back', () => {
    expect(voteCall('p1', 'd1', 'abstain')).toEqual({
      url: '/api/projects/p1/decisions/d1',
      method: 'PATCH',
      body: { vote: 'abstain' },
    });
    expect(withdrawCall('p1', 'd1').body).toEqual({ outcome: 'withdraw' });
  });

  it('accepting one the vote carries needs nothing written', () => {
    const won = decision({}, { ada: 'for', grace: 'for' });
    expect(carried(won, MEMBERS)).toBe(true);
    expect(formCall(withForm(deciding()), 'p1', true)?.body).toEqual({ outcome: 'accept' });
  });

  it('accepting one the vote does not carry needs a note on why, and sends it', () => {
    expect(carried(decision({}, { ada: 'for' }), MEMBERS)).toBe(false);
    const bare = deciding();
    expect(formProblem(bare, false)).toMatch(/why/i);
    expect(formCall(withForm(bare), 'p1', false)).toBeNull();
    const noted = deciding({ overrideNote: ' The pilot settled it. ' });
    expect(formCall(withForm(noted), 'p1', false)?.body).toEqual({
      outcome: 'accept',
      overrideNote: 'The pilot settled it.',
    });
  });

  it('an accepted one may become a deliverable under a milestone', () => {
    const form = deciding({ name: ' Pricing page ', reason: 'Agreed.' });
    expect(formCall(withForm(form), 'p1', true)?.body).toEqual({
      outcome: 'accept',
      reason: 'Agreed.',
      name: 'Pricing page',
      milestoneId: 'm1',
    });
    expect(formProblem(deciding({ name: 'Pricing page', milestoneId: '' }), true)).toBe(
      'Add a milestone to the plan first.'
    );
  });

  it('rejecting and deferring need a why; deferring may say until when', () => {
    expect(formCall(withForm(deciding({ outcome: 'reject' })), 'p1', true)).toBeNull();
    expect(
      formCall(withForm(deciding({ outcome: 'reject', reason: 'Out of scope.' })), 'p1', true)?.body
    ).toEqual({ outcome: 'reject', reason: 'Out of scope.' });
    expect(
      formCall(
        withForm(deciding({ outcome: 'defer', reason: 'Wait for the pilot.', until: 'January' })),
        'p1',
        true
      )?.body
    ).toEqual({ outcome: 'defer', reason: 'Wait for the pilot.', until: 'January' });
  });
});

describe('writing a decision down, and the rules', () => {
  it('a new decision needs a title, and says whether stakeholders vote', () => {
    const empty: DecisionForm = { kind: 'new', title: ' ', detail: '', stakeholdersVote: true };
    expect(formCall(withForm(empty), 'p1', true)).toBeNull();
    const state = fold(
      { type: 'opened', form: empty },
      { type: 'edited', field: 'title', value: 'Ship in March' },
      { type: 'edited', field: 'stakeholdersVote', value: false }
    );
    expect(formCall(state, 'p1', true)).toEqual({
      url: '/api/projects/p1/decisions',
      method: 'POST',
      body: { title: 'Ship in March', stakeholdersVote: false },
    });
  });

  it('the rules are saved on the project', () => {
    const state = fold(
      { type: 'opened', form: { kind: 'rules', rule: 'majority', stakeholdersVote: true } },
      { type: 'edited', field: 'rule', value: 'unanimous' }
    );
    expect(formCall(state, 'p1', true)).toEqual({
      url: '/api/projects/p1',
      method: 'PATCH',
      body: { decisionRule: 'unanimous', stakeholdersVote: true },
    });
  });

  it('a form takes only its own fields, and closes when saved', () => {
    const state = fold(
      { type: 'opened', form: { kind: 'voters', decisionId: 'd1' } },
      { type: 'edited', field: 'title', value: 'x' }
    );
    expect(state.form).toEqual({ kind: 'voters', decisionId: 'd1' });
    expect(decisionsReducer(state, { type: 'saved' }).form).toBeNull();
  });
});
