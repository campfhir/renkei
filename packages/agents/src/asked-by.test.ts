import {
  askerMayChange,
  askerStanding,
  otherAsker,
  outsideFor,
  ownerDecidesFor,
  readOnlyAskerText,
} from './asked-by';

describe('who asked, and what the bot may change for them', () => {
  it('a task is for somebody else only when another person started it by hand or from a chat', () => {
    const run = { ownerSubject: 'ada', triggeredBySubject: 'bo', triggerKind: 'chat' };
    expect(otherAsker(run)).toBe('bo');
    expect(otherAsker({ ...run, triggerKind: 'manual' })).toBe('bo');
    expect(otherAsker({ ...run, triggeredBySubject: 'ada' })).toBeNull();
    expect(otherAsker({ ...run, triggeredBySubject: null })).toBeNull();
    expect(otherAsker({ ...run, triggerKind: 'schedule' })).toBeNull();
    expect(otherAsker({ ...run, triggerKind: 'agent' })).toBeNull();
  });

  it('the owner, a schedule or an event gets the bot’s own rules', () => {
    const standing = askerStanding({ startedByOther: false, share: null });
    expect(standing).toBe('owner');
    expect(askerMayChange(standing)).toBe(true);
    expect(ownerDecidesFor(standing)).toBe(false);
    expect(outsideFor(standing)).toBeNull();
  });

  it('a person who can ask it gets what the owner chose for them', () => {
    const of = (changes: 'deny' | 'ask' | 'allow') =>
      askerStanding({ startedByOther: true, share: { access: 'ask', changes } });
    expect(of('deny')).toBe('deny');
    expect(of('ask')).toBe('ask');
    expect(of('allow')).toBe('allow');
  });

  it('"Don’t allow" offers the bot nothing that changes anything', () => {
    expect(askerMayChange('deny')).toBe(false);
    expect(askerMayChange('ask')).toBe(true);
    expect(askerMayChange('allow')).toBe(true);
  });

  it('"Ask me first" makes every change wait for the owner', () => {
    expect(ownerDecidesFor('ask')).toBe(true);
    expect(ownerDecidesFor('allow')).toBe(false);
    expect(ownerDecidesFor('outside')).toBe(false);
  });

  it('"Allow" is as if the owner asked; anyone else is a task from outside', () => {
    expect(outsideFor('allow')).toBe(false);
    expect(outsideFor('ask')).toBe(true);
    expect(outsideFor('outside')).toBe(true);
  });

  it('a person who can manage it is treated as before, whatever their row says of changes', () => {
    expect(
      askerStanding({ startedByOther: true, share: { access: 'manage', changes: 'allow' } })
    ).toBe('outside');
  });

  it('a person whose share has lapsed is a task from outside', () => {
    expect(askerStanding({ startedByOther: true, share: null })).toBe('outside');
  });

  it('tells the bot who asked and that it may only look things up', () => {
    const text = readOnlyAskerText('Grace Hopper', 'Ada Lovelace');
    expect(text).toContain('asked by Grace Hopper');
    expect(text).toContain('cannot make changes for Grace Hopper');
  });
});
