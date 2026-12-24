/**
 * The five roles a person can have on a project, and what each may do.
 * One place for it: the routes refuse by these rules and the screens
 * hide by them, so the two cannot disagree.
 *
 * A deliverable that cannot move is blocked, with what is in the way:
 * whoever may move it along says so, and moving it on clears it.
 *
 * A project manager runs the plan and the people. A product owner
 * decides what is in and out, so changes the plan too, but not who is on
 * the project. A contributor does the work: they move their own
 * deliverables along, and may take one that is nobody's. A stakeholder
 * reads along, changes nothing, and has a say on decisions. A follower
 * reads less — the plan, updates, the FAQ and the decision log — asks
 * like anyone, and has no vote.
 */

export const PROJECT_ROLES = [
  'manager',
  'product_owner',
  'contributor',
  'stakeholder',
  'follower',
] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

export const DELIVERABLE_STATUSES = [
  'not_started',
  'in_progress',
  'blocked',
  'in_review',
  'done',
] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];

export const ROLE_LABEL: Record<ProjectRole, string> = {
  manager: 'Project manager',
  product_owner: 'Product owner',
  contributor: 'Contributor',
  stakeholder: 'Stakeholder',
  follower: 'Follower',
};

/** What the role is for, in a line. */
export const ROLE_PURPOSE: Record<ProjectRole, string> = {
  manager: 'Runs the plan: dates, who does what, and who is on the project.',
  product_owner: 'Decides what is in and out, and keeps the plan honest.',
  contributor: 'Do the work, and keep their own deliverables up to date.',
  stakeholder: 'Follow along. They see the plan but cannot hand out or change work.',
  follower: 'Read the plan, updates, FAQ and decisions. They can ask, and do not vote.',
};

export const STATUS_LABEL: Record<DeliverableStatus, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  blocked: 'Blocked',
  in_review: 'Ready for a look',
  done: 'Done',
};

export function isProjectRole(value: unknown): value is ProjectRole {
  return PROJECT_ROLES.some((role) => role === value);
}

export function isDeliverableStatus(value: unknown): value is DeliverableStatus {
  return DELIVERABLE_STATUSES.some((status) => status === value);
}

/** Milestones, dates, deliverables and who each belongs to; the project's own name and goal. */
export const canChangePlan = (role: ProjectRole): boolean =>
  role === 'manager' || role === 'product_owner';

/** Adding people, changing their roles, taking them off; deleting the project. */
export const canManagePeople = (role: ProjectRole): boolean => role === 'manager';

/** The people who do the project's work and decide on it. */
export const isTeam = (role: ProjectRole): boolean =>
  role === 'manager' || role === 'product_owner' || role === 'contributor';

/** A stakeholder or a follower: they read the project and change nothing on it. */
export const readsAlong = (role: ProjectRole): boolean => !isTeam(role);

/** Risks, the charter and the files are for the people on the project, not its followers. */
export const seesInside = (role: ProjectRole): boolean => role !== 'follower';

/** Whether a deliverable can be this person's: the team does the work. */
export const canOwnWork = (role: ProjectRole): boolean => isTeam(role);

/** What a person is asking to change about one deliverable. */
export interface DeliverableChange {
  name?: string;
  ownerSubject?: string | null;
  status?: DeliverableStatus;
  /** What is in the way: said when it is made blocked, or put right while it is. */
  blockedReason?: string;
  dueDate?: string | null;
  /** When work on it starts, for the timeline. */
  startDate?: string | null;
  /** What done looks like: the whole list, as it should now read. */
  doneWhen?: { text: string; met: boolean }[];
}

/**
 * Why this person may not make this change to a deliverable, or null when
 * they may. Done is a sign-off: only whoever signs work off (`signs`,
 * sign-off.ts says who) makes a deliverable done or opens a done one
 * again. Otherwise whoever changes the plan may change anything. A
 * contributor may move their own deliverable along, up to handing it in,
 * and may take one nobody has; its name, its date and whose it is
 * otherwise are the plan's.
 */
export function deliverableChangeRefusal(
  role: ProjectRole,
  subject: string,
  deliverable: { ownerSubject: string | null; status: string },
  change: DeliverableChange,
  signs: boolean
): string | null {
  if (readsAlong(role)) return 'Stakeholders follow the plan but do not change it.';
  if (change.status !== undefined && change.status !== deliverable.status && !signs) {
    if (change.status === 'done') return 'Done means signed off. Hand it in for a look instead.';
    if (deliverable.status === 'done')
      return 'This was signed off. Whoever signed it off can open it again.';
  }
  if (canChangePlan(role)) return null;
  if (change.name !== undefined || change.dueDate !== undefined || change.startDate !== undefined)
    return 'Only the project manager and product owner change names and dates.';
  if (change.ownerSubject !== undefined) {
    const taking = deliverable.ownerSubject === null && change.ownerSubject === subject;
    if (!taking) return 'Only the project manager and product owner hand out work.';
  }
  if (
    change.status !== undefined ||
    change.doneWhen !== undefined ||
    change.blockedReason !== undefined
  ) {
    const mine = deliverable.ownerSubject === subject || change.ownerSubject === subject;
    if (!mine) return 'This deliverable belongs to someone else.';
  }
  return null;
}

interface Member {
  subject: string;
  role: ProjectRole;
}

/**
 * Why this person may not give `target` the role `role` (null takes them
 * off the project), or null when they may. The manager decides who is on
 * a project; anyone may leave; and a project keeps a manager.
 */
export function memberChangeRefusal(
  members: readonly Member[],
  actor: string,
  target: string,
  role: ProjectRole | null
): string | null {
  const acting = members.find((member) => member.subject === actor);
  if (!acting) return 'You are not on this project.';
  const leaving = role === null && target === actor;
  if (!leaving && !canManagePeople(acting.role))
    return 'Only the project manager adds people and changes roles.';
  const current = members.find((member) => member.subject === target);
  if (role === null && !current) return 'That person is not on this project.';
  const lastManager =
    current?.role === 'manager' &&
    members.filter((member) => member.role === 'manager').length === 1;
  if (lastManager && role !== 'manager')
    return 'A project needs a project manager. Make someone else one first.';
  return null;
}
