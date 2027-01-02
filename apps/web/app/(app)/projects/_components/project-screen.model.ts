/**
 * One project's screen (project-screen.tsx) and one deliverable's
 * (deliverable-screen.tsx): the project as last loaded, the one form
 * that is open — a milestone, a deliverable, a person, the charter, a
 * note something is sent back with, the project's own details — and
 * what is in flight.
 *
 * The screen makes the calls and dispatches what the person did and what
 * the server answered. What each role is offered, who is suggested, and
 * what a form sends are here, and tested in project-screen.model.test.ts.
 * The rules themselves are lib/projects' (roles.ts, charter.ts,
 * sign-off.ts): the routes refuse by them and this offers by them.
 */

import type { PickablePerson } from '@/lib/person-combobox.model';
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
import { canCloseProject, type ClosedAs } from '@/lib/projects/closing';
import type { DeliverableView, MemberView, ProjectView } from '@/lib/projects/plan';
import {
  canChangePlan,
  canManagePeople,
  canOwnWork,
  deliverableChangeRefusal,
  memberChangeRefusal,
  DELIVERABLE_STATUSES,
  PROJECT_ROLES,
  seesInside,
  type DeliverableStatus,
  type ProjectRole,
  ROLE_LABEL,
} from '@/lib/projects/roles';
import { sendBackRefusal, signsOff, type DoneWhenItem } from '@/lib/projects/sign-off';
import type { Person } from '../../chat/_components/share-modal.model';

export type ProjectTab =
  | 'overview'
  | 'plan'
  | 'risks'
  | 'charter'
  | 'people'
  | 'chat'
  | 'asks'
  | 'decisions'
  | 'updates'
  | 'files';

export const PROJECT_TABS: { id: ProjectTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'plan', label: 'Plan' },
  { id: 'risks', label: 'Risks' },
  { id: 'charter', label: 'Charter' },
  { id: 'people', label: 'People' },
  { id: 'chat', label: 'Chat' },
  { id: 'asks', label: 'Asks' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'updates', label: 'Updates' },
  { id: 'files', label: 'Files' },
];

/** What the Ask and Requests tabs were called before they became Chat and Asks. */
const OLD_TABS: Record<string, ProjectTab> = { ask: 'chat', requests: 'asks' };

/** The tab an address names; Overview for none or one it does not know. */
export const tabOf = (value: string | undefined): ProjectTab =>
  PROJECT_TABS.find((tab) => tab.id === value)?.id ?? OLD_TABS[value ?? ''] ?? 'overview';

/** Risks, the charter and the files are not a follower's to read. */
const INSIDE_TABS: readonly ProjectTab[] = ['risks', 'charter', 'files'];

/**
 * The tabs this person has on the project. Chat is the app's chat, about
 * the project: someone who may not use chat (`chats` false) has no tab
 * for it.
 */
export const tabsFor = (project: Pick<ProjectView, 'myRole'>, chats = true): typeof PROJECT_TABS =>
  PROJECT_TABS.filter(
    (tab) =>
      (seesInside(project.myRole) || !INSIDE_TABS.includes(tab.id)) && (chats || tab.id !== 'chat')
  );

