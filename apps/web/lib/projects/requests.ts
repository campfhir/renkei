/**
 * What the project routes accept, read out of a request body: a new
 * project with its people and first plan, a member, a milestone, a
 * deliverable. Each reader answers the thing it read or the sentence the
 * route sends back; nothing here touches the store, so who the people
 * are, and whether the caller may ask at all, is still the route's.
 */

import { isDecisionRule, type DecisionRule } from './decisions';
import { isRecord, isString } from '@renkei/guards';
import { isUuid } from '@/lib/uuid';
import { BOT_FOCUS_MAX_CHARS, BOT_TASK_MAX_CHARS } from './bots';
import {
  CHARTER_LINE_MAX_CHARS,
  CHARTER_NOTE_MAX_CHARS,
  isApprovalRule,
  readCharterText,
  type ApprovalRule,
  type CharterText,
} from './charter';
import { isMilestoneColour, parseDay } from './plan';
import {
  isDeliverableStatus,
  isProjectRole,
  type DeliverableChange,
  type ProjectRole,
} from './roles';
import { readDoneWhen, REVIEW_NOTE_MAX_CHARS } from './sign-off';

export const PROJECT_NAME_MAX_CHARS = 200;
export const PROJECT_GOAL_MAX_CHARS = 2_000;
export const MEMBER_NOTE_MAX_CHARS = 120;
export const MAX_MEMBERS = 100;
export const MAX_MILESTONES = 50;
export const MAX_DELIVERABLES_PER_MILESTONE = 100;
export const BLOCKED_REASON_MAX_CHARS = 500;

export type Read<T> = { ok: true; value: T } | { ok: false; error: string };

const refuse = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Trimmed text of at most `max` characters; null for anything else, or nothing. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, max) || null;
}

/** A day field: absent stays undefined, null or empty clears, anything else must be a day. */
function dayField(value: unknown): Read<string | null | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === '') return { ok: true, value: null };
  const day = parseDay(value);
  return day ? { ok: true, value: day } : refuse('Give dates as a day, like 2027-03-12.');
}

const NOT_A_PLACE = 'Give its place in the order as a whole number, counted from 0.';

