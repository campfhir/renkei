/**
 * invariant: the rules themselves are lib/projects' (roles.ts, charter.ts,
 * sign-off.ts): the routes refuse by them and this offers by them.
 */

import {
  askBotRefusal,
  bringBotRefusal,
  helperOptions,
  helperRefusal,
  removeBotRefusal,
  type ProjectBotView,
} from '@/lib/projects/bots';
import {
  approvalCount,
  CHARTER_LISTS,
  charterInForce,
  charterRefusal,
  emptyCharter,
  linesOf,
  openCharter,
  type ApprovalRule,
  type CharterStep,
  type CharterText,
  type CharterView,
} from '@/lib/projects/charter';
import type { DeliverableView, MemberView, ProjectView } from '@/lib/projects/plan';
import {
  canChangePlan,
  canManagePeople,
  canOwnWork,
  deliverableChangeRefusal,
  memberChangeRefusal,
  DELIVERABLE_STATUSES,
  PROJECT_ROLES,
  type DeliverableStatus,
  type ProjectRole,
} from '@/lib/projects/roles';
import { sendBackRefusal, signsOff, type DoneWhenItem } from '@/lib/projects/sign-off';
import { personSuggestions, type Person } from '../../chat/_components/share-modal.model';

export type ProjectTab =
  'overview' | 'plan' | 'charter' | 'people' | 'ask' | 'updates' | 'requests' | 'files';

export const PROJECT_TABS: { id: ProjectTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'plan', label: 'Plan' },
  { id: 'charter', label: 'Charter' },
  { id: 'people', label: 'People' },
  { id: 'ask', label: 'Ask' },
  { id: 'updates', label: 'Updates' },
  { id: 'requests', label: 'Requests' },
  { id: 'files', label: 'Files' },
];

export const tabOf = (value: string | undefined): ProjectTab =>
  PROJECT_TABS.find((tab) => tab.id === value)?.id ?? 'overview';

/** invariant: dates are as a date field holds them: a day, or empty. */
export type Form =
  | { kind: 'project'; name: string; goal: string; targetDate: string }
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
  | { kind: 'removePerson'; subject: string; name: string }
  | { kind: 'bot'; chosen: string; focus: string }
  | { kind: 'removeBot'; agentId: string; name: string }
  | { kind: 'sponsors'; chosen: string[]; rule: ApprovalRule }
  | { kind: 'overrideCharter'; id: string }
  /**
   * invariant: `id` null is a new version, else the open draft. `summary`
   * says what a change to a charter in force changes, and is asked for
   * only then.
   */
  | ({ kind: 'charter'; id: string | null; summary: string; changes: boolean } & CharterBoxes)
  | { kind: 'withdrawCharter'; id: string }
  | { kind: 'returnCharter'; id: string; note: string }
  | { kind: 'sendBack'; id: string; name: string; note: string }
  | { kind: 'doneWhen'; id: string; name: string; lines: string };

/** invariant: the lists are held as typed, one item a line. */
export type CharterBoxes = Record<keyof CharterText, string>;

export type FormField =
  | 'name'
  | 'goal'
  | 'targetDate'
  | 'dueDate'
  | 'ownerSubject'
  | 'query'
  | 'note'
  | 'summary'
  | 'lines'
  | 'focus'
  | keyof CharterText;

export interface MyBot {
  id: string;
  name: string;
  description: string | null;
}

export interface ScreenState {
  project: ProjectView;
  /** invariant: the subject of the person looking. */
  me: string;
  form: Form | null;
  /** invariant: empty until they are loaded. */
  people: Person[];
  /** invariant: null until they are loaded. */
  myBots: MyBot[] | null;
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
  | { type: 'sponsorToggled'; subject: string }
  | { type: 'ruleChanged'; rule: ApprovalRule }
  | { type: 'peopleLoaded'; people: Person[] }
  | { type: 'botsLoaded'; bots: MyBot[] }
  | { type: 'botChosen'; agentId: string }
  | { type: 'sent' }
  | { type: 'saved'; project: ProjectView }
  | { type: 'failed'; error: string };

export function initScreen(props: { project: ProjectView; me: string }): ScreenState {
  return {
    project: props.project,
    me: props.me,
    form: null,
    people: [],
    myBots: null,
    busy: false,
    error: null,
  };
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
    case 'sponsorToggled': {
      if (state.form?.kind !== 'sponsors') return state;
      const { chosen } = state.form;
      return {
        ...state,
        form: {
          ...state.form,
          chosen: chosen.includes(action.subject)
            ? chosen.filter((subject) => subject !== action.subject)
            : [...chosen, action.subject],
        },
      };
    }
    case 'ruleChanged':
      if (state.form?.kind !== 'sponsors') return state;
      return { ...state, form: { ...state.form, rule: action.rule } };
    case 'peopleLoaded':
      return { ...state, people: action.people };
    case 'botsLoaded':
      return { ...state, myBots: action.bots };
    case 'botChosen':
      if (state.form?.kind !== 'bot') return state;
      return { ...state, form: { ...state.form, chosen: action.agentId } };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'saved':
      return { ...state, project: action.project, form: null, busy: false, error: null };
    case 'failed':
      return { ...state, busy: false, error: action.error };
  }
}