/** The one form open on the screen. Dates are as a date field holds them: a day, or empty. */
export type Form =
  | { kind: 'project'; name: string; goal: string; targetDate: string }
  /** The yes-or-no before a project is deleted. */
  | { kind: 'deleteProject' }
  /** How the project ended, and a note on it: needed when it was cancelled. */
  | { kind: 'close'; as: ClosedAs; note: string }
  | { kind: 'milestone'; name: string; dueDate: string }
  | { kind: 'editMilestone'; id: string; name: string; dueDate: string }
  | {
      kind: 'deliverable';
      milestoneId: string;
      name: string;
      ownerSubject: string;
      dueDate: string;
      /** When work on it starts; empty for with its milestone. */
      startDate: string;
    }
  | {
      kind: 'editDeliverable';
      id: string;
      /** The milestone it is under, or the one it is being moved to. */
      milestoneId: string;
      name: string;
      ownerSubject: string;
      dueDate: string;
      /** When work on it starts; empty for with its milestone. */
      startDate: string;
    }
  /** Whose a deliverable is, and nothing else about it. */
  | { kind: 'assign'; id: string; name: string; ownerSubject: string }
  /** A deliverable made blocked, with what is in the way. */
  | { kind: 'blocked'; id: string; name: string; reason: string }
  | { kind: 'person'; chosen: Person | null; role: ProjectRole; note: string }
  | { kind: 'editPerson'; subject: string; name: string; role: ProjectRole; note: string }
  /** The yes-or-no before a person is taken off, or leaves. */
  | { kind: 'removePerson'; subject: string; name: string }
  /** One of this person's own bots to bring in, and what it is there for. */
  | { kind: 'bot'; chosen: string; focus: string }
  /** The yes-or-no before a bot is taken off the project. */
  | { kind: 'removeBot'; agentId: string; name: string }
  /** The colour a milestone is drawn in on the timeline; null for its turn in the plan. */
  | { kind: 'milestoneColour'; id: string; name: string; color: number | null }
  /** Who says yes to the charter, and how many of them it needs. */
  | { kind: 'sponsors'; chosen: string[]; rule: ApprovalRule }
  /** The yes-or-no before the project manager approves on the sponsors' behalf. */
  | { kind: 'overrideCharter'; id: string }
  /**
   * A version of the charter being written: a new one (`id` null) or
   * the open draft. Each list is a box of lines. `summary` says what a
   * change to a charter in force changes, and is asked for only then.
   */
  | ({ kind: 'charter'; id: string | null; summary: string; changes: boolean } & CharterBoxes)
  /** The yes-or-no before a draft of the charter is thrown away. */
  | { kind: 'withdrawCharter'; id: string }
  /** The sponsor sending the charter back, with what should change. */
  | { kind: 'returnCharter'; id: string; note: string }
  /** A deliverable sent back, with what is missing. */
  | { kind: 'sendBack'; id: string; name: string; note: string }
  /** What done looks like for a deliverable, a line each. */
  | { kind: 'doneWhen'; id: string; name: string; lines: string };

/** A charter's text as its form holds it: the lists as typed, one item a line. */
export type CharterBoxes = Record<keyof CharterText, string>;

export type FormField =
  | 'name'
  | 'goal'
  | 'targetDate'
  | 'dueDate'
  | 'startDate'
  | 'ownerSubject'
  | 'milestoneId'
  | 'as'
  | 'reason'
  | 'note'
  | 'summary'
  | 'lines'
  | 'focus'
  | keyof CharterText;

/** One of the person's own bots, as the bring-in form lists it. */
export interface MyBot {
  id: string;
  name: string;
  description: string | null;
}

export interface ScreenState {
  project: ProjectView;
  /** The subject of the person looking. */
  me: string;
  form: Form | null;
  /** The organization's people, to add from; empty until they are loaded. */
  people: Person[];
  /**
   * The roles each person not on the project yet may be given, as their
   * permissions in the organization allow (lib/projects/ceiling.ts),
   * once asked for; people on it carry theirs (`MemberView.allows`).
   */
  ceilings: Record<string, ProjectRole[]>;
  /** This person's own bots, to bring in from; null until they are loaded. */
  myBots: MyBot[] | null;
  busy: boolean;
  error: string | null;
  /** What the last call left to say (`Call.done`), until the next thing is opened or sent. */
  notice: string | null;
}

export type ScreenAction =
  | { type: 'opened'; form: Form }
  | { type: 'closed' }
  | { type: 'fieldChanged'; field: FormField; value: string }
  | { type: 'roleChanged'; role: ProjectRole }
  | { type: 'colourPicked'; color: number | null }
  | { type: 'personChosen'; subject: string }
  /** A person ticked or unticked as a sponsor. */
  | { type: 'sponsorsChosen'; subjects: string[] }
  | { type: 'ruleChanged'; rule: ApprovalRule }
  | { type: 'peopleLoaded'; people: Person[] }
  | { type: 'ceilingLoaded'; subject: string; allows: ProjectRole[] }
  | { type: 'botsLoaded'; bots: MyBot[] }
  | { type: 'botChosen'; agentId: string }
  /** A change went out. */
  | { type: 'sent' }
  /** It was made: the project as it is now. */
  | { type: 'saved'; project: ProjectView; notice?: string }
  | { type: 'failed'; error: string };

export function initScreen(props: { project: ProjectView; me: string }): ScreenState {
  return {
    project: props.project,
    me: props.me,
    form: null,
    people: [],
    ceilings: {},
    myBots: null,
    busy: false,
    error: null,
    notice: null,
  };
}

