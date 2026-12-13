/**
 * Starting a project (new-project.tsx): what it is called and for, when
 * it needs to be done, who is on it and as what, and whether it begins
 * with a starter plan or a blank one.
 *
 * The form makes the call and dispatches what the person did and what
 * the server answered; who is suggested, what the first plan holds and
 * what Create sends are here, and tested in new-project.model.test.ts.
 */

import type { ProjectRole } from '@/lib/projects/roles';
import { personSuggestions, type Person } from '../../chat/_components/share-modal.model';

export type FirstPlan = 'starter' | 'blank';

export interface TeamMember {
  person: Person;
  role: ProjectRole;
}

export interface NewProjectState {
  name: string;
  goal: string;
  /** As the date field holds it: `YYYY-MM-DD`, or empty. */
  targetDate: string;
  /** The other people on it, in the order they were added. */
  team: TeamMember[];
  /** The organization's people, to pick from. */
  people: Person[];
  query: string;
  plan: FirstPlan;
  busy: boolean;
  error: string | null;
}

export type NewProjectAction =
  | { type: 'nameChanged'; name: string }
  | { type: 'goalChanged'; goal: string }
  | { type: 'targetChanged'; targetDate: string }
  | { type: 'peopleLoaded'; people: Person[] }
  | { type: 'typed'; query: string }
  | { type: 'personAdded'; person: Person }
  | { type: 'roleChanged'; subject: string; role: ProjectRole }
  | { type: 'personRemoved'; subject: string }
  | { type: 'planChosen'; plan: FirstPlan }
  | { type: 'sent' }
  | { type: 'failed'; error: string };

export const initialNewProject: NewProjectState = {
  name: '',
  goal: '',
  targetDate: '',
  team: [],
  people: [],
  query: '',
  plan: 'starter',
  busy: false,
  error: null,
};

export function newProjectReducer(
  state: NewProjectState,
  action: NewProjectAction
): NewProjectState {
  switch (action.type) {
    case 'nameChanged':
      return { ...state, name: action.name };
    case 'goalChanged':
      return { ...state, goal: action.goal };
    case 'targetChanged':
      return { ...state, targetDate: action.targetDate };
    case 'peopleLoaded':
      return { ...state, people: action.people };
    case 'typed':
      return { ...state, query: action.query };
    case 'personAdded':
      if (state.team.some((member) => member.person.subject === action.person.subject))
        return { ...state, query: '' };
      return {
        ...state,
        query: '',
        team: [...state.team, { person: action.person, role: 'contributor' }],
      };
    case 'roleChanged':
      return {
        ...state,
        team: state.team.map((member) =>
          member.person.subject === action.subject ? { ...member, role: action.role } : member
        ),
      };
    case 'personRemoved':
      return {
        ...state,
        team: state.team.filter((member) => member.person.subject !== action.subject),
      };
    case 'planChosen':
      return { ...state, plan: action.plan };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'failed':
      return { ...state, busy: false, error: action.error };
  }
}

/** The people a search suggests: nobody already on the list. */
export const teamSuggestions = (state: NewProjectState): Person[] =>
  personSuggestions(
    state.people,
    state.query,
    state.team.map((member) => member.person.subject)
  );

export interface PlannedMilestone {
  name: string;
  dueDate: string | null;
  deliverables: string[];
}

/**
 * The plan a project begins with. The starter is the two ends every
 * project has — agreeing what it is, and finishing it on its day — for
 * the person to fill in between; blank is no milestones at all.
 */
export function firstPlan(state: Pick<NewProjectState, 'plan' | 'targetDate'>): PlannedMilestone[] {
  if (state.plan === 'blank') return [];
  return [
    {
      name: 'Charter approved',
      dueDate: null,
      deliverables: ['Project charter', 'Stakeholder list'],
    },
    { name: 'Launch', dueDate: state.targetDate || null, deliverables: [] },
  ];
}

/** Create is on once the project has a name, and off while a create is out. */
export const canCreate = (state: NewProjectState): boolean =>
  state.name.trim() !== '' && !state.busy;

/** What Create sends to `POST /api/projects`. */
export function createRequest(state: NewProjectState) {
  return {
    name: state.name.trim(),
    goal: state.goal.trim() || null,
    targetDate: state.targetDate || null,
    members: state.team.map((member) => ({
      subject: member.person.subject,
      role: member.role,
      note: null,
    })),
    milestones: firstPlan(state),
  };
}
