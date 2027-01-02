/**
 * Projects (migrations 239, 240): a piece of work with a plan —
 * milestones in order, deliverables under them — the people on it, each
 * in one role, and its charter's versions. Roles and statuses come back
 * as stored; what a role may do, that a project keeps a manager, and who
 * signs what off is apps/web/lib/projects' decision. Days are
 * `YYYY-MM-DD`. A charter's body, summary and note, and a deliverable's
 * `doneWhen` and `reviewNote`, are sealed by the caller under the
 * project's key: here they are text, kept as given.
 */

export interface ProjectRecord {
  id: string;
  /** Who started it. */
  ownerSubject: string;
  name: string;
  goal: string | null;
  targetDate: string | null;
  /** How many sponsors a charter needs: `any`, `majority` or `all`, as stored. */
  charterApproval: string;
  /** How it ended, `completed` or `cancelled` as stored; null while it is running. */
  closedAs: string | null;
  closedAt: Date | null;
  closedBy: string | null;
  /** The note it was closed with, as the caller sealed it. */
  closingNote: string | null;
  /** When a closed project was put away; null while it is on its people's lists. */
  archivedAt: Date | null;
  /** `private` to its people, or `public`: anyone in the organization can find and follow it. */
  visibility: string;
  /** How a decision is accepted: `majority`, `plurality` or `unanimous`, as stored. */
  decisionRule: string;
  /** Whether its stakeholders vote on decisions, beside the team. */
  stakeholdersVote: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectMemberRecord {
  projectId: string;
  subject: string;
  /** `manager`, `product_owner`, `contributor`, `stakeholder` or `follower`, as stored. */
  role: string;
  /** A few words on what the person is there for. */
  note: string | null;
  /** Whether they are one of the people who say yes to its charter. */
  sponsor: boolean;
  /** Their own rule here: work that lands with them goes straight to one of their bots. */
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
  /** Which of the eight chart colours it is drawn in, from 0; null while nobody picked one. */
  color: number | null;
}

export interface ProjectDeliverableRecord {
  id: string;
  projectId: string;
  milestoneId: string;
  name: string;
  /** Whose it is; null while it is nobody's. */
  ownerSubject: string | null;
  /** `not_started`, `in_progress`, `blocked`, `in_review` or `done`, as stored. */
  status: string;
  dueDate: string | null;
  /** When work on it starts; null while nobody has said. */
  startDate: string | null;
  position: number;
  /** What done looks like, as the caller sealed it. */
  doneWhen: string | null;
  /** When it was last handed in for a look. */
  handedInAt: Date | null;
  /** Who last signed it off or sent it back, and when. */
  reviewedBy: string | null;
  reviewedAt: Date | null;
  /** The note it was sent back with, as the caller sealed it. */
  reviewNote: string | null;
  /** The bot helping with it, if one is. */
  helperAgentId: string | null;
  /** What is in the way while it is blocked, as the caller sealed it. */
  blockedReason: string | null;
  updatedAt: Date;
}

/** A bot a person brought onto a project. */
export interface ProjectBotRecord {
  projectId: string;
  agentId: string;
  broughtBy: string;
  /** What it is on the project for, in its person's words; null when they said nothing. */
  focus: string | null;
  createdAt: Date;
}

/** What a bot was asked for on a deliverable: one agent run. */
export interface ProjectBotAskRecord {
  runId: string;
  projectId: string;
  deliverableId: string;
  agentId: string;
  askedBy: string;
  /** What was asked, as the caller sealed it. */
  task: string;
  createdAt: Date;
}

export type NewProjectBotAsk = Omit<ProjectBotAskRecord, 'createdAt'>;

export interface ProjectCharterRecord {
  id: string;
  projectId: string;
  /** 1 for a project's first charter, one more for each after. */
  version: number;
  /** `draft`, `waiting` (for the sponsor) or `approved`, as stored. */
  status: string;
  body: string;
  /** What this version changes, in a line. */
  summary: string | null;
  authorSubject: string;
  /** When it was last sent to the sponsor. */
  sentAt: Date | null;
  /** Who last approved it or sent it back, and when. */
  decidedBy: string | null;
  decidedAt: Date | null;
  /** The note it was sent back with. */
  note: string | null;
  /** The sponsors who have said yes to it while it waits, first first (ties by subject). */
  approvedBy: string[];
  /** Approved by the project manager on the sponsors' behalf. */
  override: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Something a person on a project asked for, for whoever runs the plan to answer. */
export interface ProjectRequestRecord {
  id: string;
  projectId: string;
  askedBy: string;
  /** `question` or `request`, as stored. */
  kind: string;
  /** What it is about in a line, as stored (sealed); null for one asked before asks had titles. */
  title: string | null;
  /** What was asked, as stored (the application seals it). */
  body: string;
  /** open, accepted, answered, declined or withdrawn. */
  status: string;
  answeredBy: string | null;
  answeredAt: Date | null;
  /** What was said back, as stored. */
  note: string | null;
  /** The deliverable it became, when it was accepted and that still exists. */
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

export interface NewProjectRequest {
  askedBy: string;
  body: string;
  /** Default `request`. */
  kind?: string;
  title?: string | null;
}

/** An answer worth keeping: a question and what the project says to it, both sealed. */
export interface ProjectFaqRecord {
  id: string;
  projectId: string;
  question: string;
  answer: string;
  answeredBy: string;
  /** The ask it answers, while that exists. */
  requestId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectVoteRecord {
  subject: string;
  /** for, against or abstain. */
  vote: string;
  votedAt: Date;
}

/** One entry in a project's decision log, with the votes cast on it. */
export interface ProjectDecisionRecord {
  id: string;
  projectId: string;
  /** What is being decided, and more on it; sealed by the application. */
  title: string;
  detail: string | null;
  /** The ask it came from, while that exists. */
  requestId: string | null;
  /** open, accepted, rejected, deferred or withdrawn. */
  status: string;
  /** The rule it is decided under, and whether stakeholders vote on it, as set when it was opened. */
  rule: string;
  stakeholdersVote: boolean;
  /** Why it was decided so; sealed. */
  reason: string | null;
  /** Why it was accepted although its rule was not met; sealed. */
  overrideNote: string | null;
  deferredUntil: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  raisedBy: string;
  /** The deliverable it became, while that exists. */
  deliverableId: string | null;
  /** Oldest vote first (ties by subject). */
  votes: ProjectVoteRecord[];
  createdAt: Date;
  updatedAt: Date;
}

export interface NewProjectDecision {
  title: string;
  detail: string | null;
  requestId: string | null;
  rule: string;
  stakeholdersVote: boolean;
  raisedBy: string;
}

/** How a decision was decided; `deferred` leaves it open to be decided again. */
export interface DecisionOutcome {
  status: string;
  reason: string | null;
  overrideNote: string | null;
  deferredUntil: string | null;
  decidedBy: string;
  decidedAt: Date;
  deliverableId: string | null;
}

/** A note on how a project stands: a draft, or posted for everyone on it. */
export interface ProjectUpdateRecord {
  id: string;
  projectId: string;
  /** draft or posted. */
  status: string;
  /** The note, as stored (the application seals it). */
  body: string;
  /** The days it covers, first and last. */
  periodStart: string;
  periodEnd: string;
  draftedBy: string;
  /** The bot that drafted it for that person, when one did. */
  draftedByAgentId: string | null;
  postedBy: string | null;
  postedAt: Date | null;
  /** When a posted update was last corrected; null while it reads as posted. */
  editedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Something that could go wrong on a project. `title`, `plan` and
 * `resolution` are text as the caller sealed it; severity and likelihood
 * are 1 to 3, and what level that makes is the caller's to say.
 */
export interface ProjectRiskRecord {
  id: string;
  projectId: string;
  title: string;
  severity: number;
  likelihood: number;
  /** What is being done about it. */
  plan: string | null;
  /** Who is watching it; null while nobody is. */
  ownerSubject: string | null;
  /** open or resolved. */
  status: string;
  /** How it ended. */
  resolution: string | null;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  raisedBy: string;
  /** The milestones and deliverables it touches, each in plan order; both empty for the whole project. */
  milestoneIds: string[];
  deliverableIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

/** What a risk touches. Ids that are not this project's are left out. */
export interface RiskTies {
  milestoneIds: string[];
  deliverableIds: string[];
}

export interface NewProjectRisk extends RiskTies {
  title: string;
  severity: number;
  likelihood: number;
  plan: string | null;
  ownerSubject: string | null;
  raisedBy: string;
}

/** Absent fields stay. `ties`, when given, replace what the risk touched. */
export interface RiskPatch {
  title?: string;
  severity?: number;
  likelihood?: number;
  plan?: string | null;
  ownerSubject?: string | null;
  status?: string;
  resolution?: string | null;
  resolvedBy?: string | null;
  resolvedAt?: Date | null;
  ties?: RiskTies;
}

export interface ProjectUpdateDraft {
  body: string;
  periodStart: string;
  periodEnd: string;
  draftedBy: string;
  draftedByAgentId: string | null;
}

/** A file a project holds. */
export interface ProjectFileRecord {
  projectId: string;
  artifactId: string;
  addedBy: string;
  createdAt: Date;
  /** The transfer copying it to the project's SharePoint folder; null when none has been started. */
  moveTransferId: string | null;
}

/** Where in SharePoint a project keeps its documents. */
export interface ProjectFolder {
  /** The document library, as Graph names it. */
  driveId: string;
  /** The folder's item in that library. */
  folderId: string;
  siteName: string;
  libraryName: string;
  /** The folder's path inside the library; empty for the library's top. */
  folderPath: string;
  webUrl: string;
}

export interface ProjectFolderRecord extends ProjectFolder {
  projectId: string;
  setBy: string;
  setAt: Date;
}

/** A file a project put in SharePoint, as it was when it was added. */
export interface NewProjectSharePointFile {
  driveId: string;
  itemId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  webUrl: string;
  addedBy: string;
}

/** What a file is about: written by the organization's model, or by a person after it. */
export interface ProjectFileDetails {
  title: string | null;
  description: string | null;
  tags: string[];
}

export interface ProjectSharePointFileRecord extends NewProjectSharePointFile, ProjectFileDetails {
  id: string;
  projectId: string;
  createdAt: Date;
  /** Where describing it stands: `pending`, `running`, `done`, `failed` or `none`. */
  detailsStatus: string;
  /** When describing it last started or ended; null while it has not been tried. */
  detailsAt: Date | null;
}

/** A Jira or Service Management ticket a deliverable is tied to. */
export interface ProjectTicketRecord {
  projectId: string;
  deliverableId: string;
  /** The ticket's key, as Jira writes it: `ENG-789`. */
  key: string;
  addedBy: string;
  createdAt: Date;
}

export interface NewCharter {
  authorSubject: string;
  body: string;
  summary: string | null;
}

/** Absent fields stay. */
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
  /** Default null. */
  startDate?: string | null;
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
  charterApproval?: string;
  /** Whose the project is: who its key is opened as when nobody is looking. */
  ownerSubject?: string;
  closedAs?: string | null;
  closedAt?: Date | null;
  closedBy?: string | null;
  closingNote?: string | null;
  archivedAt?: Date | null;
  visibility?: string;
  decisionRule?: string;
  stakeholdersVote?: boolean;
}

/** Absent fields stay. */
export interface MilestonePatch {
  name?: string;
  dueDate?: string | null;
  /** When it was marked done, or null to open it again. */
  doneAt?: Date | null;
  /** The chart colour it is drawn in, 0 to 7, or null to leave it to the timeline. */
  color?: number | null;
}

/** Absent fields stay. */
export interface DeliverablePatch {
  name?: string;
  ownerSubject?: string | null;
  status?: string;
  dueDate?: string | null;
  startDate?: string | null;
  doneWhen?: string | null;
  handedInAt?: Date | null;
  reviewedBy?: string | null;
  reviewedAt?: Date | null;
  reviewNote?: string | null;
  helperAgentId?: string | null;
  blockedReason?: string | null;
}

/** Every change to a project's people or plan also bumps the project's `updatedAt`. */
export interface ProjectStore {
  get(projectId: string): Promise<ProjectRecord | null>;
  /** The projects a person is on, most recently updated first (ties by id). */
  listForMember(subject: string): Promise<ProjectRecord[]>;
  /** The running public projects, most recently updated first (ties by id). */
  listPublic(limit: number): Promise<ProjectRecord[]>;
  /** Every running project's id and name, by name (ties by id): for an administrator inviting someone onto one. */
  listRunningNames(): Promise<{ id: string; name: string }[]>;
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
  /**
   * Add a person, or change the role and note of one already on it (who
   * added them, and whether they are a sponsor, stays).
   */
  putMember(projectId: string, member: NewProjectMember & { addedBy: string }): Promise<void>;
  /** Make exactly these people on the project its sponsors; anyone not on it is ignored. */
  setSponsors(projectId: string, subjects: string[]): Promise<void>;
  /** Turn a person's "my bots take the lead" rule on or off; false when they are not on it. */
  setBotsLead(projectId: string, subject: string, on: boolean): Promise<boolean>;
  /**
   * Take a person off; their deliverables become nobody's, their yes to
   * a charter that is waiting is forgotten, and the bots they brought
   * leave with them. False when they were not on it.
   */
  removeMember(projectId: string, subject: string): Promise<boolean>;

