/**
 * One project's screen (project-screen.tsx): the project as last loaded,
 * the one form that is open — a milestone, a deliverable, a person, the
 * project's own details — and what is in flight.
 *
 * The screen makes the calls and dispatches what the person did and what
 * the server answered. What each role is offered, who is suggested, and
 * what a form sends are here, and tested in project-screen.model.test.ts.
 * The rules themselves are lib/projects/roles.ts's: the routes refuse by
 * them and this offers by them.
 */

import type { DeliverableView, MemberView, ProjectView } from '@/lib/projects/plan';
import {
  canChangePlan,
  canManagePeople,
  canOwnWork,
  deliverableChangeRefusal,
  memberChangeRefusal,
  PROJECT_ROLES,
  type ProjectRole,
} from '@/lib/projects/roles';
import { personSuggestions, type Person } from '../../chat/_components/share-modal.model';

export type ProjectTab = 'overview' | 'plan' | 'people';

export const PROJECT_TABS: { id: ProjectTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'plan', label: 'Plan' },
  { id: 'people', label: 'People' },
];

/** The tab an address names; Overview for none or one it does not know. */
export const tabOf = (value: string | undefined): ProjectTab =>
  PROJECT_TABS.find((tab) => tab.id === value)?.id ?? 'overview';

/** The one form open on the screen. Dates are as a date field holds them: a day, or empty. */
export type Form =
  | { kind: 'project'; name: string; goal: string; targetDate: string }
  /** The yes-or-no before a project is deleted. */
  | { kind: 'deleteProject' }
  | { kind: 'milestone'; name: string; dueDate: string }
  | { kind: 'editMilestone'; id: string; name: string; dueDate: string }
  | {
      kind: 'deliverable';
      milestoneId: string;
      name: string;
      ownerSubject: string;
      dueDate: string;
    }
  | { kind: 'editDeliverable'; id: string; name: string; ownerSubject: string; dueDate: string }
  | { kind: 'person'; query: string; chosen: Person | null; role: ProjectRole; note: string }
  | { kind: 'editPerson'; subject: string; name: string; role: ProjectRole; note: string }
  /** The yes-or-no before a person is taken off, or leaves. */
  | { kind: 'removePerson'; subject: string; name: string };

export type FormField =
  'name' | 'goal' | 'targetDate' | 'dueDate' | 'ownerSubject' | 'query' | 'note';

export interface ScreenState {
  project: ProjectView;
  /** The subject of the person looking. */
  me: string;
  form: Form | null;
  /** The organization's people, to add from; empty until they are loaded. */
  people: Person[];
  busy: boolean;
  error: string | null;
}

export type ScreenAction =
  | { type: 'opened'; form: Form }
  | { type: 'closed' }
  | { type: 'fieldChanged'; field: FormField; value: string }
  | { type: 'roleChanged'; role: ProjectRole }
  | { type: 'personChosen'; person: Person }
  | { type: 'personUnchosen' }
  | { type: 'peopleLoaded'; people: Person[] }
  /** A change went out. */
  | { type: 'sent' }
  /** It was made: the project as it is now. */
  | { type: 'saved'; project: ProjectView }
  | { type: 'failed'; error: string };

export function initScreen(props: { project: ProjectView; me: string }): ScreenState {
  return { project: props.project, me: props.me, form: null, people: [], busy: false, error: null };
}

export function screenReducer(state: ScreenState, action: ScreenAction): ScreenState {
  switch (action.type) {
    case 'opened':
      return { ...state, form: action.form, error: null };
    case 'closed':
      return { ...state, form: null, error: null };
    case 'fieldChanged':
      if (!state.form || !(action.field in state.form)) return state;
      return { ...state, form: { ...state.form, [action.field]: action.value } };
    case 'roleChanged':
      if (state.form?.kind !== 'person' && state.form?.kind !== 'editPerson') return state;
      return { ...state, form: { ...state.form, role: action.role } };
    case 'personChosen':
      if (state.form?.kind !== 'person') return state;
      return { ...state, form: { ...state.form, chosen: action.person, query: '' } };
    case 'personUnchosen':
      if (state.form?.kind !== 'person') return state;
      return { ...state, form: { ...state.form, chosen: null } };
    case 'peopleLoaded':
      return { ...state, people: action.people };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'saved':
      return { ...state, project: action.project, form: null, busy: false, error: null };
    case 'failed':
      return { ...state, busy: false, error: action.error };
  }
}

// ——— what the person looking is offered ———

export interface Offers {
  /** Milestones, deliverables, dates, who has what; the project's name and goal. */
  plan: boolean;
  /** Adding people and changing roles; deleting the project. */
  people: boolean;
}

export const offers = (project: ProjectView): Offers => ({
  plan: canChangePlan(project.myRole),
  people: canManagePeople(project.myRole),
});

export interface DeliverableOffers {
  /** Change how far along it is. */
  status: boolean;
  /** Take it, as one nobody has. */
  take: boolean;
}

/** What this person may do with one deliverable, beyond what changing the plan allows. */
export function deliverableOffers(
  project: ProjectView,
  me: string,
  deliverable: DeliverableView
): DeliverableOffers {
  const may = (change: Parameters<typeof deliverableChangeRefusal>[3]) =>
    deliverableChangeRefusal(project.myRole, me, deliverable, change) === null;
  return {
    status: may({ status: 'in_progress' }),
    take:
      deliverable.ownerSubject === null && canOwnWork(project.myRole) && may({ ownerSubject: me }),
  };
}

