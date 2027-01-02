import { NOT_HANDED_IN, type DeliverableView, type ProjectView } from '@/lib/projects/plan';
import type { ProjectRole } from '@/lib/projects/roles';
import type { CharterView } from '@/lib/projects/charter';
import {
  ASKED,
  allowsOf,
  approvalLine,
  asksForMore,
  asOffered,
  closingOffers,
  bringable,
  calls,
  charterForm,
  charterOffers,
  deliverableOffers,
  doneWhenFrom,
  findDeliverable,
  formCall,
  helperOffers,
  roleChoices,
  initScreen,
  leadOffers,
  mayBringBot,
  mayRemoveBot,
  memberOffers,
  membersByRole,
  pickableMembers,
  pickableNewcomers,
  movesAt,
  offers,
  ownerOptions,
  roleOptions,
  screenReducer,
  statusPick,
  tabOf,
  tabsFor,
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
  ...NOT_HANDED_IN,
};
const flow: DeliverableView = {
  id: 'd1',
  name: 'Onboarding flow design',
  ownerSubject: KAT,
  status: 'in_progress',
  dueDate: null,
  ...NOT_HANDED_IN,
};

function portal(myRole: ProjectRole = 'manager'): ProjectView {
  return {
    id: 'p1',
    name: 'Client onboarding portal',
    goal: 'One place for new clients.',
    targetDate: '2027-03-12',
    myRole,
    members: [
      {
        subject: ADA,
        name: 'Ada Lovelace',
        role: 'manager',
        note: null,
        sponsor: false,
        botsLead: false,
      },
      {
        subject: 'grace',
        name: 'Grace Hopper',
        role: 'product_owner',
        note: null,
        sponsor: false,
        botsLead: false,
      },
      {
        subject: KAT,
        name: 'Katherine Johnson',
        role: 'contributor',
        note: 'Design',
        sponsor: false,
        botsLead: false,
      },
      {
        subject: 'alan',
        name: 'Alan Turing',
        role: 'stakeholder',
        note: 'Sponsor',
        sponsor: true,
        botsLead: false,
      },
    ],
    bots: [],
    milestones: [
      {
        id: 'm1',
        name: 'Design signed off',
        dueDate: '2026-12-18',
        doneOn: null,
        color: null,
        deliverables: [flow, checklist],
      },
    ],
    sponsors: ['alan'],
    charterApproval: 'any',
    charters: [],
    requests: [],
    updates: [],
    files: [],
    folder: null,
    risks: [],
    faqs: [],
    decisions: [],
    decisionRule: 'majority',
    stakeholdersVote: true,
    isPublic: false,
    startedOn: '2026-12-01',
    closed: null,
    locked: null,
  };
}

const HEDY = { subject: 'hedy', email: 'hedy@example.com', displayName: 'Hedy Lamarr' };
const GRACE = { subject: 'grace', email: 'grace@example.com', displayName: 'Grace Hopper' };

const screen = (me = ADA, role: ProjectRole = 'manager', ...actions: ScreenAction[]) =>
  actions.reduce(screenReducer, initScreen({ project: portal(role), me }));