  /** These projects' milestones, by project, then in plan order (ties by id). */
  listMilestones(projectIds: string[]): Promise<ProjectMilestoneRecord[]>;
  /** A milestone at the end of the plan; its id. */
  addMilestone(projectId: string, milestone: NewMilestone): Promise<string>;
  /** Change one of a project's milestones; false when it has no such milestone. */
  updateMilestone(projectId: string, milestoneId: string, patch: MilestonePatch): Promise<boolean>;
  /**
   * Put one of a project's milestones at `position` in the plan, counted
   * from 0 (past the end is the end); the others keep their order around
   * it. False when the project has no such milestone.
   */
  moveMilestone(projectId: string, milestoneId: string, position: number): Promise<boolean>;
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
  /**
   * Put one of a project's deliverables at `position` under `milestoneId`,
   * its own milestone or another of the project's, counted from 0 (past
   * the end is the end); the others keep their order around it. False
   * when the project has no such deliverable or milestone.
   */
  moveDeliverable(
    projectId: string,
    deliverableId: string,
    to: { milestoneId: string; position: number }
  ): Promise<boolean>;
  /** Delete one of a project's deliverables; false when it has none such. */
  deleteDeliverable(projectId: string, deliverableId: string): Promise<boolean>;

  /** These projects' charter versions, by project, then oldest version first. */
  listCharters(projectIds: string[]): Promise<ProjectCharterRecord[]>;
  /**
   * A project's next charter version, as a draft; its id. Null when the
   * project already has a version that is not approved: one is written
   * at a time.
   */
  addCharter(projectId: string, charter: NewCharter): Promise<string | null>;
  /**
   * Record a person's yes to one of a project's charter versions; saying
   * it twice changes nothing. False when the project has no such version.
   */
  approveCharter(projectId: string, charterId: string, subject: string): Promise<boolean>;
  /**
   * Change one of a project's charter versions; false when it has none
   * such. A version made a `draft` again loses the yeses it had.
   */
  updateCharter(projectId: string, charterId: string, patch: CharterPatch): Promise<boolean>;
  /** Delete one of a project's charter versions; false when it has none such. */
  deleteCharter(projectId: string, charterId: string): Promise<boolean>;

