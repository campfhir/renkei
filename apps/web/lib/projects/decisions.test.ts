import {
  canDecide,
  canWithdraw,
  overrideRefusal,
  readDecision,
  readDecisionStep,
  ruleLine,
  ruleMet,
  tally,
  tallyLine,
  voteRefusal,
  votesAs,
  type Vote,
} from './decisions';
import type { ProjectRole } from './roles';

const MILESTONE = '11111111-1111-4111-8111-111111111111';

const MEMBERS: { subject: string; role: ProjectRole }[] = [
  { subject: 'ada', role: 'manager' },
  { subject: 'grace', role: 'product_owner' },
  { subject: 'kat', role: 'contributor' },
  { subject: 'mary', role: 'contributor' },
  { subject: 'hedy', role: 'stakeholder' },
  { subject: 'alan', role: 'stakeholder' },
  { subject: 'fay', role: 'follower' },
];

const voted = (votes: Record<string, Vote>, stakeholdersVote = true) => ({
  stakeholdersVote,
  votes: Object.entries(votes).map(([subject, vote]) => ({ subject, vote })),
});

describe('who votes on a decision', () => {
  it('the project manager, product owner and contributors are counted', () => {
    const decision = { stakeholdersVote: true };
    expect(votesAs('manager', decision)).toBe('team');
    expect(votesAs('product_owner', decision)).toBe('team');
    expect(votesAs('contributor', decision)).toBe('team');
  });

  it('a stakeholder votes for context, unless the decision leaves them out', () => {
    expect(votesAs('stakeholder', { stakeholdersVote: true })).toBe('advisory');
    expect(votesAs('stakeholder', { stakeholdersVote: false })).toBeNull();
  });

  it('a follower never votes', () => {
    expect(votesAs('follower', { stakeholdersVote: true })).toBeNull();
    expect(voteRefusal('follower', { status: 'open', stakeholdersVote: true })).toMatch(
      /do not vote/
    );
  });

  it('nobody votes on what is already decided, and a deferred one still takes votes', () => {
    expect(voteRefusal('manager', { status: 'accepted', stakeholdersVote: true })).toBe(
      'This was already decided.'
    );
    expect(voteRefusal('manager', { status: 'deferred', stakeholdersVote: true })).toBeNull();
  });
});

describe('the tally', () => {
  it('counts the team and the stakeholders apart, and who has not voted', () => {
    const counts = tally(
      voted({ ada: 'for', grace: 'for', kat: 'against', hedy: 'against', fay: 'for' }),
      MEMBERS
    );
    expect(counts.team).toEqual({ for: 2, against: 1, abstain: 0, waiting: 1, of: 4 });
    // A follower's vote is nobody's: they do not vote.
    expect(counts.stakeholders).toEqual({ for: 0, against: 1, abstain: 0, waiting: 1, of: 2 });
    expect(tallyLine(counts.team)).toBe('2 for · 1 against · 0 abstained · 1 not yet');
  });

  it('has no stakeholder count where they were left out', () => {
    expect(tally(voted({ hedy: 'for' }, false), MEMBERS).stakeholders).toBeNull();
  });

  it('drops the vote of someone who has left', () => {
    expect(tally(voted({ gone: 'for' }), MEMBERS).team.for).toBe(0);
  });
});