export function screenReducer(state: ScreenState, action: ScreenAction): ScreenState {
  switch (action.type) {
    case 'opened':
      return { ...state, form: action.form, error: null, notice: null };
    case 'closed':
      return { ...state, form: null, error: null };
    case 'fieldChanged':
      if (!state.form || !(action.field in state.form)) return state;
      return { ...state, form: { ...state.form, [action.field]: action.value } };
    case 'colourPicked':
      if (state.form?.kind !== 'milestoneColour') return state;
      return { ...state, form: { ...state.form, color: action.color } };
    case 'roleChanged':
      if (state.form?.kind !== 'person' && state.form?.kind !== 'editPerson') return state;
      return { ...state, form: { ...state.form, role: action.role } };
    case 'personChosen':
      if (state.form?.kind !== 'person') return state;
      return {
        ...state,
        form: {
          ...state.form,
          chosen: pickableNewcomers(state).find((each) => each.subject === action.subject) ?? null,
        },
      };
    case 'sponsorsChosen':
      if (state.form?.kind !== 'sponsors') return state;
      return { ...state, form: { ...state.form, chosen: action.subjects } };
    case 'ruleChanged':
      if (state.form?.kind !== 'sponsors') return state;
      return { ...state, form: { ...state.form, rule: action.rule } };
    case 'peopleLoaded':
      return { ...state, people: action.people };
    case 'ceilingLoaded':
      return { ...state, ceilings: { ...state.ceilings, [action.subject]: action.allows } };
    case 'botsLoaded':
      return { ...state, myBots: action.bots };
    case 'botChosen':
      if (state.form?.kind !== 'bot') return state;
      return { ...state, form: { ...state.form, chosen: action.agentId } };
    case 'sent':
      return { ...state, busy: true, error: null };
    case 'saved':
      return {
        ...state,
        project: action.project,
        form: null,
        busy: false,
        error: null,
        notice: action.notice ?? null,
      };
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

/**
 * A project as its tabs offer it. One that ended is read and not
 * changed, so everyone is offered what a stakeholder is: nothing to
 * edit. The server refuses the same (lib/projects/route-support.ts).
 */
export const asOffered = (project: ProjectView): ProjectView =>
  project.closed ? { ...project, myRole: 'stakeholder' } : project;

export interface ClosingOffers {
  /** Mark it completed or cancelled. */
  close: boolean;
  /** Open a closed one again. */
  reopen: boolean;
  /** Put a closed one away, or bring it back: what that press is called. */
  archive: 'Archive' | 'Bring back' | null;
}

/** What the project manager is offered about how the project ends; nobody else is offered any of it. */
export function closingOffers(project: Pick<ProjectView, 'myRole' | 'closed'>): ClosingOffers {
  const mine = canCloseProject(project.myRole);
  return {
    close: mine && project.closed === null,
    reopen: mine && project.closed !== null,
    archive: mine && project.closed ? (project.closed.archived ? 'Bring back' : 'Archive') : null,
  };
}

export interface DeliverableOffers {
  /** How far along this person may say it is; empty when that is not theirs to say. */
  statuses: DeliverableStatus[];
  /** Take it, as one nobody has. */
  take: boolean;
  /** Hand it in for a look: theirs to move, and not handed in or done yet. */
  handIn: boolean;
  /** Sign it off, or send it back with a note: handed in, and theirs to judge. */
  review: boolean;
  /** Tick off, or rewrite, what done looks like. */
  doneWhen: boolean;
  /** Say it is blocked, or (while it is) put right what is in the way. */
  block: boolean;
  /** Say a blocked one can move again. */
  unblock: boolean;
}

/** What this person may do with one deliverable, beyond what changing the plan allows. */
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
    block: deliverable.status !== 'done' && may({ status: 'blocked' }),
    unblock: deliverable.status === 'blocked' && may({ status: 'in_progress' }),
  };
}

export interface Moves {
  /** The place one step earlier, or null for the first. */
  earlier: number | null;
  /** The place one step later, or null for the last. */
  later: number | null;
}

/** Where the thing at `index` of `count` can go by one step, as the places a move asks for. */
export const movesAt = (index: number, count: number): Moves => ({
  earlier: index > 0 ? index - 1 : null,
  later: index >= 0 && index < count - 1 ? index + 1 : null,
});

/**
 * What picking a status on a deliverable does: blocked opens the form
 * that asks what is in the way, anything else is sent as picked.
 */
export function statusPick(
  projectId: string,
  deliverable: Pick<DeliverableView, 'id' | 'name' | 'blockedReason'>,
  status: DeliverableStatus
): { open: Form } | { call: Call } {
  return status === 'blocked'
    ? {
        open: {
          kind: 'blocked',
          id: deliverable.id,
          name: deliverable.name,
          reason: deliverable.blockedReason ?? '',
        },
      }
    : { call: calls(projectId).deliverable(deliverable.id, { status }) };
}

/** A deliverable and the milestone it is under, by id; null when the plan has none such. */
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

