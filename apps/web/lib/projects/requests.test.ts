import {
  readDeliverable,
  readDeliverableChange,
  readMember,
  readMilestoneChange,
  readNewProject,
  readProjectChange,
} from './requests';

const valueOf = <T>(read: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!read.ok) throw new Error(read.error);
  return read.value;
};
const errorOf = (read: { ok: boolean; error?: string }): string | undefined => read.error;

describe('a new project', () => {
  it('needs a name and nothing else', () => {
    expect(errorOf(readNewProject({ name: '  ' }))).toBe('Give the project a name.');
    expect(valueOf(readNewProject({ name: ' Portal ' }))).toEqual({
      name: 'Portal',
      goal: null,
      targetDate: null,
      members: [],
      milestones: [],
    });
  });

  it('carries its goal, its date, its people and its first plan', () => {
    expect(
      valueOf(
        readNewProject({
          name: 'Portal',
          goal: 'One place for new clients',
          targetDate: '2027-03-12',
          members: [{ subject: 'grace', role: 'product_owner', note: ' Signs off ' }],
          milestones: [
            { name: 'Charter approved', dueDate: '2026-11-20', deliverables: ['Charter', ' '] },
            { name: 'Launch' },
          ],
        })
      )
    ).toEqual({
      name: 'Portal',
      goal: 'One place for new clients',
      targetDate: '2027-03-12',
      members: [{ subject: 'grace', role: 'product_owner', note: 'Signs off' }],
      milestones: [
        { name: 'Charter approved', dueDate: '2026-11-20', deliverables: ['Charter'] },
        { name: 'Launch', dueDate: null, deliverables: [] },
      ],
    });
  });

  it('leaves out a milestone with no name', () => {
    expect(
      valueOf(readNewProject({ name: 'p', milestones: [{ name: '' }, { name: 'Launch' }] }))
        .milestones
    ).toHaveLength(1);
  });

  it('has a person once, in the role given last', () => {
    expect(
      valueOf(
        readNewProject({
          name: 'p',
          members: [
            { subject: 'kat', role: 'stakeholder' },
            { subject: 'kat', role: 'contributor' },
          ],
        })
      ).members
    ).toEqual([{ subject: 'kat', role: 'contributor', note: null }]);
  });

  it('refuses a date that is not a day and a role that is not one', () => {
    expect(errorOf(readNewProject({ name: 'p', targetDate: 'March' }))).toMatch(/as a day/);
    expect(
      errorOf(readNewProject({ name: 'p', milestones: [{ name: 'm', dueDate: '2027-02-30' }] }))
    ).toMatch(/as a day/);
    expect(
      errorOf(readNewProject({ name: 'p', members: [{ subject: 'kat', role: 'boss' }] }))
    ).toBe('Choose a role for them.');
  });
});

describe('a member', () => {
  it('is a person and one of the four roles', () => {
    expect(valueOf(readMember({ subject: 'kat', role: 'contributor' }))).toEqual({
      subject: 'kat',
      role: 'contributor',
      note: null,
    });
    expect(errorOf(readMember({ role: 'contributor' }))).toBe('Say who to add.');
  });
});

describe('a change', () => {
  it('holds only what was sent', () => {
    expect(valueOf(readProjectChange({ goal: '' }))).toEqual({ goal: null });
    expect(valueOf(readMilestoneChange({ done: true }))).toEqual({ done: true });
    expect(valueOf(readDeliverableChange({ status: 'in_review' }))).toEqual({
      status: 'in_review',
    });
  });

  it('clears a date or an owner with null', () => {
    expect(valueOf(readMilestoneChange({ dueDate: null }))).toEqual({ dueDate: null });
    expect(valueOf(readDeliverableChange({ ownerSubject: null, dueDate: '' }))).toEqual({
      ownerSubject: null,
      dueDate: null,
    });
  });

  it('is refused when it is empty, empties a name, or names no status', () => {
    expect(errorOf(readProjectChange({}))).toBe('Nothing to change.');
    expect(errorOf(readMilestoneChange({ name: ' ' }))).toBe('The name cannot be empty.');
    expect(errorOf(readDeliverableChange({ status: 'finished' }))).toBe('That is not a status.');
  });
});

describe('a new deliverable', () => {
  it("names its milestone, and is nobody's unless it says whose", () => {
    expect(valueOf(readDeliverable({ milestoneId: 'm1', name: 'Welcome emails' }))).toEqual({
      milestoneId: 'm1',
      name: 'Welcome emails',
      ownerSubject: null,
      dueDate: null,
    });
    expect(errorOf(readDeliverable({ name: 'x' }))).toMatch(/which milestone/);
  });
});