describe('the rule a decision carries by', () => {
  const team = (votes: Record<string, Vote>) => tally(voted(votes), MEMBERS).team;

  it('majority needs more than half of the whole team', () => {
    expect(ruleMet('majority', team({ ada: 'for', grace: 'for' }))).toBe(false);
    expect(ruleMet('majority', team({ ada: 'for', grace: 'for', kat: 'for' }))).toBe(true);
    expect(ruleLine('majority', team({ ada: 'for' }))).toBe('No majority yet: it needs 3 of 4.');
  });

  it('plurality needs more for than against', () => {
    expect(ruleMet('plurality', team({ ada: 'for' }))).toBe(true);
    expect(ruleMet('plurality', team({ ada: 'for', kat: 'against' }))).toBe(false);
  });

  it('unanimous needs everyone to have voted and nobody against; abstaining does not block', () => {
    expect(ruleMet('unanimous', team({ ada: 'for', grace: 'for', kat: 'for' }))).toBe(false);
    expect(
      ruleMet('unanimous', team({ ada: 'for', grace: 'for', kat: 'for', mary: 'abstain' }))
    ).toBe(true);
    expect(
      ruleMet('unanimous', team({ ada: 'for', grace: 'for', kat: 'for', mary: 'against' }))
    ).toBe(false);
  });

  it('the stakeholders never carry or block one', () => {
    const counts = tally(
      voted({ ada: 'for', grace: 'for', kat: 'for', hedy: 'against', alan: 'against' }),
      MEMBERS
    );
    expect(ruleMet('majority', counts.team)).toBe(true);
  });
});

describe('who decides', () => {
  it('the project manager or the product owner, either alone', () => {
    expect(canDecide('manager')).toBe(true);
    expect(canDecide('product_owner')).toBe(true);
    expect(canDecide('contributor')).toBe(false);
    expect(canDecide('stakeholder')).toBe(false);
  });

  it('accepting against the rule needs a note on why; with it, no note is asked for', () => {
    expect(overrideRefusal(false, null)).toMatch(/why/i);
    expect(overrideRefusal(false, 'The pilot showed it works.')).toBeNull();
    expect(overrideRefusal(true, null)).toBeNull();
  });

  it('whoever raised it, asked for it or decides it takes it back, while it is undecided', () => {
    const decision = { status: 'open' as const, raisedBy: 'kat', askedBy: 'hedy' };
    expect(canWithdraw(decision, { subject: 'kat', role: 'contributor' })).toBe(true);
    expect(canWithdraw(decision, { subject: 'hedy', role: 'stakeholder' })).toBe(true);
    expect(canWithdraw(decision, { subject: 'grace', role: 'product_owner' })).toBe(true);
    expect(canWithdraw(decision, { subject: 'mary', role: 'contributor' })).toBe(false);
    expect(
      canWithdraw({ ...decision, status: 'accepted' }, { subject: 'kat', role: 'contributor' })
    ).toBe(false);
  });
});

describe('what a decision and its outcome must say', () => {
  it('a decision needs a title', () => {
    expect(readDecision({ title: ' ' })).toMatchObject({ ok: false });
    expect(readDecision({ title: ' Ship in March ', stakeholdersVote: false })).toMatchObject({
      ok: true,
      value: { title: 'Ship in March', stakeholdersVote: false },
    });
  });

  it('a vote is for, against or abstain', () => {
    expect(readDecisionStep({ vote: 'for' })).toEqual({
      ok: true,
      value: { step: 'vote', vote: 'for' },
    });
    expect(readDecisionStep({ vote: 'maybe' })).toMatchObject({ ok: false });
  });

  it('rejecting and deferring need a why', () => {
    expect(readDecisionStep({ outcome: 'reject' })).toMatchObject({ ok: false });
    expect(readDecisionStep({ outcome: 'defer' })).toMatchObject({ ok: false });
    expect(
      readDecisionStep({ outcome: 'defer', reason: 'Wait for the pilot', until: 'January' })
    ).toEqual({
      ok: true,
      value: { step: 'defer', reason: 'Wait for the pilot', until: 'January' },
    });
  });

  it('accepting may name the deliverable it becomes, under a milestone', () => {
    expect(readDecisionStep({ outcome: 'accept' })).toEqual({
      ok: true,
      value: { step: 'accept', reason: null, overrideNote: null, deliverable: null },
    });
    expect(readDecisionStep({ outcome: 'accept', name: 'Pricing page' })).toMatchObject({
      ok: false,
    });
    expect(
      readDecisionStep({ outcome: 'accept', name: 'Pricing page', milestoneId: MILESTONE })
    ).toMatchObject({
      ok: true,
      value: { deliverable: { name: 'Pricing page', milestoneId: MILESTONE } },
    });
  });
});