describe('the tabs', () => {
  it('an address with no tab, or one that is not a tab, opens Overview', () => {
    expect(tabOf(undefined)).toBe('overview');
    expect(tabOf('portfolio')).toBe('overview');
    expect(tabOf('updates')).toBe('updates');
    expect(tabOf('charter')).toBe('charter');
    expect(tabOf('people')).toBe('people');
  });

  it('the old addresses of Ask and Requests open Chat and Asks', () => {
    expect(tabOf('ask')).toBe('chat');
    expect(tabOf('requests')).toBe('asks');
  });

  it('someone who may not use chat has no Chat tab, whatever their role', () => {
    const ids = tabsFor({ myRole: 'contributor' }, false).map((tab) => tab.id);
    expect(ids).not.toContain('chat');
    expect(ids).toContain('asks');
    expect(tabsFor({ myRole: 'contributor' }, true).map((tab) => tab.id)).toContain('chat');
  });

  it('a follower has no Risks, Charter or Files; everyone else has every tab', () => {
    const ids = (role: ProjectRole) => tabsFor({ myRole: role }).map((tab) => tab.id);
    expect(ids('follower')).toEqual([
      'overview',
      'plan',
      'people',
      'chat',
      'asks',
      'decisions',
      'updates',
    ]);
    expect(ids('stakeholder')).toHaveLength(10);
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
    expect(deliverableOffers(portal('contributor'), KAT, flow).statuses).toEqual([
      'not_started',
      'in_progress',
      'blocked',
      'in_review',
    ]);
    expect(deliverableOffers(portal('contributor'), 'hedy', flow).statuses).toEqual([]);
  });

  it('a contributor is offered a deliverable nobody has; a stakeholder is not', () => {
    expect(deliverableOffers(portal('contributor'), KAT, checklist)).toMatchObject({
      statuses: [],
      take: true,
    });
    expect(deliverableOffers(portal('stakeholder'), 'alan', checklist)).toEqual({
      statuses: [],
      take: false,
      handIn: false,
      review: false,
      doneWhen: false,
      block: false,
      unblock: false,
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
      ['follower', []],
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
    expect(roleOptions(portal(), ADA, KAT)).toHaveLength(5);
  });

  it('anyone else may leave, and may not touch the others', () => {
    const project = portal('contributor');
    expect(memberOffers(project, KAT, project.members[2])).toEqual({
      change: false,
      remove: 'Leave',
    });
    expect(memberOffers(project, KAT, project.members[3])).toEqual({ change: false, remove: null });
  });

  it('the people offered are those not on the project yet', () => {
    const state = screen(
      ADA,
      'manager',
      { type: 'peopleLoaded', people: [HEDY, GRACE] },
      {
        type: 'opened',
        form: { kind: 'person', chosen: null, role: 'contributor', note: '' },
      }
    );
    expect(pickableNewcomers(state)).toEqual([HEDY]);
    // Someone already on it cannot be chosen again.
    const again = screenReducer(state, { type: 'personChosen', subject: 'grace' });
    expect(formCall(again)).toBeNull();
  });

  it('people on the project are listed by name with their role', () => {
    expect(pickableMembers(portal().members)[0]).toEqual({
      subject: ADA,
      displayName: 'Ada Lovelace',
      email: null,
      note: 'Project manager',
    });
  });

  it('someone deactivated stays on the project and is offered for nothing new', () => {
    const members = portal().members.map((member, index) =>
      index === 0 ? { ...member, inactive: true } : member
    );
    expect(pickableMembers(members).map((person) => person.subject)).not.toContain(ADA);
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
        form: {
          kind: 'deliverable',
          milestoneId: 'm1',
          name: '',
          ownerSubject: '',
          dueDate: '',
          startDate: '',
        },
      },
      { type: 'fieldChanged', field: 'name', value: 'Welcome emails' }
    );
    expect(formCall(state)?.body).toEqual({
      milestoneId: 'm1',
      name: 'Welcome emails',
      ownerSubject: null,
      dueDate: null,
      startDate: null,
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
          milestoneId: 'm1',
          name: 'Security checklist',
          ownerSubject: '',
          dueDate: '2026-12-18',
          startDate: '',
        },
      },
      { type: 'fieldChanged', field: 'ownerSubject', value: KAT },
      { type: 'fieldChanged', field: 'dueDate', value: '' },
      { type: 'fieldChanged', field: 'startDate', value: '2026-12-07' }
    );
    expect(formCall(state)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/deliverables/d2',
      body: {
        name: 'Security checklist',
        ownerSubject: KAT,
        dueDate: null,
        startDate: '2026-12-07',
      },
    });
  });

  it('assigning a deliverable waits for someone to be chosen, then sends only whose it is', () => {
    const state = screen(ADA, 'manager', {
      type: 'opened',
      form: { kind: 'assign', id: 'd2', name: 'Security checklist', ownerSubject: '' },
    });
    expect(formCall(state)).toBeNull();
    const chosen = screenReducer(state, {
      type: 'fieldChanged',
      field: 'ownerSubject',
      value: KAT,
    });
    expect(formCall(chosen)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/deliverables/d2',
      body: { ownerSubject: KAT },
    });
  });

  it('a role beyond what a person may hold is locked, and Save asks an administrator instead', () => {
    const open = [
      { type: 'peopleLoaded', people: [HEDY] },
      { type: 'opened', form: { kind: 'person', chosen: null, role: 'contributor', note: '' } },
      { type: 'personChosen', subject: 'hedy' },
    ] satisfies ScreenAction[];
    const unknown = screen(ADA, 'manager', ...open);
    // Until the ceiling is known nothing is locked: the server has the last word.
    expect(roleChoices(unknown).every((choice) => !choice.locked)).toBe(true);
    expect(asksForMore(unknown)).toBe(false);

    const known = screenReducer(unknown, {
      type: 'ceilingLoaded',
      subject: 'hedy',
      allows: ['stakeholder', 'follower'],
    });
    expect(
      roleChoices(known)
        .filter((choice) => choice.locked)
        .map((choice) => choice.role)
    ).toEqual(['manager', 'product_owner', 'contributor']);
    expect(asksForMore(known)).toBe(true);
    expect(formCall(known)).toEqual({
      method: 'POST',
      url: '/api/projects/p1/access-requests',
      body: { subject: 'hedy', role: 'contributor' },
      done: ASKED,
    });
    const within = screenReducer(known, { type: 'roleChanged', role: 'stakeholder' });
    expect(asksForMore(within)).toBe(false);
    expect(formCall(within)).toMatchObject({ method: 'PUT', url: '/api/projects/p1/members' });
  });

  it('someone on the project carries their own ceiling, and an ask that went says so', () => {
    const project = portal();
    const kat = project.members.find((member) => member.subject === KAT)!;
    const state = screenReducer(
      initScreen({
        project: {
          ...project,
          members: project.members.map((member) =>
            member.subject === KAT ? { ...member, allows: ['contributor', 'follower'] } : member
          ),
        },
        me: ADA,
      }),
      {
        type: 'opened',
        form: { kind: 'editPerson', subject: KAT, name: kat.name, role: 'product_owner', note: '' },
      }
    );
    expect(allowsOf(state, KAT)).toEqual(['contributor', 'follower']);
    expect(formCall(state)).toMatchObject({ url: '/api/projects/p1/access-requests' });
    const sent = screenReducer(state, { type: 'saved', project: state.project, notice: ASKED });
    expect(sent.form).toBeNull();
    expect(sent.notice).toBe(ASKED);
    expect(
      screenReducer(sent, { type: 'opened', form: { kind: 'deleteProject' } }).notice
    ).toBeNull();
  });

  it('adding a person waits for one to be chosen, then sends them with their role', () => {
    const open = screen(
      ADA,
      'manager',
      { type: 'peopleLoaded', people: [HEDY] },
      {
        type: 'opened',
        form: { kind: 'person', chosen: null, role: 'contributor', note: '' },
      }
    );
    expect(formCall(open)).toBeNull();
    const chosen = [
      { type: 'personChosen', subject: 'hedy' },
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
      field: 'note',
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

// ——— sign-off ———

describe('handing in and signing off', () => {
  const handedIn: DeliverableView = { ...flow, status: 'in_review' };
  const withWork = (myRole: ProjectRole, work: DeliverableView): ProjectView => {
    const project = portal(myRole);
    return {
      ...project,
      milestones: project.milestones.map((step) => ({ ...step, deliverables: [work] })),
    };
  };

  it('its owner is offered handing it in, and never Done', () => {
    const mine = deliverableOffers(portal('contributor'), KAT, flow);
    expect(mine.handIn).toBe(true);
    expect(mine.statuses).not.toContain('done');
    expect(mine.review).toBe(false);
  });

  it('once handed in, the product owner is offered signing off or sending back', () => {
    const project = withWork('product_owner', handedIn);
    expect(deliverableOffers(project, 'grace', handedIn)).toMatchObject({
      review: true,
      handIn: false,
    });
    expect(deliverableOffers(project, 'grace', handedIn).statuses).toContain('done');
  });

  it('the project manager does not sign off while there is a product owner', () => {
    const project = withWork('manager', handedIn);
    expect(deliverableOffers(project, ADA, handedIn).review).toBe(false);
    expect(deliverableOffers(project, ADA, handedIn).statuses).not.toContain('done');
  });

  it('with no product owner, the project manager signs off', () => {
    const project = withWork('manager', handedIn);
    const lone = {
      ...project,
      members: project.members.filter((member) => member.role !== 'product_owner'),
    };
    expect(deliverableOffers(lone, ADA, handedIn).review).toBe(true);
  });

  it('sending back needs a note, and sends it', () => {
    const state = (note: string) => ({
      ...initScreen({ project: withWork('product_owner', handedIn), me: 'grace' }),
      form: { kind: 'sendBack' as const, id: 'd1', name: handedIn.name, note },
    });
    expect(formCall(state('  '))).toBeNull();
    expect(formCall(state(' Email 4 mentions billing '))).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/deliverables/d1',
      body: { sendBack: 'Email 4 mentions billing' },
    });
  });

  it('rewriting what done looks like keeps the tick on a line that stayed', () => {
    expect(
      doneWhenFrom('Five emails\n\n New line ', [
        { text: 'Five emails', met: true },
        { text: 'Gone', met: true },
      ])
    ).toEqual([
      { text: 'Five emails', met: true },
      { text: 'New line', met: false },
    ]);
  });
});

// ——— the charter ———

describe('the charter', () => {
  const version = (over: Partial<CharterView>): CharterView => ({
    id: 'c1',
    version: 1,
    status: 'draft',
    text: { why: 'Because.', done: [], inScope: [], outOfScope: [], decides: [], risks: [] },
    summary: null,
    authorSubject: ADA,
    createdAt: '2026-11-12T10:00:00.000Z',
    sentAt: null,
    decidedBy: null,
    decidedAt: null,
    note: null,
    approvedBy: [],
    override: false,
    ...over,
  });
  const chartered = (myRole: ProjectRole, charters: CharterView[]): ProjectView => ({
    ...portal(myRole),
    charters,
  });

  it('the first is offered to whoever changes the plan, as "Write the charter"', () => {
    expect(charterOffers(chartered('manager', []), ADA).write).toBe('Write the charter');
    expect(charterOffers(chartered('contributor', []), KAT).write).toBeNull();
  });

  it('once one is in force, anyone on the project is offered "Suggest a change"', () => {
    const inForce = [version({ status: 'approved' })];
    expect(charterOffers(chartered('contributor', inForce), KAT).write).toBe('Suggest a change');
    expect(charterOffers(chartered('stakeholder', inForce), 'alan').write).toBe('Suggest a change');
  });

  it('a draft is sent by its author; only the sponsor is offered the answer', () => {
    const waiting = [version({ status: 'waiting' })];
    expect(charterOffers(chartered('manager', [version({})]), ADA)).toMatchObject({
      edit: true,
      send: true,
      approve: false,
    });
    expect(charterOffers(chartered('manager', waiting), ADA)).toMatchObject({
      edit: false,
      approve: false,
      sendBack: false,
      override: true,
    });
    expect(charterOffers(chartered('stakeholder', waiting), 'alan')).toMatchObject({
      approve: true,
      sendBack: true,
      override: false,
    });
  });

  it('with no sponsor a draft cannot be sent, and says why', () => {
    const project = { ...chartered('manager', [version({})]), sponsors: [] };
    expect(charterOffers(project, ADA)).toMatchObject({ send: false });
    expect(charterOffers(project, ADA).sendRefusal).toMatch(/sponsor/);
  });

  it('only the project manager names the sponsors', () => {
    expect(charterOffers(chartered('manager', []), ADA).sponsors).toBe(true);
    expect(charterOffers(chartered('product_owner', []), 'grace').sponsors).toBe(false);
  });

  it('a waiting charter says who it waits for, and how many it needs', () => {
    const waiting = version({ status: 'waiting' });
    const one = chartered('manager', [waiting]);
    expect(approvalLine(one, waiting)).toBe('Waiting for Alan Turing.');
    const two: ProjectView = { ...one, sponsors: ['alan', 'grace'], charterApproval: 'all' };
    expect(approvalLine(two, waiting)).toBe(
      'Waiting for Alan Turing, Grace Hopper. It needs a yes from all of them.'
    );
    expect(approvalLine(two, { ...waiting, approvedBy: ['grace'] })).toBe(
      'Grace Hopper said yes. It needs all of them; still waiting for Alan Turing.'
    );
    expect(approvalLine({ ...two, charterApproval: 'any' }, waiting)).toMatch(/a yes from one\.$/);
  });

  it('the people chosen become the sponsors, with the rule for how many it takes', () => {
    const actions: ScreenAction[] = [
      { type: 'opened', form: { kind: 'sponsors', chosen: ['alan'], rule: 'any' } },
      { type: 'sponsorsChosen', subjects: ['grace', KAT] },
      { type: 'ruleChanged', rule: 'all' },
    ];
    const state = actions.reduce(
      screenReducer,
      initScreen({ project: chartered('manager', []), me: ADA })
    );
    expect(formCall(state)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1',
      body: { sponsors: ['grace', KAT], charterApproval: 'all' },
    });
  });

  it('approving on the sponsors’ behalf is one confirmed press', () => {
    const state = initScreen({ project: chartered('manager', []), me: ADA });
    expect(formCall({ ...state, form: { kind: 'overrideCharter', id: 'c1' } })).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/charter/c1',
      body: { step: 'override' },
    });
  });

  it('the form opens empty for the first, and from the charter in force for a change', () => {
    expect(charterForm(chartered('manager', []))).toMatchObject({
      id: null,
      changes: false,
      why: '',
    });
    expect(charterForm(chartered('manager', [version({ status: 'approved' })]))).toMatchObject({
      id: null,
      changes: true,
      why: 'Because.',
    });
  });

  it('the form goes on with the open draft', () => {
    const form = charterForm(
      chartered('manager', [
        version({ status: 'approved' }),
        version({ id: 'c2', version: 2, summary: 'Billing out', text: null }),
      ])
    );
    expect(form).toMatchObject({ id: 'c2', summary: 'Billing out', changes: true });
  });

  it('Save sends the text with each list a line an item; an empty charter is not sent', () => {
    const state = initScreen({ project: chartered('manager', []), me: ADA });
    const form = charterForm(state.project);
    expect(formCall({ ...state, form })).toBeNull();
    if (form.kind !== 'charter') throw new Error('not the charter form');
    expect(
      formCall({ ...state, form: { ...form, why: ' Why ', inScope: 'Pages\n\nEmails ' } })
    ).toEqual({
      method: 'POST',
      url: '/api/projects/p1/charter',
      body: {
        text: {
          why: 'Why',
          done: [],
          inScope: ['Pages', 'Emails'],
          outOfScope: [],
          decides: [],
          risks: [],
        },
        summary: null,
      },
    });
  });

  it('a change to a charter in force must say what it changes, and saves over its draft', () => {
    const project = chartered('contributor', [
      version({ status: 'approved' }),
      version({ id: 'c2', version: 2, authorSubject: KAT }),
    ]);
    const state = initScreen({ project, me: KAT });
    const form = charterForm(project);
    expect(formCall({ ...state, form })).toBeNull();
    if (form.kind !== 'charter') throw new Error('not the charter form');
    expect(formCall({ ...state, form: { ...form, summary: 'Billing out' } })).toMatchObject({
      method: 'PATCH',
      url: '/api/projects/p1/charter/c2',
      body: { summary: 'Billing out' },
    });
  });

  it('sending back needs a note; approving and sending are one press each', () => {
    const state = initScreen({ project: chartered('stakeholder', []), me: 'alan' });
    expect(formCall({ ...state, form: { kind: 'returnCharter', id: 'c1', note: '' } })).toBeNull();
    expect(
      formCall({ ...state, form: { kind: 'returnCharter', id: 'c1', note: 'Add risks' } })
    ).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/charter/c1',
      body: { step: 'sendBack', note: 'Add risks' },
    });
    expect(calls('p1').charterStep('c1', 'approve')).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/charter/c1',
      body: { step: 'approve' },
    });
  });
});

