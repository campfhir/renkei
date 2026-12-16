/**
 * invariant: roles and statuses come back as stored; what a role may do, that
 * a project keeps a manager, and who signs what off is apps/web/lib/projects'
 * decision. Days are `YYYY-MM-DD`. A charter's body, summary and note, and a
 * deliverable's `doneWhen` and `reviewNote`, are sealed by the caller under
 * the project's key: here they are text, kept as given.
 */

export interface ProjectRecord {
  id: string;
  ownerSubject: string;
  name: string;
  goal: string | null;
  targetDate: string | null;
  /** invariant: how many sponsors a charter needs: `any`, `majority` or `all`, as stored. */
  charterApproval: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectMemberRecord {
  projectId: string;
  subject: string;
  /** invariant: `manager`, `product_owner`, `contributor` or `stakeholder`, as stored. */
  role: string;
  note: string | null;
  /** invariant: a sponsor is one of the people who say yes to the project's charter. */
  sponsor: boolean;
  /**
   * invariant: the person's own rule here: work that lands with them goes
   * straight to one of their bots.
   */
  botsLead: boolean;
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
  ownerSubject: string | null;
  /** invariant: `not_started`, `in_progress`, `in_review` or `done`, as stored. */
  status: string;
  dueDate: string | null;
  position: number;
  doneWhen: string | null;
  handedInAt: Date | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  helperAgentId: string | null;
  updatedAt: Date;
}

export interface ProjectBotRecord {
  projectId: string;
  agentId: string;
  broughtBy: string;
  focus: string | null;
  createdAt: Date;
}

/** invariant: one ask is one agent run. */
export interface ProjectBotAskRecord {
  runId: string;
  projectId: string;
  deliverableId: string;
  agentId: string;
  askedBy: string;
  /** invariant: sealed by the caller. */
  task: string;
  createdAt: Date;
}

export type NewProjectBotAsk = Omit<ProjectBotAskRecord, 'createdAt'>;

export interface ProjectCharterRecord {
  id: string;
  projectId: string;
  /** invariant: 1 for a project's first charter, one more for each after. */
  version: number;
  /** invariant: `draft`, `waiting` (for the sponsor) or `approved`, as stored. */
  status: string;
  body: string;
  summary: string | null;
  authorSubject: string;
  sentAt: Date | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  note: string | null;
  /**
   * invariant: the sponsors who have said yes to it while it waits, first
   * first (ties by subject).
   */
  approvedBy: string[];
  /** invariant: true when the project manager approved it on the sponsors' behalf. */
  override: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectRequestRecord {
  id: string;
  projectId: string;
  askedBy: string;
  /** invariant: sealed by the application. */
  body: string;
  /** invariant: open, accepted, answered or declined. */
  status: string;
  answeredBy: string | null;
  answeredAt: Date | null;
  note: string | null;
  /** invariant: null unless the request was accepted and the deliverable it became still exists. */
  deliverableId: string | null;
  createdAt: Date;
}

export interface ProjectRequestAnswer {
  status: string;
  answeredBy: string;
  answeredAt: Date;
  note: string | null;
  deliverableId: string | null;
}

export interface ProjectUpdateRecord {
  id: string;
  projectId: string;
  /** invariant: draft or posted. */
  status: string;
  /** invariant: sealed by the application. */
  body: string;
  periodStart: string;
  periodEnd: string;
  draftedBy: string;
  draftedByAgentId: string | null;
  postedBy: string | null;
  postedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectUpdateDraft {
  body: string;
  periodStart: string;
  periodEnd: string;
  draftedBy: string;
  draftedByAgentId: string | null;
}

export interface ProjectFileRecord {
  projectId: string;
  artifactId: string;
  addedBy: string;
  createdAt: Date;
  /**
   * invariant: the transfer copying it to the project's SharePoint folder;
   * null when none has been started.
   */
  moveTransferId: string | null;
}

export interface ProjectFolder {
  /** vendor: the document library, as Graph names it. */
  driveId: string;
  /** vendor: the folder's item in that library. */
  folderId: string;
  siteName: string;
  libraryName: string;
  /** invariant: the path inside the library; empty for the library's top. */
  folderPath: string;
  webUrl: string;
}

export interface ProjectFolderRecord extends ProjectFolder {
  projectId: string;
  setBy: string;
  setAt: Date;
}

/** invariant: the file as it was when it was added. */
export interface NewProjectSharePointFile {
  driveId: string;
  itemId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  webUrl: string;
  addedBy: string;
}

/** invariant: written by the organization's model, or by a person after it. */
export interface ProjectFileDetails {
  title: string | null;
  description: string | null;
  tags: string[];
}

export interface ProjectSharePointFileRecord extends NewProjectSharePointFile, ProjectFileDetails {
  id: string;
  projectId: string;
  createdAt: Date;
  /** invariant: where describing it stands: `pending`, `running`, `done`, `failed` or `none`. */
  detailsStatus: string;
  /** invariant: when describing it last started or ended; null while it has not been tried. */
  detailsAt: Date | null;
}

export interface ProjectTicketRecord {
  projectId: string;
  deliverableId: string;
  /** example: `ENG-789`, the ticket's key as Jira writes it. */
  key: string;
  addedBy: string;
  createdAt: Date;
}

export interface NewCharter {
  authorSubject: string;
  body: string;
  summary: string | null;
}

/** invariant: absent fields stay. */
export interface CharterPatch {
  status?: string;
  body?: string;
  summary?: string | null;
  sentAt?: Date | null;
  decidedBy?: string | null;
  decidedAt?: Date | null;
  note?: string | null;
  override?: boolean;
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

/** invariant: milestones are kept in the order given. */
export interface NewProject {
  ownerSubject: string;
  name: string;
  goal: string | null;
  targetDate: string | null;
  /**
   * invariant: everyone on it, the person starting it included; each is
   * recorded as added by them.
   */
  members: NewProjectMember[];
  milestones: (NewMilestone & { deliverables: NewDeliverable[] })[];
}

/** invariant: absent fields stay. */
export interface ProjectPatch {
  name?: string;
  goal?: string | null;
  targetDate?: string | null;
  charterApproval?: string;
  /** invariant: the owner is who the project's key is opened as when nobody is looking. */
  ownerSubject?: string;
}

/** invariant: absent fields stay. */
export interface MilestonePatch {
  name?: string;
  dueDate?: string | null;
  /** invariant: null opens it again. */
  doneAt?: Date | null;
}

/** invariant: absent fields stay. */
export interface DeliverablePatch {
  name?: string;
  ownerSubject?: string | null;
  status?: string;
  dueDate?: string | null;
  doneWhen?: string | null;
  handedInAt?: Date | null;
  reviewedBy?: string | null;
  reviewedAt?: Date | null;
  reviewNote?: string | null;
  helperAgentId?: string | null;
}

/** invariant: every change to a project's people or plan also bumps the project's `updatedAt`. */
export interface ProjectStore {
  get(projectId: string): Promise<ProjectRecord | null>;
  /** invariant: most recently updated first (ties by id). */
  listForMember(subject: string): Promise<ProjectRecord[]>;
  /** invariant: the project, its people and its first plan are written all or nothing. */
  create(project: NewProject): Promise<string>;
  /** invariant: false when there is none. */
  update(projectId: string, patch: ProjectPatch): Promise<boolean>;
  /** invariant: its people and plan go with it; false when there is none. */
  delete(projectId: string): Promise<boolean>;