  /** The bots on these projects, by project, then in the order they came (ties by agent id). */
  listBots(projectIds: string[]): Promise<ProjectBotRecord[]>;
  /** Bring a bot onto a project, with what it is there for; false when it is already on it. */
  addBot(
    projectId: string,
    agentId: string,
    broughtBy: string,
    focus?: string | null
  ): Promise<boolean>;
  /** Say again what a bot is on the project for (null for nothing); false when it is not on it. */
  setBotFocus(projectId: string, agentId: string, focus: string | null): Promise<boolean>;
  /** Take a bot off a project, and off the deliverables it helped with; false when it was not on it. */
  removeBot(projectId: string, agentId: string): Promise<boolean>;
  /** Record what a bot was asked for on a deliverable (its run already exists). */
  recordBotAsk(ask: NewProjectBotAsk): Promise<void>;
  /** What bots were asked for on one of a project's deliverables, oldest first (ties by run id). */
  listBotAsks(projectId: string, deliverableId: string): Promise<ProjectBotAskRecord[]>;

  /** Record a request on a project; its id. */
  addRequest(projectId: string, request: NewProjectRequest): Promise<string>;
  /** A project's requests, newest first (ties by id). */
  listRequests(projectId: string): Promise<ProjectRequestRecord[]>;
  /** Answer one of a project's open requests; false when it has none such still open. */
  answerRequest(
    projectId: string,
    requestId: string,
    answer: ProjectRequestAnswer
  ): Promise<boolean>;

