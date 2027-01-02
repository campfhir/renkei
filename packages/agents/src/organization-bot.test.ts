import {
  ORGANIZATION_BOT_SUBJECT,
  deciderOf,
  isOpenTo,
  isOrganizationBot,
  keepsItsOwnNotes,
  mayHandTo,
  personAskedFor,
  spenderOf,
} from './organization-bot';

const ORG = ORGANIZATION_BOT_SUBJECT;

describe("an organization's bot", () => {
  it('is the one owned by org:bots, and no person', () => {
    expect(isOrganizationBot(ORG)).toBe(true);
    expect(isOrganizationBot('ada')).toBe(false);
    expect(isOrganizationBot('org:accounts')).toBe(false);
  });

  it('is open to the people named and to whoever holds one of the roles named, and nobody else', () => {
    const audience = { subjects: ['ada'], roleIds: ['support'] };
    expect(isOpenTo(audience, { subject: 'ada', roleIds: [] })).toBe(true);
    expect(isOpenTo(audience, { subject: 'bob', roleIds: ['sales', 'support'] })).toBe(true);
    expect(isOpenTo(audience, { subject: 'bob', roleIds: ['sales'] })).toBe(false);
    expect(isOpenTo({ subjects: [], roleIds: [] }, { subject: 'ada', roleIds: ['support'] })).toBe(
      false
    );
  });

  it('works for the person who asked, and for nobody on a schedule', () => {
    expect(personAskedFor({ ownerSubject: ORG, triggeredBySubject: 'ada' })).toBe('ada');
    expect(personAskedFor({ ownerSubject: ORG, triggeredBySubject: null })).toBeNull();
    expect(personAskedFor({ ownerSubject: ORG, triggeredBySubject: ORG })).toBeNull();
  });

  it("leaves a person's bot to its owner, whoever asked", () => {
    expect(personAskedFor({ ownerSubject: 'ada', triggeredBySubject: 'bob' })).toBeNull();
    expect(spenderOf({ ownerSubject: 'ada', triggeredBySubject: 'bob' })).toBe('ada');
    expect(deciderOf({ ownerSubject: 'ada', triggeredBySubject: 'bob' })).toBe('ada');
  });

  it('spends as the person who asked, and as the organization alone when nobody did', () => {
    expect(spenderOf({ ownerSubject: ORG, triggeredBySubject: 'ada' })).toBe('ada');
    expect(spenderOf({ ownerSubject: ORG, triggeredBySubject: null })).toBe(ORG);
  });

  it('has its changes approved by the person who asked, and by an admin when nobody did', () => {
    expect(deciderOf({ ownerSubject: ORG, triggeredBySubject: 'ada' })).toBe('ada');
    expect(deciderOf({ ownerSubject: ORG, triggeredBySubject: null })).toBe(ORG);
  });
});

describe('what a bot keeps of its own accord', () => {
  it("a person's bot writes down what its next run needs", () => {
    expect(keepsItsOwnNotes('auth0|ada')).toBe(true);
  });

  it("an organization's bot writes nothing down: its next task may be another person's", () => {
    expect(keepsItsOwnNotes(ORG)).toBe(false);
  });
});

describe('handing work on', () => {
  it("a person's bot hands to that person's other bots and to the organization's", () => {
    expect(mayHandTo({ fromOwner: 'ada', toOwner: 'ada', handedOnFor: null })).toBe(true);
    expect(mayHandTo({ fromOwner: 'ada', toOwner: ORG, handedOnFor: null })).toBe(true);
    expect(mayHandTo({ fromOwner: 'ada', toOwner: 'bob', handedOnFor: null })).toBe(false);
  });

  it("an organization's bot hands to another of the organization's", () => {
    expect(mayHandTo({ fromOwner: ORG, toOwner: ORG, handedOnFor: null })).toBe(true);
  });

  it("an organization's bot set going by itself never puts a person's bot to work", () => {
    expect(mayHandTo({ fromOwner: ORG, toOwner: 'ada', handedOnFor: null })).toBe(false);
  });

  it("an organization's bot asked by a person's bot may ask that person's bots, and no one else's", () => {
    expect(mayHandTo({ fromOwner: ORG, toOwner: 'ada', handedOnFor: 'ada' })).toBe(true);
    expect(mayHandTo({ fromOwner: ORG, toOwner: 'bob', handedOnFor: 'ada' })).toBe(false);
  });
});