  member(projectId: string, subject: string): Promise<ProjectMemberRecord | null>;
  /** invariant: by project, then oldest first (ties by subject). */
  listMembers(projectIds: string[]): Promise<ProjectMemberRecord[]>;
  /**
   * invariant: for a person already on it only the role and note change; who
   * added them, and whether they are a sponsor, stays.
   */
  putMember(projectId: string, member: NewProjectMember & { addedBy: string }): Promise<void>;
  /** invariant: exactly these people become the sponsors; anyone not on the project is ignored. */
  setSponsors(projectId: string, subjects: string[]): Promise<void>;
  /** invariant: false when they are not on it. */
  setBotsLead(projectId: string, subject: string, on: boolean): Promise<boolean>;
  /**
   * invariant: their deliverables become nobody's, their yes to a charter that
   * is waiting is forgotten, and the bots they brought leave with them. False
   * when they were not on it.
   */
  removeMember(projectId: string, subject: string): Promise<boolean>;

  /** invariant: by project, then in plan order (ties by id). */
  listMilestones(projectIds: string[]): Promise<ProjectMilestoneRecord[]>;
  /** invariant: goes at the end of the plan. */
  addMilestone(projectId: string, milestone: NewMilestone): Promise<string>;
  /** invariant: false when the project has no such milestone. */
  updateMilestone(projectId: string, milestoneId: string, patch: MilestonePatch): Promise<boolean>;
  /** invariant: its deliverables go with it; false when the project has no such milestone. */
  deleteMilestone(projectId: string, milestoneId: string): Promise<boolean>;

  /** invariant: by project and milestone, then in order (ties by id). */
  listDeliverables(projectIds: string[]): Promise<ProjectDeliverableRecord[]>;
  /** invariant: goes at the end of its milestone; null when the project has no such milestone. */
  addDeliverable(
    projectId: string,
    milestoneId: string,
    deliverable: NewDeliverable
  ): Promise<string | null>;
  /** invariant: false when the project has no such deliverable. */
  updateDeliverable(
    projectId: string,
    deliverableId: string,
    patch: DeliverablePatch
  ): Promise<boolean>;
  /** invariant: false when the project has no such deliverable. */
  deleteDeliverable(projectId: string, deliverableId: string): Promise<boolean>;

  /** invariant: by project, then oldest version first. */
  listCharters(projectIds: string[]): Promise<ProjectCharterRecord[]>;
  /**
   * invariant: the next version starts as a draft. Null when the project
   * already has a version that is not approved: one is written at a time.
   */
  addCharter(projectId: string, charter: NewCharter): Promise<string | null>;
  /** invariant: saying yes twice changes nothing. False when the project has no such version. */
  approveCharter(projectId: string, charterId: string, subject: string): Promise<boolean>;
  /**
   * invariant: false when the project has no such version. A version made a
   * `draft` again loses the yeses it had.
   */
  updateCharter(projectId: string, charterId: string, patch: CharterPatch): Promise<boolean>;
  /** invariant: false when the project has no such version. */
  deleteCharter(projectId: string, charterId: string): Promise<boolean>;