describe('bots on the project', () => {
  const writer = {
    agentId: 'writer',
    name: 'Writer',
    description: 'Drafts things',
    broughtBy: KAT,
    focus: 'Emails',
    enabled: true,
  };
  const withBot = (myRole: ProjectRole, helperAgentId: string | null = null): ProjectView => {
    const project = portal(myRole);
    return {
      ...project,
      bots: [writer],
      milestones: project.milestones.map((milestone) => ({
        ...milestone,
        deliverables: milestone.deliverables.map((item) =>
          item.id === flow.id ? { ...item, helperAgentId } : item
        ),
      })),
    };
  };
  const flowOf = (project: ProjectView) => findDeliverable(project, flow.id)?.deliverable ?? flow;

  it('anyone who does work is offered bringing one in; a stakeholder is not', () => {
    expect(mayBringBot(portal('contributor'), KAT)).toBe(true);
    expect(mayBringBot(portal('manager'), ADA)).toBe(true);
    expect(mayBringBot(portal('stakeholder'), 'alan')).toBe(false);
  });

  it('the form lists their bots that are not on the project yet, and sends the one picked', () => {
    const opened = [
      { type: 'opened', form: { kind: 'bot', chosen: '', focus: '' } },
      {
        type: 'botsLoaded',
        bots: [
          { id: 'writer', name: 'Writer', description: null },
          { id: 'reader', name: 'Reader', description: null },
        ],
      },
    ] satisfies ScreenAction[];
    const state = opened.reduce(
      screenReducer,
      initScreen({ project: withBot('contributor'), me: KAT })
    );
    expect(bringable(state).map((bot) => bot.name)).toEqual(['Reader']);
    expect(formCall(state)).toBeNull();
    expect(formCall(screenReducer(state, { type: 'botChosen', agentId: 'reader' }))).toEqual({
      method: 'PUT',
      url: '/api/projects/p1/bots',
      body: { agentId: 'reader', focus: null },
    });
  });

  it('a milestone’s colour is picked and saved, or given back to its turn', () => {
    const open = screenReducer(initScreen({ project: withBot('manager'), me: ADA }), {
      type: 'opened',
      form: { kind: 'milestoneColour', id: 'm1', name: 'Design', color: null },
    });
    const picked = screenReducer(open, { type: 'colourPicked', color: 5 });
    expect(formCall(picked)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/milestones/m1',
      body: { color: 5 },
    });
    expect(formCall(screenReducer(picked, { type: 'colourPicked', color: null }))?.body).toEqual({
      color: null,
    });
  });

  it('a bot is taken off by whoever brought it or the project manager, after a yes', () => {
    expect(mayRemoveBot(withBot('contributor'), KAT, writer)).toBe(true);
    expect(mayRemoveBot(withBot('manager'), ADA, writer)).toBe(true);
    expect(mayRemoveBot(withBot('product_owner'), 'grace', writer)).toBe(false);
    const state = screenReducer(initScreen({ project: withBot('manager'), me: ADA }), {
      type: 'opened',
      form: { kind: 'removeBot', agentId: 'writer', name: 'Writer' },
    });
    expect(formCall(state)).toEqual({
      method: 'DELETE',
      url: '/api/projects/p1/bots',
      body: { agentId: 'writer' },
    });
  });

  it('work is handed to a bot by the person it was given to, from their own bots', () => {
    const mine = withBot('contributor');
    expect(helperOffers(mine, KAT, flowOf(mine)).options).toEqual([writer]);
    const managed = withBot('manager');
    expect(helperOffers(managed, ADA, flowOf(managed)).options).toEqual([]);
    expect(helperOffers(managed, ADA, checklist).options).toEqual([]);
  });

  it('the rule that their bots take the lead is offered to someone with a bot here, and is one press', () => {
    expect(leadOffers(withBot('contributor'), KAT)).toEqual({ offered: true, on: false });
    expect(leadOffers(withBot('manager'), ADA)).toEqual({ offered: false, on: false });
    expect(leadOffers(portal('contributor'), KAT).offered).toBe(false);
    expect(calls('p1').setPublic(true)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1',
      body: { visibility: 'public' },
    });
    expect(calls('p1').setPublic(false).body).toEqual({ visibility: 'private' });
    expect(calls('p1').botsLead(true)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/bots',
      body: { lead: true },
    });
  });

  it('what a bot is there for goes with it when it is brought in', () => {
    const state = screenReducer(
      screenReducer(initScreen({ project: portal('contributor'), me: KAT }), {
        type: 'opened',
        form: { kind: 'bot', chosen: 'reader', focus: '' },
      }),
      { type: 'fieldChanged', field: 'focus', value: ' Research ' }
    );
    expect(formCall(state)).toMatchObject({ body: { agentId: 'reader', focus: 'Research' } });
  });

  it('only the person who brought the bot in is offered asking it', () => {
    const mine = withBot('contributor', 'writer');
    expect(helperOffers(mine, KAT, flowOf(mine))).toMatchObject({
      helper: writer,
      askRefusal: null,
    });
    const managed = withBot('manager', 'writer');
    expect(helperOffers(managed, ADA, flowOf(managed)).askRefusal).toMatch(/brought it in/);
    const none = withBot('contributor');
    expect(helperOffers(none, KAT, flowOf(none))).toMatchObject({ helper: null });
  });
});