  /** The files these projects hold, by project, then oldest first (ties by artifact id). */
  listFiles(projectIds: string[]): Promise<ProjectFileRecord[]>;
  /** Put a file on a project; false when it is already there. */
  addFile(projectId: string, artifactId: string, addedBy: string): Promise<boolean>;
  /** Take a file off a project; false when it was not there. */
  removeFile(projectId: string, artifactId: string): Promise<boolean>;
  /** The projects that hold a file, by id. */
  listFileProjects(artifactId: string): Promise<string[]>;
  /** Note the transfer that is copying a project's file to SharePoint; false when the file is not on the project. */
  setFileMove(projectId: string, artifactId: string, transferId: string): Promise<boolean>;
  /**
   * A project's file has arrived in SharePoint: the project now points
   * at it there, under who added it and when, and no longer holds the
   * library file. Null, changing nothing, when the project does not
   * hold the file any more; else the new pointer's id.
   */
  fileMoved(
    projectId: string,
    artifactId: string,
    file: Omit<NewProjectSharePointFile, 'addedBy'>
  ): Promise<string | null>;

  /** The SharePoint folders these projects keep their documents in, by project. */
  listFolders(projectIds: string[]): Promise<ProjectFolderRecord[]>;
  /** Say where a project keeps its documents, replacing where it did. */
  setFolder(projectId: string, folder: ProjectFolder & { setBy: string }): Promise<void>;
  /** Stop keeping a project's documents in SharePoint; false when it had no folder. */
  clearFolder(projectId: string): Promise<boolean>;
  /** The files these projects put in SharePoint, by project, then oldest first (ties by id). */
  listSharePointFiles(projectIds: string[]): Promise<ProjectSharePointFileRecord[]>;
  /** Record a file a project put in SharePoint; its id, or null when the project already has that item. */
  addSharePointFile(projectId: string, file: NewProjectSharePointFile): Promise<string | null>;
  /**
   * Take a `pending` file to describe, or one left `running` since
   * before `staleBefore`: it is `running` as of `now`. False when
   * someone else has it or it needs no describing; one caller wins.
   */
  claimFileDetails(fileId: string, now: Date, staleBefore: Date): Promise<boolean>;
  /**
   * Say where describing a file ended, as of `now`, with what it is
   * about when there is something to keep (absent details stay as they
   * were). False when the project has no such file.
   */
  setFileDetails(
    projectId: string,
    fileId: string,
    outcome: { status: string; details?: ProjectFileDetails; now: Date }
  ): Promise<boolean>;
  /** Forget one of a project's SharePoint files (SharePoint keeps it); false when it had none such. */
  removeSharePointFile(projectId: string, fileId: string): Promise<boolean>;