  /** invariant: by project, then in the order they came (ties by agent id). */
  listBots(projectIds: string[]): Promise<ProjectBotRecord[]>;
  /** invariant: false when it is already on it. */
  addBot(
    projectId: string,
    agentId: string,
    broughtBy: string,
    focus?: string | null
  ): Promise<boolean>;
  /** invariant: null for no focus; false when it is not on it. */
  setBotFocus(projectId: string, agentId: string, focus: string | null): Promise<boolean>;
  /** invariant: it also comes off the deliverables it helped with; false when it was not on it. */
  removeBot(projectId: string, agentId: string): Promise<boolean>;
  /** invariant: its run already exists. */
  recordBotAsk(ask: NewProjectBotAsk): Promise<void>;
  /** invariant: oldest first (ties by run id). */
  listBotAsks(projectId: string, deliverableId: string): Promise<ProjectBotAskRecord[]>;

  addRequest(projectId: string, request: { askedBy: string; body: string }): Promise<string>;
  /** invariant: newest first (ties by id). */
  listRequests(projectId: string): Promise<ProjectRequestRecord[]>;
  /** invariant: false when the project has no such request still open. */
  answerRequest(
    projectId: string,
    requestId: string,
    answer: ProjectRequestAnswer
  ): Promise<boolean>;

  /** invariant: by project, then oldest first (ties by artifact id). */
  listFiles(projectIds: string[]): Promise<ProjectFileRecord[]>;
  /** invariant: false when it is already there. */
  addFile(projectId: string, artifactId: string, addedBy: string): Promise<boolean>;
  /** invariant: false when it was not there. */
  removeFile(projectId: string, artifactId: string): Promise<boolean>;
  /** invariant: ordered by id. */
  listFileProjects(artifactId: string): Promise<string[]>;
  /** invariant: false when the file is not on the project. */
  setFileMove(projectId: string, artifactId: string, transferId: string): Promise<boolean>;
  /**
   * invariant: the project now points at the file in SharePoint, under who
   * added it and when, and no longer holds the library file. Null, changing
   * nothing, when the project does not hold the file any more; else the new
   * pointer's id.
   */
  fileMoved(
    projectId: string,
    artifactId: string,
    file: Omit<NewProjectSharePointFile, 'addedBy'>
  ): Promise<string | null>;

  /** invariant: by project. */
  listFolders(projectIds: string[]): Promise<ProjectFolderRecord[]>;
  /** invariant: replaces where it kept them before. */
  setFolder(projectId: string, folder: ProjectFolder & { setBy: string }): Promise<void>;
  /** invariant: false when it had no folder. */
  clearFolder(projectId: string): Promise<boolean>;
  /** invariant: by project, then oldest first (ties by id). */
  listSharePointFiles(projectIds: string[]): Promise<ProjectSharePointFileRecord[]>;
  /** invariant: null when the project already has that item. */
  addSharePointFile(projectId: string, file: NewProjectSharePointFile): Promise<string | null>;
  /**
   * invariant: takes a `pending` file, or one left `running` since before
   * `staleBefore`: it is `running` as of `now`. False when someone else has it
   * or it needs no describing; one caller wins.
   */
  claimFileDetails(fileId: string, now: Date, staleBefore: Date): Promise<boolean>;
  /** invariant: absent details stay as they were. False when the project has no such file. */
  setFileDetails(
    projectId: string,
    fileId: string,
    outcome: { status: string; details?: ProjectFileDetails; now: Date }
  ): Promise<boolean>;
  /** invariant: SharePoint keeps the file; false when the project had no such file. */
  removeSharePointFile(projectId: string, fileId: string): Promise<boolean>;

  /** invariant: by project and deliverable, then oldest first (ties by key). */
  listTickets(projectIds: string[]): Promise<ProjectTicketRecord[]>;
  /** invariant: false when it already is tied, or the project has no such deliverable. */
  addTicket(
    projectId: string,
    deliverableId: string,
    key: string,
    addedBy: string
  ): Promise<boolean>;
  /** invariant: false when it was not tied. */
  removeTicket(projectId: string, deliverableId: string, key: string): Promise<boolean>;

  /** invariant: newest first (ties by id). */
  listUpdates(projectId: string): Promise<ProjectUpdateRecord[]>;
  /** invariant: a project has one draft update; this replaces the draft it had. */
  saveUpdateDraft(projectId: string, draft: ProjectUpdateDraft): Promise<string>;
  /** invariant: false when the project has no such draft. */
  postUpdate(
    projectId: string,
    updateId: string,
    posted: { body: string; postedBy: string; postedAt: Date }
  ): Promise<boolean>;
  /** invariant: false when the project has no such draft. */
  discardUpdateDraft(projectId: string, updateId: string): Promise<boolean>;
}