/** A place in an order: absent stays undefined, a whole number from 0 is itself, anything else null. */
function placeField(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export interface MemberRequest {
  subject: string;
  role: ProjectRole;
  note: string | null;
}

export function readMember(body: unknown): Read<MemberRequest> {
  if (!isRecord(body) || typeof body.subject !== 'string' || !body.subject)
    return refuse('Say who to add.');
  if (!isProjectRole(body.role)) return refuse('Choose a role for them.');
  return {
    ok: true,
    value: {
      subject: body.subject,
      role: body.role,
      note: text(body.note, MEMBER_NOTE_MAX_CHARS),
    },
  };
}

export interface MilestoneRequest {
  name: string;
  dueDate: string | null;
}

export function readMilestone(body: unknown): Read<MilestoneRequest> {
  if (!isRecord(body)) return refuse('Give the milestone a name.');
  const name = text(body.name, PROJECT_NAME_MAX_CHARS);
  if (!name) return refuse('Give the milestone a name.');
  const due = dayField(body.dueDate);
  if (!due.ok) return due;
  return { ok: true, value: { name, dueDate: due.value ?? null } };
}

export interface MilestoneChange {
  name?: string;
  dueDate?: string | null;
  done?: boolean;
  /** Where in the plan it now comes, counted from 0. */
  position?: number;
  /** The colour it is drawn in on the timeline; null gives it back its turn. */
  color?: number | null;
}

export function readMilestoneChange(body: unknown): Read<MilestoneChange> {
  if (!isRecord(body)) return refuse('Nothing to change.');
  const change: MilestoneChange = {};
  if (body.name !== undefined) {
    const name = text(body.name, PROJECT_NAME_MAX_CHARS);
    if (!name) return refuse('The name cannot be empty.');
    change.name = name;
  }
  const due = dayField(body.dueDate);
  if (!due.ok) return due;
  if (due.value !== undefined) change.dueDate = due.value;
  if (typeof body.done === 'boolean') change.done = body.done;
  const position = placeField(body.position);
  if (position === null) return refuse(NOT_A_PLACE);
  if (position !== undefined) change.position = position;
  if (body.color !== undefined) {
    if (body.color !== null && !isMilestoneColour(body.color))
      return refuse('That is not one of the colours.');
    change.color = body.color;
  }
  return Object.keys(change).length > 0
    ? { ok: true, value: change }
    : refuse('Nothing to change.');
}

export interface DeliverableRequest {
  milestoneId: string;
  name: string;
  ownerSubject: string | null;
  dueDate: string | null;
  startDate: string | null;
}

export function readDeliverable(body: unknown): Read<DeliverableRequest> {
  if (!isRecord(body) || typeof body.milestoneId !== 'string')
    return refuse('Say which milestone it belongs to.');
  const name = text(body.name, PROJECT_NAME_MAX_CHARS);
  if (!name) return refuse('Give the deliverable a name.');
  const due = dayField(body.dueDate);
  if (!due.ok) return due;
  const start = dayField(body.startDate);
  if (!start.ok) return start;
  return {
    ok: true,
    value: {
      startDate: start.value ?? null,
      milestoneId: body.milestoneId,
      name,
      ownerSubject:
        typeof body.ownerSubject === 'string' && body.ownerSubject ? body.ownerSubject : null,
      dueDate: due.value ?? null,
    },
  };
}

/** A deliverable sent back: `{ sendBack: note }`, the note saying what is missing. */
export function readSendBack(body: unknown): Read<string> | null {
  if (!isRecord(body) || body.sendBack === undefined) return null;
  const note = text(body.sendBack, REVIEW_NOTE_MAX_CHARS);
  return note ? { ok: true, value: note } : refuse('Say what is missing, so they know what to do.');
}

/** `{ helper }`: the bot to put on a deliverable, or null to take it off. Null when the body is not that. */
export function readHelper(body: unknown): { agentId: string | null } | null {
  if (!isRecord(body) || body.helper === undefined) return null;
  return { agentId: typeof body.helper === 'string' && body.helper ? body.helper : null };
}

/** `{ agentId }`: a bot named by id; null for anything else. */
export function readBot(body: unknown): string | null {
  return isRecord(body) && typeof body.agentId === 'string' && isUuid(body.agentId)
    ? body.agentId
    : null;
}

/** `{ focus }`: what a bot is on the project for; undefined when the body does not say. */
export function readBotFocus(body: unknown): string | null | undefined {
  if (!isRecord(body) || body.focus === undefined) return undefined;
  return text(body.focus, BOT_FOCUS_MAX_CHARS);
}

/** `{ lead }`: a person's "my bots take the lead" rule, on or off; null for anything else. */
export function readBotsLead(body: unknown): boolean | null {
  return isRecord(body) && typeof body.lead === 'boolean' ? body.lead : null;
}

/** `{ task }`: what a bot is asked for, trimmed; refused when empty or too long. */
export function readBotTask(body: unknown): Read<string> {
  const task = isRecord(body) && typeof body.task === 'string' ? body.task.trim() : '';
  if (!task) return refuse('Say what you want the bot to do.');
  if (task.length > BOT_TASK_MAX_CHARS)
    return refuse(`Keep it under ${BOT_TASK_MAX_CHARS.toLocaleString('en-US')} characters.`);
  return { ok: true, value: task };
}

export interface DeliverableMove {
  /** The milestone it now belongs under; absent keeps its own. */
  milestoneId?: string;
  /** Where under that milestone it comes, counted from 0; absent is last. */
  position?: number;
}

/**
 * `{ position }` moves a deliverable within its milestone, `{ milestoneId }`
 * to the end of another, both to a place in another. Null when the body
 * is not a move.
 */
export function readDeliverableMove(body: unknown): Read<DeliverableMove> | null {
  if (!isRecord(body) || (body.position === undefined && body.milestoneId === undefined))
    return null;
  const position = placeField(body.position);
  if (position === null) return refuse(NOT_A_PLACE);
  if (body.milestoneId !== undefined && !(isString(body.milestoneId) && isUuid(body.milestoneId)))
    return refuse('Pick the milestone it belongs under.');
  return {
    ok: true,
    value: {
      ...(isString(body.milestoneId) ? { milestoneId: body.milestoneId } : {}),
      ...(position === undefined ? {} : { position }),
    },
  };
}

const NO_REASON = 'Say what is in the way, so someone can clear it.';

export function readDeliverableChange(body: unknown): Read<DeliverableChange> {
  if (!isRecord(body)) return refuse('Nothing to change.');
  const change: DeliverableChange = {};
  if (body.doneWhen !== undefined) {
    const doneWhen = readDoneWhen(body.doneWhen);
    if (!doneWhen) return refuse('Give what done looks like as a list.');
    change.doneWhen = doneWhen;
  }
  if (body.name !== undefined) {
    const name = text(body.name, PROJECT_NAME_MAX_CHARS);
    if (!name) return refuse('The name cannot be empty.');
    change.name = name;
  }
  if (body.ownerSubject === null) change.ownerSubject = null;
  else if (typeof body.ownerSubject === 'string' && body.ownerSubject)
    change.ownerSubject = body.ownerSubject;
  if (body.status !== undefined) {
    if (!isDeliverableStatus(body.status)) return refuse('That is not a status.');
    change.status = body.status;
  }
  if (body.blockedReason !== undefined) {
    const reason = text(body.blockedReason, BLOCKED_REASON_MAX_CHARS);
    if (!reason) return refuse(NO_REASON);
    change.blockedReason = reason;
  }
  if (change.status === 'blocked' && !change.blockedReason) return refuse(NO_REASON);
  if (change.blockedReason && change.status !== undefined && change.status !== 'blocked')
    return refuse('Only blocked work says what is in the way.');
  const due = dayField(body.dueDate);
  if (!due.ok) return due;
  if (due.value !== undefined) change.dueDate = due.value;
  const start = dayField(body.startDate);
  if (!start.ok) return start;
  if (start.value !== undefined) change.startDate = start.value;
  return Object.keys(change).length > 0
    ? { ok: true, value: change }
    : refuse('Nothing to change.');
}

export interface ProjectChange {
  name?: string;
  goal?: string | null;
  targetDate?: string | null;
  /** Who says yes to the charter: all of them, as the list should now read. */
  sponsors?: string[];
  /** How many of them a charter needs. */
  charterApproval?: ApprovalRule;
  /** Who can find it: `public` is anyone in the organization. */
  visibility?: 'private' | 'public';
  /** How a decision is accepted, and whether stakeholders vote. */
  decisionRule?: DecisionRule;
  stakeholdersVote?: boolean;
}

export function readProjectChange(body: unknown): Read<ProjectChange> {
  if (!isRecord(body)) return refuse('Nothing to change.');
  const change: ProjectChange = {};
  if (body.name !== undefined) {
    const name = text(body.name, PROJECT_NAME_MAX_CHARS);
    if (!name) return refuse('The name cannot be empty.');
    change.name = name;
  }
  if (body.goal !== undefined) change.goal = text(body.goal, PROJECT_GOAL_MAX_CHARS);
  if (body.sponsors !== undefined) {
    if (!Array.isArray(body.sponsors) || !body.sponsors.every(isString))
      return refuse('Give the sponsors as a list of people.');
    change.sponsors = [...new Set(body.sponsors)].slice(0, MAX_MEMBERS);
  }
  if (body.charterApproval !== undefined) {
    if (!isApprovalRule(body.charterApproval)) return refuse('That is not a way to approve.');
    change.charterApproval = body.charterApproval;
  }
  if (body.visibility !== undefined) {
    if (body.visibility !== 'private' && body.visibility !== 'public')
      return refuse('A project is private or public.');
    change.visibility = body.visibility;
  }
  if (body.decisionRule !== undefined) {
    if (!isDecisionRule(body.decisionRule)) return refuse('That is not a way to decide.');
    change.decisionRule = body.decisionRule;
  }
  if (typeof body.stakeholdersVote === 'boolean') change.stakeholdersVote = body.stakeholdersVote;
  const target = dayField(body.targetDate);
  if (!target.ok) return target;
  if (target.value !== undefined) change.targetDate = target.value;
  return Object.keys(change).length > 0
    ? { ok: true, value: change }
    : refuse('Nothing to change.');
}

export interface NewProjectRequest {
  name: string;
  goal: string | null;
  targetDate: string | null;
  /** The other people on it; whoever starts it is its project manager without being listed. */
  members: MemberRequest[];
  milestones: (MilestoneRequest & { deliverables: string[] })[];
}

/**
 * A new project. A person listed twice is on it once, in the role given
 * last; a milestone or a deliverable with no name is left out.
 */
export function readNewProject(body: unknown): Read<NewProjectRequest> {
  if (!isRecord(body)) return refuse('Give the project a name.');
  const name = text(body.name, PROJECT_NAME_MAX_CHARS);
  if (!name) return refuse('Give the project a name.');
  const target = dayField(body.targetDate);
  if (!target.ok) return target;

  const members = new Map<string, MemberRequest>();
  for (const entry of Array.isArray(body.members) ? body.members : []) {
    const member = readMember(entry);
    if (!member.ok) return member;
    members.set(member.value.subject, member.value);
  }
  if (members.size > MAX_MEMBERS) return refuse(`A project holds at most ${MAX_MEMBERS} people.`);

  const milestones: NewProjectRequest['milestones'] = [];
  for (const entry of Array.isArray(body.milestones) ? body.milestones : []) {
    if (!isRecord(entry) || !text(entry.name, PROJECT_NAME_MAX_CHARS)) continue;
    const milestone = readMilestone(entry);
    if (!milestone.ok) return milestone;
    const deliverables = (Array.isArray(entry.deliverables) ? entry.deliverables : [])
      .map((item) => text(item, PROJECT_NAME_MAX_CHARS))
      .filter((item) => item !== null);
    if (deliverables.length > MAX_DELIVERABLES_PER_MILESTONE)
      return refuse(`A milestone holds at most ${MAX_DELIVERABLES_PER_MILESTONE} deliverables.`);
    milestones.push({ ...milestone.value, deliverables });
  }
  if (milestones.length > MAX_MILESTONES)
    return refuse(`A plan holds at most ${MAX_MILESTONES} milestones.`);

  return {
    ok: true,
    value: {
      name,
      goal: text(body.goal, PROJECT_GOAL_MAX_CHARS),
      targetDate: target.value ?? null,
      members: [...members.values()],
      milestones,
    },
  };
}

/** A charter version as written: its text and, for a change to one in force, what it changes. */
export interface CharterDraft {
  text: CharterText;
  summary: string | null;
}

export function readCharterDraft(body: unknown): Read<CharterDraft> {
  const charter = isRecord(body) ? readCharterText(body.text) : null;
  if (!isRecord(body) || !charter) return refuse('Send the charter’s text.');
  return {
    ok: true,
    value: { text: charter, summary: text(body.summary, CHARTER_LINE_MAX_CHARS) },
  };
}

/** What is done with a charter version: sent to the sponsor, approved, or sent back with a note. */
export type CharterDecision =
  | { step: 'send' }
  | { step: 'approve' }
  | { step: 'override' }
  | { step: 'sendBack'; note: string };

export function readCharterDecision(body: unknown): Read<CharterDecision> | null {
  if (!isRecord(body) || body.step === undefined) return null;
  if (body.step === 'send' || body.step === 'approve' || body.step === 'override')
    return { ok: true, value: { step: body.step } };
  if (body.step !== 'sendBack') return refuse('That is not something done with a charter.');
  const note = text(body.note, CHARTER_NOTE_MAX_CHARS);
  return note
    ? { ok: true, value: { step: 'sendBack', note } }
    : refuse('Say what should change, so they know what to do.');
}