/** The people a deliverable can be given to: everyone on the project who does work. */
export const ownerOptions = (project: ProjectView): MemberView[] =>
  project.members.filter((member) => canOwnWork(member.role));

/** Who a deliverable belongs to, by name; null when it is nobody's (or theirs has left). */
export const ownerOf = (project: ProjectView, deliverable: DeliverableView): MemberView | null =>
  project.members.find((member) => member.subject === deliverable.ownerSubject) ?? null;

/** The people on a project in each role, the roles in their order, each as they joined. */
export function membersByRole(
  project: ProjectView
): { role: ProjectRole; members: MemberView[] }[] {
  return PROJECT_ROLES.map((role) => ({
    role,
    members: project.members.filter((member) => member.role === role),
  }));
}

export interface MemberOffers {
  /** Change their role or what they are there for. */
  change: boolean;
  /** Take them off the project, and what that press is called. */
  remove: 'Remove' | 'Leave' | null;
}

/**
 * What this person may do about one member. The only project manager is
 * offered neither a way out nor a step down for themselves.
 */
export function memberOffers(project: ProjectView, me: string, member: MemberView): MemberOffers {
  const refusal = (role: ProjectRole | null) =>
    memberChangeRefusal(project.members, me, member.subject, role);
  const removable = refusal(null) === null;
  return {
    change: canManagePeople(project.myRole),
    remove: removable ? (member.subject === me ? 'Leave' : 'Remove') : null,
  };
}

/** The roles this member can be given: all four, less the ones that would leave no manager. */
export function roleOptions(project: ProjectView, me: string, subject: string): ProjectRole[] {
  return PROJECT_ROLES.filter(
    (role) => memberChangeRefusal(project.members, me, subject, role) === null
  );
}

/** The people a search suggests for the add-a-person form: nobody already on the project. */
export function memberSuggestions(state: ScreenState): Person[] {
  if (state.form?.kind !== 'person') return [];
  return personSuggestions(
    state.people,
    state.form.query,
    state.project.members.map((member) => member.subject)
  );
}

// ——— what a form sends ———

export interface Call {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: unknown;
}

const day = (value: string): string | null => value || null;

/** What the open form's Save sends; null while it is not ready to be sent. */
export function formCall(state: ScreenState): Call | null {
  const { form } = state;
  if (!form || state.busy) return null;
  const base = `/api/projects/${state.project.id}`;
  switch (form.kind) {
    case 'project':
      if (!form.name.trim()) return null;
      return {
        method: 'PATCH',
        url: base,
        body: {
          name: form.name.trim(),
          goal: form.goal.trim() || null,
          targetDate: day(form.targetDate),
        },
      };
    case 'deleteProject':
      return { method: 'DELETE', url: base };
    case 'milestone':
      if (!form.name.trim()) return null;
      return {
        method: 'POST',
        url: `${base}/milestones`,
        body: { name: form.name.trim(), dueDate: day(form.dueDate) },
      };
    case 'editMilestone':
      if (!form.name.trim()) return null;
      return {
        method: 'PATCH',
        url: `${base}/milestones/${form.id}`,
        body: { name: form.name.trim(), dueDate: day(form.dueDate) },
      };
    case 'deliverable':
      if (!form.name.trim()) return null;
      return {
        method: 'POST',
        url: `${base}/deliverables`,
        body: {
          milestoneId: form.milestoneId,
          name: form.name.trim(),
          ownerSubject: form.ownerSubject || null,
          dueDate: day(form.dueDate),
        },
      };
    case 'editDeliverable':
      if (!form.name.trim()) return null;
      return {
        method: 'PATCH',
        url: `${base}/deliverables/${form.id}`,
        body: {
          name: form.name.trim(),
          ownerSubject: form.ownerSubject || null,
          dueDate: day(form.dueDate),
        },
      };
    case 'person':
      if (!form.chosen) return null;
      return {
        method: 'PUT',
        url: `${base}/members`,
        body: { subject: form.chosen.subject, role: form.role, note: form.note.trim() || null },
      };
    case 'editPerson':
      return {
        method: 'PUT',
        url: `${base}/members`,
        body: { subject: form.subject, role: form.role, note: form.note.trim() || null },
      };
    case 'removePerson':
      return { method: 'DELETE', url: `${base}/members`, body: { subject: form.subject } };
  }
}

/** The calls a press makes without a form. */
export const calls = (projectId: string) => {
  const base = `/api/projects/${projectId}`;
  return {
    deliverable: (id: string, change: Record<string, unknown>): Call => ({
      method: 'PATCH',
      url: `${base}/deliverables/${id}`,
      body: change,
    }),
    removeDeliverable: (id: string): Call => ({
      method: 'DELETE',
      url: `${base}/deliverables/${id}`,
    }),
    milestoneDone: (id: string, done: boolean): Call => ({
      method: 'PATCH',
      url: `${base}/milestones/${id}`,
      body: { done },
    }),
    removeMilestone: (id: string): Call => ({ method: 'DELETE', url: `${base}/milestones/${id}` }),
  };
};