describe('moving things in the plan', () => {
  it('the first has nowhere earlier to go, the last nowhere later, an only one nowhere', () => {
    expect(movesAt(0, 3)).toEqual({ earlier: null, later: 1 });
    expect(movesAt(1, 3)).toEqual({ earlier: 0, later: 2 });
    expect(movesAt(2, 3)).toEqual({ earlier: 1, later: null });
    expect(movesAt(0, 1)).toEqual({ earlier: null, later: null });
  });

  it('a step sends the place the thing should now have', () => {
    expect(calls('p1').moveMilestone('m1', 0)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/milestones/m1',
      body: { position: 0 },
    });
    expect(calls('p1').moveDeliverable('d2', 1)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/deliverables/d2',
      body: { position: 1 },
    });
  });

  it('an edited deliverable names its milestone only when it moves to another', () => {
    const editing = (...actions: ScreenAction[]) =>
      screen(
        ADA,
        'manager',
        {
          type: 'opened',
          form: {
            kind: 'editDeliverable',
            id: 'd2',
            milestoneId: 'm1',
            name: 'Security checklist',
            ownerSubject: '',
            dueDate: '',
            startDate: '',
          },
        },
        ...actions
      );
    expect(formCall(editing())?.body).not.toHaveProperty('milestoneId');
    expect(
      formCall(editing({ type: 'fieldChanged', field: 'milestoneId', value: 'm2' }))?.body
    ).toMatchObject({ milestoneId: 'm2', name: 'Security checklist' });
  });
});

