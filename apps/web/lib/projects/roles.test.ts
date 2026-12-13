import { deliverableChangeRefusal, memberChangeRefusal, type ProjectRole } from './roles';

const ADA = 'ada';
const KAT = 'kat';

describe('changing a deliverable', () => {
  const kats = { ownerSubject: KAT, status: 'in_progress' };
  const nobodys = { ownerSubject: null, status: 'not_started' };

  it('the project manager and the product owner change anything about any of them', () => {
    for (const role of ['manager', 'product_owner'] satisfies ProjectRole[]) {
      expect(
        deliverableChangeRefusal(
          role,
          ADA,
          kats,
          {
            name: 'x',
            ownerSubject: ADA,
            status: 'done',
            dueDate: null,
          },
          true
        )
      ).toBeNull();
    }
  });

  it('a contributor moves their own along', () => {
    expect(
      deliverableChangeRefusal('contributor', KAT, kats, { status: 'in_review' }, false)
    ).toBeNull();
  });

  it("a contributor does not move someone else's, or one nobody has", () => {
    expect(
      deliverableChangeRefusal('contributor', ADA, kats, { status: 'in_review' }, false)
    ).toMatch(/someone else/);
    expect(
      deliverableChangeRefusal('contributor', ADA, nobodys, { status: 'in_progress' }, false)
    ).toMatch(/someone else/);
  });

  it('a contributor takes one nobody has, and may start it in the same breath', () => {
    expect(
      deliverableChangeRefusal('contributor', ADA, nobodys, { ownerSubject: ADA }, false)
    ).toBeNull();
    expect(
      deliverableChangeRefusal(
        'contributor',
        ADA,
        nobodys,
        {
          ownerSubject: ADA,
          status: 'in_progress',
        },
        false
      )
    ).toBeNull();
  });

  it('a contributor does not take one from someone, hand theirs on, or give one away', () => {
    expect(
      deliverableChangeRefusal('contributor', ADA, kats, { ownerSubject: ADA }, false)
    ).toMatch(/hand out work/);
    expect(
      deliverableChangeRefusal('contributor', KAT, kats, { ownerSubject: ADA }, false)
    ).toMatch(/hand out work/);
    expect(
      deliverableChangeRefusal('contributor', ADA, nobodys, { ownerSubject: KAT }, false)
    ).toMatch(/hand out work/);
    expect(
      deliverableChangeRefusal('contributor', KAT, kats, { ownerSubject: null }, false)
    ).toMatch(/hand out work/);
  });

  it('a contributor does not rename or re-date even their own', () => {
    expect(deliverableChangeRefusal('contributor', KAT, kats, { name: 'x' }, false)).toMatch(
      /names/
    );
    expect(
      deliverableChangeRefusal('contributor', KAT, kats, { dueDate: '2027-01-01' }, false)
    ).toMatch(/dates/);
  });

  it('done is a sign-off: only whoever signs work off makes a deliverable done', () => {
    const handedIn = { ownerSubject: KAT, status: 'in_review' };
    expect(
      deliverableChangeRefusal('contributor', KAT, handedIn, { status: 'done' }, false)
    ).toMatch(/signed off/);
    expect(deliverableChangeRefusal('manager', ADA, handedIn, { status: 'done' }, false)).toMatch(
      /signed off/
    );
    expect(
      deliverableChangeRefusal('product_owner', ADA, handedIn, { status: 'done' }, true)
    ).toBeNull();
    expect(deliverableChangeRefusal('manager', ADA, handedIn, { status: 'done' }, true)).toBeNull();
  });

  it('a signed-off deliverable is opened again only by whoever signs work off', () => {
    const done = { ownerSubject: KAT, status: 'done' };
    expect(
      deliverableChangeRefusal('contributor', KAT, done, { status: 'in_progress' }, false)
    ).toMatch(/open it again/);
    expect(
      deliverableChangeRefusal('manager', ADA, done, { status: 'in_progress' }, false)
    ).toMatch(/open it again/);
    expect(
      deliverableChangeRefusal('product_owner', ADA, done, { status: 'in_progress' }, true)
    ).toBeNull();
    expect(
      deliverableChangeRefusal('manager', ADA, done, { name: 'x', status: 'done' }, false)
    ).toBeNull();
  });

  it('what done looks like is ticked by its owner and whoever changes the plan', () => {
    expect(deliverableChangeRefusal('contributor', KAT, kats, { doneWhen: [] }, false)).toBeNull();
    expect(deliverableChangeRefusal('contributor', ADA, kats, { doneWhen: [] }, false)).toMatch(
      /someone else/
    );
    expect(deliverableChangeRefusal('manager', ADA, kats, { doneWhen: [] }, false)).toBeNull();
  });

  it('a stakeholder changes nothing', () => {
    expect(
      deliverableChangeRefusal('stakeholder', ADA, nobodys, { ownerSubject: ADA }, false)
    ).toMatch(/Stakeholders/);
  });
});

describe('changing who is on a project', () => {
  const members = [
    { subject: ADA, role: 'manager' },
    { subject: KAT, role: 'contributor' },
    { subject: 'alan', role: 'stakeholder' },
  ] satisfies { subject: string; role: ProjectRole }[];

  it('the project manager adds a person, changes a role and takes a person off', () => {
    expect(memberChangeRefusal(members, ADA, 'grace', 'product_owner')).toBeNull();
    expect(memberChangeRefusal(members, ADA, KAT, 'product_owner')).toBeNull();
    expect(memberChangeRefusal(members, ADA, KAT, null)).toBeNull();
  });

  it('nobody else does, the product owner included', () => {
    const withOwner = [...members, { subject: 'grace', role: 'product_owner' as const }];
    expect(memberChangeRefusal(withOwner, 'grace', 'hedy', 'contributor')).toMatch(/Only the/);
    expect(memberChangeRefusal(members, KAT, 'alan', null)).toMatch(/Only the/);
    expect(memberChangeRefusal(members, KAT, KAT, 'manager')).toMatch(/Only the/);
  });

  it('anyone may leave', () => {
    expect(memberChangeRefusal(members, KAT, KAT, null)).toBeNull();
    expect(memberChangeRefusal(members, 'alan', 'alan', null)).toBeNull();
  });

  it('the only project manager cannot leave or step down', () => {
    expect(memberChangeRefusal(members, ADA, ADA, null)).toMatch(/needs a project manager/);
    expect(memberChangeRefusal(members, ADA, ADA, 'contributor')).toMatch(
      /needs a project manager/
    );
  });

  it('one of two project managers can', () => {
    const two = [...members, { subject: 'grace', role: 'manager' as const }];
    expect(memberChangeRefusal(two, ADA, ADA, null)).toBeNull();
    expect(memberChangeRefusal(two, 'grace', ADA, 'contributor')).toBeNull();
  });

  it('someone not on the project changes nothing, and nobody is taken off twice', () => {
    expect(memberChangeRefusal(members, 'mallory', 'mallory', 'manager')).toMatch(/not on this/);
    expect(memberChangeRefusal(members, ADA, 'grace', null)).toMatch(/not on this project/);
  });
});