  /** The tickets these projects' deliverables are tied to, by project and deliverable, then oldest first (ties by key). */
  listTickets(projectIds: string[]): Promise<ProjectTicketRecord[]>;
  /**
   * Tie one of a project's deliverables to a ticket; false when it
   * already is, or the project has no such deliverable.
   */
  addTicket(
    projectId: string,
    deliverableId: string,
    key: string,
    addedBy: string
  ): Promise<boolean>;
  /** Untie a ticket from one of a project's deliverables; false when it was not tied. */
  removeTicket(projectId: string, deliverableId: string, key: string): Promise<boolean>;

  /** A project's updates, newest first (ties by id). */
  listUpdates(projectId: string): Promise<ProjectUpdateRecord[]>;
  /** Write the project's one draft update, replacing the draft it had; its id. */
  saveUpdateDraft(projectId: string, draft: ProjectUpdateDraft): Promise<string>;
  /**
   * Post one of a project's draft updates, with its text as it is posted;
   * false when the project has no such draft.
   */
  postUpdate(
    projectId: string,
    updateId: string,
    posted: { body: string; postedBy: string; postedAt: Date }
  ): Promise<boolean>;
  /** Throw a draft update away; false when the project has no such draft. */
  discardUpdateDraft(projectId: string, updateId: string): Promise<boolean>;
  /**
   * Correct one of a project's posted updates: its text as it now reads,
   * and when it was corrected. False when the project has no such posted
   * update.
   */
  editPostedUpdate(
    projectId: string,
    updateId: string,
    edited: { body: string; editedAt: Date }
  ): Promise<boolean>;
  /** Delete one of a project's posted updates; false when it has none such. */
  deletePostedUpdate(projectId: string, updateId: string): Promise<boolean>;