/** The list a deliverable's lines now make: a line that was there keeps its tick. */
export function doneWhenFrom(typed: string, before: readonly DoneWhenItem[]): DoneWhenItem[] {
  return linesOf(typed).map((text) => ({
    text,
    met: before.some((item) => item.text === text && item.met),
  }));
}

// ——— bots ———

/** Whether this person may bring a bot of theirs in: anyone who does work on the project. */
export const mayBringBot = (project: ProjectView, me: string): boolean =>
  bringBotRefusal(project.myRole, me, { ownerSubject: me }) === null;

/** This person's bots that are not on the project yet, for the bring-in form. */
export function bringable(state: ScreenState): MyBot[] {
  const on = new Set(state.project.bots.map((bot) => bot.agentId));
  return (state.myBots ?? []).filter((bot) => !on.has(bot.id));
}

/** Whether this person may take a bot off the project. */
export const mayRemoveBot = (project: ProjectView, me: string, bot: ProjectBotView): boolean =>
  removeBotRefusal(project.myRole, me, bot) === null;

export interface LeadOffers {
  /** Offered the rule at all: they do work here and have a bot on the project. */
  offered: boolean;
  /** Their bots take the lead on work given to them. */
  on: boolean;
}

/** This person's "my bots take the lead" rule on the project. */
export function leadOffers(project: ProjectView, me: string): LeadOffers {
  return {
    offered: mayBringBot(project, me) && project.bots.some((bot) => bot.broughtBy === me),
    on: project.members.find((member) => member.subject === me)?.botsLead ?? false,
  };
}

export interface HelperOffers {
  /** The bot the deliverable was handed to; null for none. */
  helper: ProjectBotView | null;
  /** The bots this person may hand it to: their own, when the deliverable is theirs; else empty. */
  options: ProjectBotView[];
  /** Why this person cannot ask the bot for work; null when they can. */
  askRefusal: string | null;
}

/** A deliverable's bot: which it is, who may hand the work over, and who may ask it. */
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

// ——— the charter ———

export interface CharterOffers {
  /** Start a version: "Write the charter" for the first, "Suggest a change" after; null when not offered. */
  write: 'Write the charter' | 'Suggest a change' | null;
  /** Change the open draft, or throw it away. */
  edit: boolean;
  /** Send the open draft to the sponsor; `sendRefusal` says why not when it is theirs but not ready. */
  send: boolean;
  sendRefusal: string | null;
  /** Say yes to it: a sponsor who has not yet, while it waits. */
  approve: boolean;
  /** Send it back with a note: a sponsor, while it waits. */
  sendBack: boolean;
  /** Approve it on the sponsors' behalf: the project manager, while it waits. */
  override: boolean;
  /** Name the sponsors and how many of them a charter needs. */
  sponsors: boolean;
}

/**
 * Where a waiting charter stands, in a line: "Waiting for Alan Turing",
 * "1 of 2 sponsors have said yes; it needs both", and so on.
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
  // A project that ended keeps its charter as it stood.
  const refusal = (step: CharterStep) =>
    project.closed ? 'This project has ended.' : charterRefusal(actor, project, step);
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

/**
 * The charter form as it opens: the open draft to go on with, else a
 * new version starting from the charter in force (a change to it), else
 * from nothing.
 */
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
  const removable = refusal(null) === null && project.closed === null;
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

/** Whom the open form gives a role to; null when it is no such form, or nobody is chosen yet. */
export function roleSubject(state: ScreenState): string | null {
  const { form } = state;
  if (form?.kind === 'person') return form.chosen?.subject ?? null;
  return form?.kind === 'editPerson' ? form.subject : null;
}

/**
 * The roles this person's permissions in the organization allow them
 * here; null while that is not known, when nothing is locked and the
 * server has the last word.
 */
export function allowsOf(state: ScreenState, subject: string): ProjectRole[] | null {
  const member = state.project.members.find((each) => each.subject === subject);
  return member?.allows ?? state.ceilings[subject] ?? null;
}

/**
 * The roles the open form offers, each locked when it is beyond what the
 * person may hold: the project manager sees the limit, and may ask an
 * administrator to lift it.
 */
export function roleChoices(state: ScreenState): { role: ProjectRole; locked: boolean }[] {
  const subject = roleSubject(state) ?? '';
  const allows = allowsOf(state, subject);
  return roleOptions(state.project, state.me, subject).map((role) => ({
    role,
    locked: allows !== null && !allows.includes(role),
  }));
}

/** Whether the role chosen in the open form is beyond the person: Save asks instead of giving. */
export function asksForMore(state: ScreenState): boolean {
  const { form } = state;
  if (form?.kind !== 'person' && form?.kind !== 'editPerson') return false;
  return roleChoices(state).some((choice) => choice.role === form.role && choice.locked);
}