export interface Offers {
  /** invariant: covers milestones, deliverables, dates, who has what; the project's name and goal. */
  plan: boolean;
  /** invariant: covers adding people and changing roles; deleting the project. */
  people: boolean;
}

export const offers = (project: ProjectView): Offers => ({
  plan: canChangePlan(project.myRole),
  people: canManagePeople(project.myRole),
});

export interface DeliverableOffers {
  /** invariant: empty when how far along it is is not theirs to say. */
  statuses: DeliverableStatus[];
  take: boolean;
  handIn: boolean;
  review: boolean;
  doneWhen: boolean;
}

export function deliverableOffers(
  project: ProjectView,
  me: string,
  deliverable: DeliverableView
): DeliverableOffers {
  const signs = signsOff(project.members, me);
  const may = (change: Parameters<typeof deliverableChangeRefusal>[3]) =>
    deliverableChangeRefusal(project.myRole, me, deliverable, change, signs) === null;
  const statuses = DELIVERABLE_STATUSES.filter(
    (status) => status === deliverable.status || may({ status })
  );
  return {
    statuses: statuses.length > 1 ? statuses : [],
    take:
      deliverable.ownerSubject === null && canOwnWork(project.myRole) && may({ ownerSubject: me }),
    handIn:
      deliverable.status !== 'in_review' &&
      deliverable.status !== 'done' &&
      may({ status: 'in_review' }),
    review: sendBackRefusal(project.members, me, deliverable) === null,
    doneWhen: may({ doneWhen: [] }),
  };
}

export function findDeliverable(
  project: ProjectView,
  deliverableId: string
): { deliverable: DeliverableView; milestone: ProjectView['milestones'][number] } | null {
  for (const milestone of project.milestones) {
    const deliverable = milestone.deliverables.find((item) => item.id === deliverableId);
    if (deliverable) return { deliverable, milestone };
  }
  return null;
}

/** invariant: a line that was there keeps its tick. */
export function doneWhenFrom(typed: string, before: readonly DoneWhenItem[]): DoneWhenItem[] {
  return linesOf(typed).map((text) => ({
    text,
    met: before.some((item) => item.text === text && item.met),
  }));
}

export const mayBringBot = (project: ProjectView, me: string): boolean =>
  bringBotRefusal(project.myRole, me, { ownerSubject: me }) === null;

export function bringable(state: ScreenState): MyBot[] {
  const on = new Set(state.project.bots.map((bot) => bot.agentId));
  return (state.myBots ?? []).filter((bot) => !on.has(bot.id));
}

export const mayRemoveBot = (project: ProjectView, me: string, bot: ProjectBotView): boolean =>
  removeBotRefusal(project.myRole, me, bot) === null;

export interface LeadOffers {
  offered: boolean;
  on: boolean;
}

export function leadOffers(project: ProjectView, me: string): LeadOffers {
  return {
    offered: mayBringBot(project, me) && project.bots.some((bot) => bot.broughtBy === me),
    on: project.members.find((member) => member.subject === me)?.botsLead ?? false,
  };
}

export interface HelperOffers {
  helper: ProjectBotView | null;
  options: ProjectBotView[];
  askRefusal: string | null;
}

export function helperOffers(
  project: ProjectView,
  me: string,
  deliverable: DeliverableView
): HelperOffers {
  const mayChoose = helperRefusal(me, deliverable, project.bots, null) === null;
  return {
    helper: project.bots.find((bot) => bot.agentId === deliverable.helperAgentId) ?? null,
    options: mayChoose ? helperOptions(project.bots, deliverable) : [],
    askRefusal: askBotRefusal(me, deliverable, project.bots),
  };
}

export interface CharterOffers {
  write: 'Write the charter' | 'Suggest a change' | null;
  edit: boolean;
  send: boolean;
  sendRefusal: string | null;
  approve: boolean;
  sendBack: boolean;
  override: boolean;
  sponsors: boolean;
}

/**
 * example: "Waiting for Alan Turing", or "1 of 2 sponsors have said yes;
 * it needs both".
 */
export function approvalLine(project: ProjectView, charter: CharterView): string {
  const count = approvalCount(project, charter);
  const names = (subjects: string[]) =>
    subjects
      .map((subject) => project.members.find((member) => member.subject === subject)?.name)
      .filter((name) => name !== undefined);
  const total = project.sponsors.length;
  if (total === 0) return 'There is no sponsor to say yes to it.';
  if (total === 1) return `Waiting for ${names(count.waiting).join('')}.`;
  const needs =
    count.needed === total ? 'all of them' : count.needed === 1 ? 'one' : `${count.needed}`;
  if (count.said.length === 0)
    return `Waiting for ${names(count.waiting).join(', ')}. It needs a yes from ${needs}.`;
  return `${names(count.said).join(', ')} said yes. It needs ${needs}; still waiting for ${names(count.waiting).join(', ')}.`;
}