  /** Each project's risks, oldest first, with what each touches. */
  listRisks(projectIds: string[]): Promise<ProjectRiskRecord[]>;
  addRisk(projectId: string, risk: NewProjectRisk): Promise<string>;
  /** False when the risk is not this project's. */
  updateRisk(projectId: string, riskId: string, patch: RiskPatch): Promise<boolean>;
  deleteRisk(projectId: string, riskId: string): Promise<boolean>;

  /** A project's FAQ, oldest first (ties by id). */
  listFaqs(projectId: string): Promise<ProjectFaqRecord[]>;
  addFaq(
    projectId: string,
    faq: { question: string; answer: string; answeredBy: string; requestId: string | null }
  ): Promise<string>;
  /** Reword one of a project's FAQ entries; false when it has none such. */
  updateFaq(
    projectId: string,
    faqId: string,
    patch: { question?: string; answer?: string }
  ): Promise<boolean>;
  deleteFaq(projectId: string, faqId: string): Promise<boolean>;

  /** A project's decisions, newest first (ties by id), each with its votes. */
  listDecisions(projectId: string): Promise<ProjectDecisionRecord[]>;
  /** Open a decision; its id. */
  addDecision(projectId: string, decision: NewProjectDecision): Promise<string>;
  /** Decide one of a project's decisions that is open or deferred; false when it has none such. */
  decideDecision(projectId: string, decisionId: string, outcome: DecisionOutcome): Promise<boolean>;
  /** A person's vote on a decision that is open or deferred, replacing their last; false when there is none such. */
  castVote(projectId: string, decisionId: string, subject: string, vote: string): Promise<boolean>;
}
