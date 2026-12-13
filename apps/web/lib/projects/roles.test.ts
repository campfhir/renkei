import { deliverableChangeRefusal, memberChangeRefusal, type ProjectRole } from './roles';

const ADA = 'ada';
const KAT = 'kat';

describe('changing a deliverable', () => {
  const kats = { ownerSubject: KAT };
  const nobodys = { ownerSubject: null };

  it('the project manager and the product owner change anything about any of them', () => {
    for (const role of ['manager', 'product_owner'] satisfies ProjectRole[]) {
      expect(
        deliverableChangeRefusal(role, ADA, kats, {
          name: 'x',
          ownerSubject: ADA,
          status: 'done',
          dueDate: null,
        })
      ).toBeNull();
    }
  });

  it('a contributor moves their own along', () => {
    expect(deliverableChangeRefusal('contributor', KAT, kats, { status: 'in_review' })).toBeNull();
  });

  it("a contributor does not move someone else's, or one nobody has", () => {
    expect(deliverableChangeRefusal('contributor', ADA, kats, { status: 'done' })).toMatch(
      /someone else/
    );
    expect(deliverableChangeRefusal('contributor', ADA, nobodys, { status: 'done' })).toMatch(
      /someone else/
    );
  });

  it('a contributor takes one nobody has, and may start it in the same breath', () => {
    expect(deliverableChangeRefusal('contributor', ADA, nobodys, { ownerSubject: ADA })).toBeNull();
    expect(
      deliverableChangeRefusal('contributor', ADA, nobodys, {
        ownerSubject: ADA,
        status: 'in_progress',
      })
    ).toBeNull();
  });

  it('a contributor does not take one from someone, hand theirs on, or give one away', () => {
    expect(deliverableChangeRefusal('contributor', ADA, kats, { ownerSubject: ADA })).toMatch(
      /hand out work/
    );
    expect(deliverableChangeRefusal('contributor', KAT, kats, { ownerSubject: ADA })).toMatch(
      /hand out work/
    );
    expect(deliverableChangeRefusal('contributor', ADA, nobodys, { ownerSubject: KAT })).toMatch(
      /hand out work/
    );
    expect(deliverableChangeRefusal('contributor', KAT, kats, { ownerSubject: null })).toMatch(
      /hand out work/
    );
  });

  it('a contributor does not rename or re-date even their own', () => {
    expect(deliverableChangeRefusal('contributor', KAT, kats, { name: 'x' })).toMatch(/names/);
    expect(deliverableChangeRefusal('contributor', KAT, kats, { dueDate: '2027-01-01' })).toMatch(
      /dates/
    );
  });

  it('a stakeholder changes nothing', () => {
    expect(deliverableChangeRefusal('stakeholder', ADA, nobodys, { ownerSubject: ADA })).toMatch(
      /Stakeholders/
    );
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
