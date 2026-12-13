/**
 * Projects (migration 239): a piece of work with a plan — milestones in
 * order, deliverables under them — and the people on it, each in one
 * role. Roles and statuses come back as stored; what a role may do, and
 * that a project keeps a manager, is apps/web/lib/projects' decision.
 * Days are `YYYY-MM-DD`.
 */

export interface ProjectRecord {
  id: string;
  /** Who started it. */
  ownerSubject: string;
  name: string;
  goal: string | null;
  targetDate: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectMemberRecord {
  projectId: string;
  subject: string;
  /** `manager`, `product_owner`, `contributor` or `stakeholder`, as stored. */
  role: string;
  /** A few words on what the person is there for. */
  note: string | null;
  addedBy: string;
  createdAt: Date;
}

export interface ProjectMilestoneRecord {
  id: string;
  projectId: string;
  name: string;
  dueDate: string | null;
  position: number;
  doneAt: Date | null;
}

export interface ProjectDeliverableRecord {
  id: string;
  projectId: string;
  milestoneId: string;
  name: string;
  /** Whose it is; null while it is nobody's. */
  ownerSubject: string | null;
  /** `not_started`, `in_progress`, `in_review` or `done`, as stored. */
  status: string;
  dueDate: string | null;
  position: number;
  updatedAt: Date;
}

export interface NewProjectMember {
  subject: string;
  role: string;
  note: string | null;
}

export interface NewDeliverable {
  name: string;
  ownerSubject: string | null;
  dueDate: string | null;
}

export interface NewMilestone {
  name: string;
  dueDate: string | null;
}

/** A project with its first plan: milestones in the order given, each with its deliverables. */
export interface NewProject {
  ownerSubject: string;
  name: string;
  goal: string | null;
  targetDate: string | null;
  /** Everyone on it, the person starting it included; each is recorded as added by them. */
  members: NewProjectMember[];
  milestones: (NewMilestone & { deliverables: NewDeliverable[] })[];
}

/** Absent fields stay. */
export interface ProjectPatch {
  name?: string;
  goal?: string | null;
  targetDate?: string | null;
}

/** Absent fields stay. */
export interface MilestonePatch {
  name?: string;
  dueDate?: string | null;
  /** When it was marked done, or null to open it again. */
  doneAt?: Date | null;
}

/** Absent fields stay. */
export interface DeliverablePatch {
  name?: string;
  ownerSubject?: string | null;
  status?: string;
  dueDate?: string | null;
}

/** Every change to a project's people or plan also bumps the project's `updatedAt`. */
export interface ProjectStore {
  get(projectId: string): Promise<ProjectRecord | null>;
  /** The projects a person is on, most recently updated first (ties by id). */
  listForMember(subject: string): Promise<ProjectRecord[]>;
  /** A new project with its people and first plan, all or nothing; its id. */
  create(project: NewProject): Promise<string>;
  /** Change a project by id; false when there is none. */
  update(projectId: string, patch: ProjectPatch): Promise<boolean>;
  /** Delete a project with its people and plan; false when there is none. */
  delete(projectId: string): Promise<boolean>;

  /** One person's membership of a project, or null. */
  member(projectId: string, subject: string): Promise<ProjectMemberRecord | null>;
  /** The people on these projects, by project, then oldest first (ties by subject). */
  listMembers(projectIds: string[]): Promise<ProjectMemberRecord[]>;
  /** Add a person, or change the role and note of one already on it (who added them stays). */
  putMember(projectId: string, member: NewProjectMember & { addedBy: string }): Promise<void>;
  /** Take a person off; their deliverables become nobody's. False when they were not on it. */
  removeMember(projectId: string, subject: string): Promise<boolean>;

  /** These projects' milestones, by project, then in plan order (ties by id). */
  listMilestones(projectIds: string[]): Promise<ProjectMilestoneRecord[]>;
  /** A milestone at the end of the plan; its id. */
  addMilestone(projectId: string, milestone: NewMilestone): Promise<string>;
  /** Change one of a project's milestones; false when it has no such milestone. */
  updateMilestone(projectId: string, milestoneId: string, patch: MilestonePatch): Promise<boolean>;
  /** Delete one of a project's milestones with its deliverables; false when it has none such. */
  deleteMilestone(projectId: string, milestoneId: string): Promise<boolean>;

  /** These projects' deliverables, by project and milestone, then in order (ties by id). */
  listDeliverables(projectIds: string[]): Promise<ProjectDeliverableRecord[]>;
  /** A deliverable at the end of one of a project's milestones; its id, or null when the project has no such milestone. */
  addDeliverable(
    projectId: string,
    milestoneId: string,
    deliverable: NewDeliverable
  ): Promise<string | null>;
  /** Change one of a project's deliverables; false when it has none such. */
  updateDeliverable(
    projectId: string,
    deliverableId: string,
    patch: DeliverablePatch
  ): Promise<boolean>;
  /** Delete one of a project's deliverables; false when it has none such. */
  deleteDeliverable(projectId: string, deliverableId: string): Promise<boolean>;
}
