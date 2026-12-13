import type { DeliverableView, ProjectView } from '@/lib/projects/plan';
import type { ProjectRole } from '@/lib/projects/roles';
import {
  calls,
  deliverableOffers,
  formCall,
  initScreen,
  memberOffers,
  membersByRole,
  memberSuggestions,
  offers,
  ownerOptions,
  roleOptions,
  screenReducer,
  tabOf,
  type ScreenAction,
} from './project-screen.model';

const ADA = 'ada';
const KAT = 'kat';

const checklist: DeliverableView = {
  id: 'd2',
  name: 'Security checklist',
  ownerSubject: null,
  status: 'not_started',
  dueDate: '2026-12-18',
};
const flow: DeliverableView = {
  id: 'd1',
  name: 'Onboarding flow design',
  ownerSubject: KAT,
  status: 'in_progress',
  dueDate: null,
};

function portal(myRole: ProjectRole = 'manager'): ProjectView {
  return {
    id: 'p1',
    name: 'Client onboarding portal',
    goal: 'One place for new clients.',
    targetDate: '2027-03-12',
    myRole,
    members: [
      { subject: ADA, name: 'Ada Lovelace', role: 'manager', note: null },
      { subject: 'grace', name: 'Grace Hopper', role: 'product_owner', note: null },
      { subject: KAT, name: 'Katherine Johnson', role: 'contributor', note: 'Design' },
      { subject: 'alan', name: 'Alan Turing', role: 'stakeholder', note: 'Sponsor' },
    ],
    milestones: [
      {
        id: 'm1',
        name: 'Design signed off',
        dueDate: '2026-12-18',
        doneOn: null,
        deliverables: [flow, checklist],
      },
    ],
  };
}

const HEDY = { subject: 'hedy', email: 'hedy@example.com', displayName: 'Hedy Lamarr' };
const GRACE = { subject: 'grace', email: 'grace@example.com', displayName: 'Grace Hopper' };

const screen = (me = ADA, role: ProjectRole = 'manager', ...actions: ScreenAction[]) =>
  actions.reduce(screenReducer, initScreen({ project: portal(role), me }));

describe('the tabs', () => {
  it('an address with no tab, or one that is not a tab, opens Overview', () => {
    expect(tabOf(undefined)).toBe('overview');
    expect(tabOf('charter')).toBe('overview');
    expect(tabOf('people')).toBe('people');
  });
});

describe('what each role is offered', () => {
  it('the project manager changes the plan and the people', () => {
    expect(offers(portal('manager'))).toEqual({ plan: true, people: true });
  });

  it('the product owner changes the plan, not the people', () => {
    expect(offers(portal('product_owner'))).toEqual({ plan: true, people: false });
  });

  it('a contributor and a stakeholder change neither', () => {
    expect(offers(portal('contributor'))).toEqual({ plan: false, people: false });
    expect(offers(portal('stakeholder'))).toEqual({ plan: false, people: false });
  });

  it("a contributor moves their own deliverable along, and no one else's", () => {
    expect(deliverableOffers(portal('contributor'), KAT, flow).status).toBe(true);
    expect(deliverableOffers(portal('contributor'), 'hedy', flow).status).toBe(false);
  });

  it('a contributor is offered a deliverable nobody has; a stakeholder is not', () => {
    expect(deliverableOffers(portal('contributor'), KAT, checklist)).toEqual({
      status: false,
      take: true,
    });
    expect(deliverableOffers(portal('stakeholder'), 'alan', checklist)).toEqual({
      status: false,
      take: false,
    });
  });

  it("nobody is offered a deliverable that is already someone's", () => {
    expect(deliverableOffers(portal('manager'), ADA, flow).take).toBe(false);
  });

  it('work can be given to everyone but a stakeholder', () => {
    expect(ownerOptions(portal()).map((member) => member.subject)).toEqual([ADA, 'grace', KAT]);
  });
});

describe('the people', () => {
  it('are shown role by role, the roles in their order', () => {
    expect(
      membersByRole(portal()).map((group) => [group.role, group.members.map((m) => m.subject)])
    ).toEqual([
      ['manager', [ADA]],
      ['product_owner', ['grace']],
      ['contributor', [KAT]],
      ['stakeholder', ['alan']],
    ]);
  });

  it('the project manager may change or remove anyone else', () => {
    const kat = portal().members[2];
    expect(memberOffers(portal(), ADA, kat)).toEqual({ change: true, remove: 'Remove' });
  });

  it('the only project manager is offered no way out, and no other role', () => {
    const ada = portal().members[0];
    expect(memberOffers(portal(), ADA, ada).remove).toBeNull();
    expect(roleOptions(portal(), ADA, ADA)).toEqual(['manager']);
    expect(roleOptions(portal(), ADA, KAT)).toHaveLength(4);
  });

  it('anyone else may leave, and may not touch the others', () => {
    const project = portal('contributor');
    expect(memberOffers(project, KAT, project.members[2])).toEqual({
      change: false,
      remove: 'Leave',
    });
    expect(memberOffers(project, KAT, project.members[3])).toEqual({ change: false, remove: null });
  });

  it('a search suggests people who are not on the project yet', () => {
    const state = screen(
      ADA,
      'manager',
      { type: 'peopleLoaded', people: [HEDY, GRACE] },
      {
        type: 'opened',
        form: { kind: 'person', query: '', chosen: null, role: 'contributor', note: '' },
      },
      { type: 'fieldChanged', field: 'query', value: 'h' }
    );
    expect(memberSuggestions(state)).toEqual([HEDY]);
  });
});

