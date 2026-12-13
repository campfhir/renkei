import type { Selectable } from 'kysely';
import type {
  ProjectDeliverables,
  ProjectMembers,
  ProjectMilestones,
  Projects,
} from '../../../db.types';
import type {
  DeliverablePatch,
  MilestonePatch,
  ProjectDeliverableRecord,
  ProjectMemberRecord,
  ProjectMilestoneRecord,
  ProjectPatch,
  ProjectRecord,
} from './types';

export function projectFromRow(row: Selectable<Projects>): ProjectRecord {
  return {
    id: row.id,
    ownerSubject: row.owner_subject,
    name: row.name,
    goal: row.goal,
    targetDate: row.target_date,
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
    position: row.position,
    updatedAt: new Date(row.updated_at),
  };
}

export function projectPatchValues(patch: ProjectPatch) {
  return {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.goal !== undefined ? { goal: patch.goal } : {}),
    ...(patch.targetDate !== undefined ? { target_date: patch.targetDate } : {}),
  };
}

export function milestonePatchValues(patch: MilestonePatch) {
  return {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
    ...(patch.doneAt !== undefined ? { done_at: patch.doneAt } : {}),
  };
}

export function deliverablePatchValues(patch: DeliverablePatch) {
  return {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.ownerSubject !== undefined ? { owner_subject: patch.ownerSubject } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
  };
}
