import {
  canCreate,
  createRequest,
  firstPlan,
  initialNewProject,
  newProjectReducer,
  teamSuggestions,
  type NewProjectAction,
} from './new-project.model';

const GRACE = { subject: 'grace', email: 'grace@example.com', displayName: 'Grace Hopper' };
const ALAN = { subject: 'alan', email: 'alan@example.com', displayName: 'Alan Turing' };

const after = (...actions: NewProjectAction[]) =>
  actions.reduce(newProjectReducer, initialNewProject);

describe('starting a project', () => {
  it('Create is off until the project has a name, and while a create is out', () => {
    expect(canCreate(after())).toBe(false);
    expect(canCreate(after({ type: 'nameChanged', name: '  ' }))).toBe(false);
    expect(canCreate(after({ type: 'nameChanged', name: 'Portal' }))).toBe(true);
    expect(canCreate(after({ type: 'nameChanged', name: 'Portal' }, { type: 'sent' }))).toBe(false);
  });

  it('a person added joins as a contributor, and the search is cleared', () => {
    const state = after(
      { type: 'peopleLoaded', people: [GRACE, ALAN] },
      { type: 'typed', query: 'gra' },
      { type: 'personAdded', person: GRACE }
    );
    expect(state.team).toEqual([{ person: GRACE, role: 'contributor' }]);
    expect(state.query).toBe('');
  });

  it('nobody is on the list twice, or suggested once they are on it', () => {
    const state = after(
      { type: 'peopleLoaded', people: [GRACE, ALAN] },
      { type: 'personAdded', person: GRACE },
      { type: 'personAdded', person: GRACE },
      { type: 'typed', query: 'a' }
    );
    expect(state.team).toHaveLength(1);
    expect(teamSuggestions(state)).toEqual([ALAN]);
  });

  it('a role is changed and a person taken off again', () => {
    const state = after(
      { type: 'personAdded', person: GRACE },
      { type: 'personAdded', person: ALAN },
      { type: 'roleChanged', subject: 'alan', role: 'stakeholder' },
      { type: 'personRemoved', subject: 'grace' }
    );
    expect(state.team).toEqual([{ person: ALAN, role: 'stakeholder' }]);
  });

  it('the starter plan ends on the day the project needs to be done', () => {
    expect(firstPlan({ plan: 'starter', targetDate: '2027-03-12' })).toEqual([
      {
        name: 'Charter approved',
        dueDate: null,
        deliverables: ['Project charter', 'Stakeholder list'],
      },
      { name: 'Launch', dueDate: '2027-03-12', deliverables: [] },
    ]);
    expect(firstPlan({ plan: 'starter', targetDate: '' })[1].dueDate).toBeNull();
  });

  it('a blank plan has no milestones', () => {
    expect(firstPlan({ plan: 'blank', targetDate: '2027-03-12' })).toEqual([]);
  });

  it('Create sends the name, the goal, the date, the people and the first plan', () => {
    const state = after(
      { type: 'nameChanged', name: ' Client onboarding portal ' },
      { type: 'goalChanged', goal: 'One place for new clients.' },
      { type: 'targetChanged', targetDate: '2027-03-12' },
      { type: 'personAdded', person: GRACE },
      { type: 'roleChanged', subject: 'grace', role: 'product_owner' },
      { type: 'planChosen', plan: 'blank' }
    );
    expect(createRequest(state)).toEqual({
      name: 'Client onboarding portal',
      goal: 'One place for new clients.',
      targetDate: '2027-03-12',
      members: [{ subject: 'grace', role: 'product_owner', note: null }],
      milestones: [],
    });
  });

  it('a goal and a date left empty are sent as none', () => {
    expect(createRequest(after({ type: 'nameChanged', name: 'p' }))).toMatchObject({
      goal: null,
      targetDate: null,
    });
  });

  it('a refused create leaves the form as it was, says why, and can be sent again', () => {
    const state = after(
      { type: 'nameChanged', name: 'Portal' },
      { type: 'personAdded', person: GRACE },
      { type: 'sent' },
      { type: 'failed', error: 'Someone on the list is not in your organization.' }
    );
    expect(state.error).toMatch(/not in your organization/);
    expect(state.team).toHaveLength(1);
    expect(canCreate(state)).toBe(true);
  });
});