describe('a form', () => {
  const addMilestone: ScreenAction = {
    type: 'opened',
    form: { kind: 'milestone', name: '', dueDate: '' },
  };

  it('is not sent without a name', () => {
    expect(formCall(screen(ADA, 'manager', addMilestone))).toBeNull();
  });

  it('a new milestone sends its name and its day', () => {
    const state = screen(
      ADA,
      'manager',
      addMilestone,
      { type: 'fieldChanged', field: 'name', value: ' Pilot with two clients ' },
      { type: 'fieldChanged', field: 'dueDate', value: '2027-02-05' }
    );
    expect(formCall(state)).toEqual({
      method: 'POST',
      url: '/api/projects/p1/milestones',
      body: { name: 'Pilot with two clients', dueDate: '2027-02-05' },
    });
  });

  it("a new deliverable goes under its milestone, nobody's unless someone is chosen", () => {
    const state = screen(
      ADA,
      'manager',
      {
        type: 'opened',
        form: { kind: 'deliverable', milestoneId: 'm1', name: '', ownerSubject: '', dueDate: '' },
      },
      { type: 'fieldChanged', field: 'name', value: 'Welcome emails' }
    );
    expect(formCall(state)?.body).toEqual({
      milestoneId: 'm1',
      name: 'Welcome emails',
      ownerSubject: null,
      dueDate: null,
    });
    const owned = screenReducer(state, { type: 'fieldChanged', field: 'ownerSubject', value: KAT });
    expect(formCall(owned)?.body).toMatchObject({ ownerSubject: KAT });
  });

  it('an edited deliverable sends its name, whose it is and its day', () => {
    const state = screen(
      ADA,
      'manager',
      {
        type: 'opened',
        form: {
          kind: 'editDeliverable',
          id: 'd2',
          name: 'Security checklist',
          ownerSubject: '',
          dueDate: '2026-12-18',
        },
      },
      { type: 'fieldChanged', field: 'ownerSubject', value: KAT },
      { type: 'fieldChanged', field: 'dueDate', value: '' }
    );
    expect(formCall(state)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/deliverables/d2',
      body: { name: 'Security checklist', ownerSubject: KAT, dueDate: null },
    });
  });

  it('adding a person waits for one to be chosen, then sends them with their role', () => {
    const open = screen(ADA, 'manager', {
      type: 'opened',
      form: { kind: 'person', query: 'he', chosen: null, role: 'contributor', note: '' },
    });
    expect(formCall(open)).toBeNull();
    const chosen = [
      { type: 'personChosen', person: HEDY },
      { type: 'roleChanged', role: 'stakeholder' },
      { type: 'fieldChanged', field: 'note', value: ' Training ' },
    ] satisfies ScreenAction[];
    expect(formCall(chosen.reduce(screenReducer, open))).toEqual({
      method: 'PUT',
      url: '/api/projects/p1/members',
      body: { subject: 'hedy', role: 'stakeholder', note: 'Training' },
    });
  });

  it("the project's details send its name, goal and day, an emptied one as none", () => {
    const state = screen(ADA, 'manager', {
      type: 'opened',
      form: { kind: 'project', name: 'Portal', goal: ' ', targetDate: '' },
    });
    expect(formCall(state)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1',
      body: { name: 'Portal', goal: null, targetDate: null },
    });
  });

  it('a field the open form does not have is ignored', () => {
    const state = screen(ADA, 'manager', addMilestone, {
      type: 'fieldChanged',
      field: 'query',
      value: 'x',
    });
    expect(state.form).toEqual({ kind: 'milestone', name: '', dueDate: '' });
  });

  it('is not sent twice while the first is out', () => {
    const state = screen(
      ADA,
      'manager',
      addMilestone,
      { type: 'fieldChanged', field: 'name', value: 'Launch' },
      { type: 'sent' }
    );
    expect(formCall(state)).toBeNull();
  });

  it('a refused change keeps the form open with what was typed, and says why', () => {
    const state = screen(
      ADA,
      'manager',
      addMilestone,
      { type: 'fieldChanged', field: 'name', value: 'Launch' },
      { type: 'sent' },
      { type: 'failed', error: 'Only the project manager and product owner change the plan.' }
    );
    expect(state.form).toMatchObject({ kind: 'milestone', name: 'Launch' });
    expect(state.error).toMatch(/change the plan/);
    expect(formCall(state)).not.toBeNull();
  });

  it('a change that was made closes the form and shows the project as it is now', () => {
    const now = { ...portal(), name: 'Client portal' };
    const state = screen(
      ADA,
      'manager',
      addMilestone,
      { type: 'sent' },
      { type: 'saved', project: now }
    );
    expect(state).toMatchObject({ form: null, busy: false, error: null });
    expect(state.project.name).toBe('Client portal');
  });

  it('closing a form drops what it was refused for', () => {
    const state = screen(
      ADA,
      'manager',
      addMilestone,
      { type: 'failed', error: 'no' },
      { type: 'closed' }
    );
    expect(state).toMatchObject({ form: null, error: null });
  });
});

describe('taking a person off', () => {
  it('asks first, then names them', () => {
    const state = screen(ADA, 'manager', {
      type: 'opened',
      form: { kind: 'removePerson', subject: KAT, name: 'Katherine Johnson' },
    });
    expect(formCall(state)).toEqual({
      method: 'DELETE',
      url: '/api/projects/p1/members',
      body: { subject: KAT },
    });
  });
});

describe('a press with no form', () => {
  const to = calls('p1');

  it('moving a deliverable along sends only what changed', () => {
    expect(to.deliverable('d1', { status: 'in_review' })).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/deliverables/d1',
      body: { status: 'in_review' },
    });
  });

  it('marking a milestone done, and opening it again', () => {
    expect(to.milestoneDone('m1', true).body).toEqual({ done: true });
    expect(to.milestoneDone('m1', false).body).toEqual({ done: false });
  });
});
