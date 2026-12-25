import type { Selectable } from 'kysely';
import type {
  ProjectCharters,
  ProjectDeliverables,
  ProjectMembers,
  ProjectMilestones,
  Projects,
} from '../../../db.types';
import type {
  CharterPatch,
  DeliverablePatch,
  MilestonePatch,
  ProjectCharterRecord,
  ProjectDeliverableRecord,
  ProjectMemberRecord,
  ProjectMilestoneRecord,
  ProjectPatch,
  ProjectRecord,
  RiskPatch,
} from './types';

export function projectFromRow(row: Selectable<Projects>): ProjectRecord {
  return {
    id: row.id,
    ownerSubject: row.owner_subject,
    name: row.name,
    goal: row.goal,
    targetDate: row.target_date,
    charterApproval: row.charter_approval,
    closedAs: row.closed_as,
    closedAt: row.closed_at ? new Date(row.closed_at) : null,
    closedBy: row.closed_by,
    closingNote: row.closing_note,
    archivedAt: row.archived_at ? new Date(row.archived_at) : null,
    visibility: row.visibility,
    decisionRule: row.decision_rule,
    stakeholdersVote: row.stakeholders_vote,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function memberFromRow(row: Selectable<ProjectMembers>): ProjectMemberRecord {
  return {
    projectId: row.project_id,
    subject: row.subject,
    role: row.role,
    note: row.note,
    sponsor: row.sponsor,
    botsLead: row.bots_lead,
    addedBy: row.added_by,
    createdAt: new Date(row.created_at),
  };
}

export function milestoneFromRow(row: Selectable<ProjectMilestones>): ProjectMilestoneRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    dueDate: row.due_date,
    position: row.position,
    doneAt: row.done_at ? new Date(row.done_at) : null,
    color: row.color,
  };
}

export function deliverableFromRow(row: Selectable<ProjectDeliverables>): ProjectDeliverableRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    milestoneId: row.milestone_id,
    name: row.name,
    ownerSubject: row.owner_subject,
    status: row.status,
    dueDate: row.due_date,
    startDate: row.start_date,
    position: row.position,
    doneWhen: row.done_when,
    handedInAt: row.handed_in_at ? new Date(row.handed_in_at) : null,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : null,
    reviewNote: row.review_note,
    helperAgentId: row.helper_agent_id,
    blockedReason: row.blocked_reason,
    updatedAt: new Date(row.updated_at),
  };
}

export function charterFromRow(
  row: Selectable<ProjectCharters>,
  approvedBy: string[]
): ProjectCharterRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    version: row.version,
    status: row.status,
    body: row.body,
    summary: row.summary,
    authorSubject: row.author_subject,
    sentAt: row.sent_at ? new Date(row.sent_at) : null,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at ? new Date(row.decided_at) : null,
    note: row.note,
    approvedBy,
    override: row.override,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

export function projectPatchValues(patch: ProjectPatch) {
  return {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.goal !== undefined ? { goal: patch.goal } : {}),
    ...(patch.targetDate !== undefined ? { target_date: patch.targetDate } : {}),
    ...(patch.charterApproval !== undefined ? { charter_approval: patch.charterApproval } : {}),
    ...(patch.ownerSubject !== undefined ? { owner_subject: patch.ownerSubject } : {}),
    ...(patch.closedAs !== undefined ? { closed_as: patch.closedAs } : {}),
    ...(patch.closedAt !== undefined ? { closed_at: patch.closedAt } : {}),
    ...(patch.closedBy !== undefined ? { closed_by: patch.closedBy } : {}),
    ...(patch.closingNote !== undefined ? { closing_note: patch.closingNote } : {}),
    ...(patch.archivedAt !== undefined ? { archived_at: patch.archivedAt } : {}),
    ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
    ...(patch.decisionRule !== undefined ? { decision_rule: patch.decisionRule } : {}),
    ...(patch.stakeholdersVote !== undefined ? { stakeholders_vote: patch.stakeholdersVote } : {}),
  };
}

export function riskPatchValues(patch: RiskPatch) {
  return {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.severity !== undefined ? { severity: patch.severity } : {}),
    ...(patch.likelihood !== undefined ? { likelihood: patch.likelihood } : {}),
    ...(patch.plan !== undefined ? { plan: patch.plan } : {}),
    ...(patch.ownerSubject !== undefined ? { owner_subject: patch.ownerSubject } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.resolution !== undefined ? { resolution: patch.resolution } : {}),
    ...(patch.resolvedBy !== undefined ? { resolved_by: patch.resolvedBy } : {}),
    ...(patch.resolvedAt !== undefined ? { resolved_at: patch.resolvedAt } : {}),
  };
}

export function milestonePatchValues(patch: MilestonePatch) {
  return {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
    ...(patch.doneAt !== undefined ? { done_at: patch.doneAt } : {}),
    ...(patch.color !== undefined ? { color: patch.color } : {}),
  };
}

export function deliverablePatchValues(patch: DeliverablePatch) {
  return {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.ownerSubject !== undefined ? { owner_subject: patch.ownerSubject } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
    ...(patch.startDate !== undefined ? { start_date: patch.startDate } : {}),
    ...(patch.doneWhen !== undefined ? { done_when: patch.doneWhen } : {}),
    ...(patch.handedInAt !== undefined ? { handed_in_at: patch.handedInAt } : {}),
    ...(patch.reviewedBy !== undefined ? { reviewed_by: patch.reviewedBy } : {}),
    ...(patch.reviewedAt !== undefined ? { reviewed_at: patch.reviewedAt } : {}),
    ...(patch.reviewNote !== undefined ? { review_note: patch.reviewNote } : {}),
    ...(patch.helperAgentId !== undefined ? { helper_agent_id: patch.helperAgentId } : {}),
    ...(patch.blockedReason !== undefined ? { blocked_reason: patch.blockedReason } : {}),
  };
}

export function charterPatchValues(patch: CharterPatch) {
  return {
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.body !== undefined ? { body: patch.body } : {}),
    ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
    ...(patch.sentAt !== undefined ? { sent_at: patch.sentAt } : {}),
    ...(patch.decidedBy !== undefined ? { decided_by: patch.decidedBy } : {}),
    ...(patch.decidedAt !== undefined ? { decided_at: patch.decidedAt } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.override !== undefined ? { override: patch.override } : {}),
  };
}