describe('blocked work', () => {
  it('picking Blocked asks what is in the way before anything is sent', () => {
    expect(statusPick('p1', flow, 'blocked')).toEqual({
      open: { kind: 'blocked', id: 'd1', name: 'Onboarding flow design', reason: '' },
    });
  });

  it('any other status is sent as picked', () => {
    expect(statusPick('p1', flow, 'in_review')).toEqual({
      call: {
        method: 'PATCH',
        url: '/api/projects/p1/deliverables/d1',
        body: { status: 'in_review' },
      },
    });
  });

  it('nothing is sent until the reason says something; then the status goes with it', () => {
    const asked = screen(KAT, 'contributor', {
      type: 'opened',
      form: { kind: 'blocked', id: 'd1', name: 'Onboarding flow design', reason: ' ' },
    });
    expect(formCall(asked)).toBeNull();
    const said = screenReducer(asked, {
      type: 'fieldChanged',
      field: 'reason',
      value: ' Staging has no test data. ',
    });
    expect(formCall(said)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/deliverables/d1',
      body: { status: 'blocked', blockedReason: 'Staging has no test data.' },
    });
  });

  it('its owner and whoever runs the plan may block it and say it can move again', () => {
    const blocked = { ...flow, status: 'blocked' as const, blockedReason: 'No test data.' };
    expect(deliverableOffers(portal('contributor'), KAT, flow)).toMatchObject({
      block: true,
      unblock: false,
    });
    expect(deliverableOffers(portal('contributor'), KAT, blocked).unblock).toBe(true);
    expect(deliverableOffers(portal('manager'), ADA, blocked).unblock).toBe(true);
    expect(deliverableOffers(portal('stakeholder'), 'alan', flow).block).toBe(false);
    expect(deliverableOffers(portal('contributor'), 'someone-else', flow).block).toBe(false);
  });

  it('a blocked deliverable that already says why opens with its reason, to put right', () => {
    expect(statusPick('p1', { ...flow, blockedReason: 'No test data.' }, 'blocked')).toMatchObject({
      open: { reason: 'No test data.' },
    });
  });
});