export function charterOffers(project: ProjectView, me: string): CharterOffers {
  const actor = { subject: me, role: project.myRole };
  const refusal = (step: CharterStep) => charterRefusal(actor, project, step);
  const edit = refusal('edit') === null;
  const sendRefusal = refusal('send');
  return {
    write:
      refusal('write') !== null
        ? null
        : charterInForce(project.charters)
          ? 'Suggest a change'
          : 'Write the charter',
    edit,
    send: sendRefusal === null,
    sendRefusal: edit ? sendRefusal : null,
    approve: refusal('approve') === null,
    sendBack: refusal('sendBack') === null,
    override: refusal('override') === null,
    sponsors: canManagePeople(project.myRole),
  };
}

const boxes = (text: CharterText): CharterBoxes => ({
  why: text.why,
  done: text.done.join('\n'),
  inScope: text.inScope.join('\n'),
  outOfScope: text.outOfScope.join('\n'),
  decides: text.decides.join('\n'),
  risks: text.risks.join('\n'),
});

export function charterForm(project: ProjectView): Form {
  const open: CharterView | null = openCharter(project.charters);
  const inForce = charterInForce(project.charters);
  return {
    kind: 'charter',
    id: open?.id ?? null,
    summary: open?.summary ?? '',
    changes: inForce !== null,
    ...boxes(open?.text ?? inForce?.text ?? emptyCharter()),
  };
}

const charterTextOf = (form: CharterBoxes): CharterText => ({
  why: form.why.trim(),
  done: linesOf(form.done),
  inScope: linesOf(form.inScope),
  outOfScope: linesOf(form.outOfScope),
  decides: linesOf(form.decides),
  risks: linesOf(form.risks),
});

export const ownerOptions = (project: ProjectView): MemberView[] =>
  project.members.filter((member) => canOwnWork(member.role));

export const ownerOf = (project: ProjectView, deliverable: DeliverableView): MemberView | null =>
  project.members.find((member) => member.subject === deliverable.ownerSubject) ?? null;

export function membersByRole(
  project: ProjectView
): { role: ProjectRole; members: MemberView[] }[] {
  return PROJECT_ROLES.map((role) => ({
    role,
    members: project.members.filter((member) => member.role === role),
  }));
}

export interface MemberOffers {
  change: boolean;
  remove: 'Remove' | 'Leave' | null;
}

/**
 * invariant: the only project manager is offered neither a way out nor a
 * step down for themselves.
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

export function roleOptions(project: ProjectView, me: string, subject: string): ProjectRole[] {
  return PROJECT_ROLES.filter(
    (role) => memberChangeRefusal(project.members, me, subject, role) === null
  );
}

export function memberSuggestions(state: ScreenState): Person[] {
  if (state.form?.kind !== 'person') return [];
  return personSuggestions(
    state.people,
    state.form.query,
    state.project.members.map((member) => member.subject)
  );
}

export interface Call {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: unknown;
}

const day = (value: string): string | null => value || null;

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
    case 'bot':
      if (!form.chosen) return null;
      return {
        method: 'PUT',
        url: `${base}/bots`,
        body: { agentId: form.chosen, focus: form.focus.trim() || null },
      };
    case 'removeBot':
      return { method: 'DELETE', url: `${base}/bots`, body: { agentId: form.agentId } };
    case 'sponsors':
      return {
        method: 'PATCH',
        url: base,
        body: { sponsors: form.chosen, charterApproval: form.rule },
      };
    case 'overrideCharter':
      return { method: 'PATCH', url: `${base}/charter/${form.id}`, body: { step: 'override' } };
    case 'charter': {
      const text = charterTextOf(form);
      if (!text.why && CHARTER_LISTS.every((list) => text[list.key].length === 0)) return null;
      const summary = form.changes ? form.summary.trim() : '';
      if (form.changes && !summary) return null;
      return {
        method: form.id ? 'PATCH' : 'POST',
        url: form.id ? `${base}/charter/${form.id}` : `${base}/charter`,
        body: { text, summary: summary || null },
      };
    }
    case 'withdrawCharter':
      return { method: 'DELETE', url: `${base}/charter/${form.id}` };
    case 'returnCharter':
      if (!form.note.trim()) return null;
      return {
        method: 'PATCH',
        url: `${base}/charter/${form.id}`,
        body: { step: 'sendBack', note: form.note.trim() },
      };
    case 'sendBack':
      if (!form.note.trim()) return null;
      return {
        method: 'PATCH',
        url: `${base}/deliverables/${form.id}`,
        body: { sendBack: form.note.trim() },
      };
    case 'doneWhen': {
      const before = findDeliverable(state.project, form.id)?.deliverable.doneWhen ?? [];
      return {
        method: 'PATCH',
        url: `${base}/deliverables/${form.id}`,
        body: { doneWhen: doneWhenFrom(form.lines, before) },
      };
    }
  }
}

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
    botsLead: (lead: boolean): Call => ({ method: 'PATCH', url: `${base}/bots`, body: { lead } }),
    charterStep: (id: string, step: 'send' | 'approve'): Call => ({
      method: 'PATCH',
      url: `${base}/charter/${id}`,
      body: { step },
    }),
  };
};