/** The people the add-a-person form offers: nobody already on the project. */
export function pickableNewcomers(state: ScreenState): Person[] {
  const on = new Set(state.project.members.map((member) => member.subject));
  return state.people.filter((person) => !on.has(person.subject));
}

/** People on the project, as a person box lists them. */
export const pickableMembers = (members: readonly MemberView[]): PickablePerson[] =>
  // Someone deactivated stays on the project and is handed nothing new.
  members
    .filter((member) => !member.inactive)
    .map((member) => ({
      subject: member.subject,
      displayName: member.name,
      email: null,
      note: ROLE_LABEL[member.role],
    }));

// ——— what a form sends ———

export interface Call {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  body?: unknown;
  /** What the screen says once it is made, where the project itself shows no change. */
  done?: string;
}

/** Said once an ask for more access is on its way. */
export const ASKED = 'An administrator has been asked.';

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
    case 'close': {
      const note = form.note.trim();
      if (form.as === 'cancelled' && !note) return null;
      return {
        method: 'PATCH',
        url: `${base}/closing`,
        body: { close: form.as, note: note || null },
      };
    }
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
          startDate: day(form.startDate),
        },
      };
    case 'editDeliverable': {
      if (!form.name.trim()) return null;
      const under = findDeliverable(state.project, form.id)?.milestone.id;
      return {
        method: 'PATCH',
        url: `${base}/deliverables/${form.id}`,
        body: {
          name: form.name.trim(),
          ownerSubject: form.ownerSubject || null,
          dueDate: day(form.dueDate),
          startDate: day(form.startDate),
          // Sent only when it moves: it then goes last under its new milestone.
          ...(form.milestoneId !== under ? { milestoneId: form.milestoneId } : {}),
        },
      };
    }
    case 'assign':
      if (!form.ownerSubject) return null;
      return {
        method: 'PATCH',
        url: `${base}/deliverables/${form.id}`,
        body: { ownerSubject: form.ownerSubject },
      };
    case 'blocked':
      if (!form.reason.trim()) return null;
      return {
        method: 'PATCH',
        url: `${base}/deliverables/${form.id}`,
        body: { status: 'blocked', blockedReason: form.reason.trim() },
      };
    case 'person':
      if (!form.chosen) return null;
      if (asksForMore(state)) {
        return {
          method: 'POST',
          url: `${base}/access-requests`,
          body: { subject: form.chosen.subject, role: form.role },
          done: ASKED,
        };
      }
      return {
        method: 'PUT',
        url: `${base}/members`,
        body: { subject: form.chosen.subject, role: form.role, note: form.note.trim() || null },
      };
    case 'editPerson':
      if (asksForMore(state)) {
        return {
          method: 'POST',
          url: `${base}/access-requests`,
          body: { subject: form.subject, role: form.role },
          done: ASKED,
        };
      }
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
    case 'milestoneColour':
      return { method: 'PATCH', url: `${base}/milestones/${form.id}`, body: { color: form.color } };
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
    /** Put a milestone at a place in the plan, or a deliverable at one under its milestone. */
    moveMilestone: (id: string, position: number): Call => ({
      method: 'PATCH',
      url: `${base}/milestones/${id}`,
      body: { position },
    }),
    moveDeliverable: (id: string, position: number): Call => ({
      method: 'PATCH',
      url: `${base}/deliverables/${id}`,
      body: { position },
    }),
    removeMilestone: (id: string): Call => ({ method: 'DELETE', url: `${base}/milestones/${id}` }),
    /** Open a project that ended again, or put it away and bring it back. */
    reopenProject: (): Call => ({
      method: 'PATCH',
      url: `${base}/closing`,
      body: { reopen: true },
    }),
    archiveProject: (archive: boolean): Call => ({
      method: 'PATCH',
      url: `${base}/closing`,
      body: { archive },
    }),
    /** Make the project public, for anyone in the organization to follow, or private again. */
    setPublic: (on: boolean): Call => ({
      method: 'PATCH',
      url: base,
      body: { visibility: on ? 'public' : 'private' },
    }),
    /** This person's bots take the lead on work given to them, or stop. */
    botsLead: (lead: boolean): Call => ({ method: 'PATCH', url: `${base}/bots`, body: { lead } }),
    /** Send the draft to the sponsor, or (the sponsor) approve it. */
    charterStep: (id: string, step: 'send' | 'approve'): Call => ({
      method: 'PATCH',
      url: `${base}/charter/${id}`,
      body: { step },
    }),
  };
};