describe('a project that ended', () => {
  const closed = { as: 'completed' as const, at: '2027-01-08T10:00:00.000Z', by: ADA, note: null };
  const ended = (role: ProjectRole, archived = false) => ({
    ...portal(role),
    closed: { ...closed, archived },
  });

  it('only the project manager is offered closing it; nobody else is offered any of it', () => {
    expect(closingOffers(portal('manager'))).toEqual({ close: true, reopen: false, archive: null });
    expect(closingOffers(portal('product_owner'))).toEqual({
      close: false,
      reopen: false,
      archive: null,
    });
    expect(closingOffers(ended('contributor'))).toEqual({
      close: false,
      reopen: false,
      archive: null,
    });
  });

  it('its manager opens it again, puts it away, and brings it back', () => {
    expect(closingOffers(ended('manager'))).toEqual({
      close: false,
      reopen: true,
      archive: 'Archive',
    });
    expect(closingOffers(ended('manager', true)).archive).toBe('Bring back');
  });

  it('completed can be closed with no note; cancelled says why first', () => {
    const closing = screen(ADA, 'manager', {
      type: 'opened',
      form: { kind: 'close', as: 'completed', note: '' },
    });
    expect(formCall(closing)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/closing',
      body: { close: 'completed', note: null },
    });
    const cancelling = screenReducer(closing, {
      type: 'fieldChanged',
      field: 'as',
      value: 'cancelled',
    });
    expect(formCall(cancelling)).toBeNull();
    const why = screenReducer(cancelling, {
      type: 'fieldChanged',
      field: 'note',
      value: ' Budget moved. ',
    });
    expect(formCall(why)?.body).toEqual({ close: 'cancelled', note: 'Budget moved.' });
  });

  it('is offered to everyone, its manager included, as something to read', () => {
    const read = asOffered(ended('manager'));
    expect(offers(read)).toEqual({ plan: false, people: false });
    expect(deliverableOffers(read, KAT, flow)).toMatchObject({ statuses: [], block: false });
    expect(memberOffers(read, ADA, read.members[2]).remove).toBeNull();
    expect(charterOffers(read, 'alan')).toMatchObject({ write: null, approve: false });
    // A project still running is offered as it is.
    expect(asOffered(portal('manager')).myRole).toBe('manager');
  });

  it('opening again and archiving are one call each', () => {
    expect(calls('p1').reopenProject().body).toEqual({ reopen: true });
    expect(calls('p1').archiveProject(true)).toEqual({
      method: 'PATCH',
      url: '/api/projects/p1/closing',
      body: { archive: true },
    });
  });
});
