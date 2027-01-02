/**
 * Projects on the server: who may open one and as what, the project as
 * the screens show it, and starting one. Reads and writes go through the
 * data store; what a role may do is roles.ts's, and what is read off a
 * plan is plan.ts's.
 */

import { isUpdateStatus, updatesFor } from './updates';
import { isAskKind, isRequestStatus, requestsFor, type ProjectFileView } from './asking';
import {
  isDecisionRule,
  isDecisionStatus,
  isUndecided,
  isVote,
  type DecisionView,
} from './decisions';
import {
  getDataStore,
  type AgentRecord,
  type FileTransferRecord,
  type ProjectFolder,
  type ProjectRecord,
} from '@renkei/db';
import { openText, type ContentCipher } from '@/lib/chat/content-crypto';
import { isUuid } from '@/lib/uuid';
import type { ProjectBotView } from './bots';
import { isApprovalRule, isCharterStatus, parseCharter, type CharterView } from './charter';
import { roleWithin, rolesWithin } from './ceiling';
import { isClosedAs } from './closing';
import { heldBy } from '@/lib/held';
import { isRiskScale, isRiskStatus } from './risks';
import { isBeingDescribed } from './file-details';
import { moveOf } from './moving';
import {
  dayOf,
  isMilestoneColour,
  type MemberView,
  type MilestoneView,
  type ProjectView,
} from './plan';
import { createProjectKey, lockedReason, projectCipher } from './project-keys';
import type { NewProjectRequest } from './requests';
import {
  canOwnWork,
  isDeliverableStatus,
  isProjectRole,
  seesInside,
  type ProjectRole,
} from './roles';
import type { FolderView } from './sharepoint';
import { parseDoneWhen } from './sign-off';

export interface ProjectAccess {
  project: ProjectRecord;
  role: ProjectRole;
}

/**
 * The project and the role this person acts in on it: the one they were
 * given, as far as their permissions allow (ceiling.ts). Null when there
 * is no such project, they are not on it, or they may not read one.
 */
export async function projectAccess(
  subject: string,
  projectId: string
): Promise<ProjectAccess | null> {
  if (!isUuid(projectId)) return null;
  const store = getDataStore();
  const [project, member] = await Promise.all([
    store.projects.get(projectId),
    store.projects.member(projectId, subject),
  ]);
  if (!project || !member || !isProjectRole(member.role)) return null;
  const role = roleWithin(member.role, await heldBy(subject));
  return role ? { project, role } : null;
}

/** The projects this person is on, as the screens show them, most recently changed first. */
export async function loadProjects(subject: string): Promise<ProjectView[]> {
  return viewsOf(subject, await getDataStore().projects.listForMember(subject));
}

const folderView = (folder: ProjectFolder | undefined): FolderView | null =>
  folder
    ? {
        site: folder.siteName,
        library: folder.libraryName,
        path: folder.folderPath,
        url: folder.webUrl,
      }
    : null;

const iso = (instant: Date | null): string | null => (instant ? instant.toISOString() : null);

/**
 * These projects as `subject` sees them; one they are not on is left
 * out. What is sealed (the charter, notes, what done looks like) is
 * opened with `cipher` and left out without one: a list of projects
 * shows none of it.
 */
async function viewsOf(
  subject: string,
  projects: ProjectRecord[],
  cipher: ContentCipher | null = null
): Promise<ProjectView[]> {
  const store = getDataStore();
  const ids = projects.map((project) => project.id);
  const [members, botRows, milestones, deliverables, charters] = await Promise.all([
    store.projects.listMembers(ids),
    store.projects.listBots(ids),
    store.projects.listMilestones(ids),
    store.projects.listDeliverables(ids),
    cipher ? store.projects.listCharters(ids) : [],
  ]);
  // Requests, files and tickets show on a project's own page, not in a list of projects.
  const [requests, fileRows, updates, tickets, folders, documents, risks, faqs, decisions] = cipher
    ? await Promise.all([
        Promise.all(ids.map((id) => store.projects.listRequests(id))).then((lists) => lists.flat()),
        store.projects.listFiles(ids),
        Promise.all(ids.map((id) => store.projects.listUpdates(id))).then((lists) => lists.flat()),
        store.projects.listTickets(ids),
        store.projects.listFolders(ids),
        store.projects.listSharePointFiles(ids),
        store.projects.listRisks(ids),
        Promise.all(ids.map((id) => store.projects.listFaqs(id))).then((lists) => lists.flat()),
        Promise.all(ids.map((id) => store.projects.listDecisions(id))).then((lists) =>
          lists.flat()
        ),
      ])
    : [[], [], [], [], [], [], [], [], []];
  const artifacts = new Map(
    (fileRows.length > 0
      ? await store.artifacts.getMany(fileRows.map((file) => file.artifactId))
      : []
    ).map((artifact) => [artifact.id, artifact])
  );
  // The transfers carrying library files to a project's SharePoint folder.
  const carried = new Map<string, FileTransferRecord>();
  const carrying = await Promise.all(
    fileRows.flatMap((file) =>
      file.moveTransferId ? [store.fileTransfers.get(file.moveTransferId)] : []
    )
  );
  for (const transfer of carrying) if (transfer) carried.set(transfer.id, transfer);
  const opens = cipher !== null && cipher.unavailable === null ? cipher : null;
  const opened = (stored: string | null): string | null =>
    stored !== null && opens ? openText(stored, opens) : null;
  const subjects = [...new Set(members.map((member) => member.subject))];
  const identities = subjects.length > 0 ? await store.identities.listBySubjects(subjects) : [];
  const agentIds = [...new Set(botRows.map((bot) => bot.agentId))];
  const agents = new Map<string, AgentRecord>();
  for (const agent of await Promise.all(agentIds.map((id) => store.agents.find(id))))
    if (agent) agents.set(agent.id, agent);
  const names = new Map(identities.map((row) => [row.subject, row.displayName ?? row.email]));
  const inactive = new Set(subjects.length > 0 ? await store.identities.deactivatedSubjects() : []);

  // The viewer's own ceiling always; everyone's on a project's own page, for whoever gives roles.
  const held = new Map<string, string[]>();
  for (const one of cipher ? subjects : subjects.filter((each) => each === subject)) {
    held.set(one, await heldBy(one));
  }
  const now = Date.now();
  return projects.flatMap((project) => {
    const folder = folders.find((row) => row.projectId === project.id);
    const people: MemberView[] = members
      .filter((member) => member.projectId === project.id)
      .flatMap((member) =>
        isProjectRole(member.role)
          ? [
              {
                subject: member.subject,
                name: names.get(member.subject) ?? member.subject,
                role: member.role,
                note: member.note,
                sponsor: member.sponsor,
                botsLead: member.botsLead,
                ...(inactive.has(member.subject) ? { inactive: true } : {}),
                ...(held.has(member.subject)
                  ? { allows: rolesWithin(held.get(member.subject) ?? []) }
                  : {}),
              },
            ]
          : []
      );
    const given = people.find((member) => member.subject === subject);
    const acting = given ? roleWithin(given.role, held.get(subject) ?? []) : null;
    if (!given || !acting) return [];
    const mine = { ...given, role: acting };
    // A follower reads the plan, updates, FAQ and decisions; the rest is the project's own.
    const inside = seesInside(mine.role);
    const asks = requests.filter((request) => request.projectId === project.id);
    const log: DecisionView[] = decisions
      .filter((decision) => decision.projectId === project.id)
      .map((decision) => ({
        id: decision.id,
        title: opened(decision.title),
        detail: opened(decision.detail),
        requestId: decision.requestId,
        askedBy: asks.find((ask) => ask.id === decision.requestId)?.askedBy ?? null,
        status: isDecisionStatus(decision.status) ? decision.status : 'open',
        rule: isDecisionRule(decision.rule) ? decision.rule : 'majority',
        stakeholdersVote: decision.stakeholdersVote,
        reason: opened(decision.reason),
        overrideNote: opened(decision.overrideNote),
        deferredUntil: decision.deferredUntil,
        decidedBy: decision.decidedBy,
        decidedAt: iso(decision.decidedAt),
        raisedBy: decision.raisedBy,
        raisedAt: decision.createdAt.toISOString(),
        deliverableId: decision.deliverableId,
        votes: decision.votes.flatMap((vote) =>
          isVote(vote.vote) ? [{ subject: vote.subject, vote: vote.vote }] : []
        ),
      }));
    const plan: MilestoneView[] = milestones
      .filter((milestone) => milestone.projectId === project.id)
      .map((milestone) => ({
        id: milestone.id,
        name: milestone.name,
        dueDate: milestone.dueDate,
        doneOn: milestone.doneAt ? dayOf(milestone.doneAt) : null,
        color: isMilestoneColour(milestone.color) ? milestone.color : null,
        deliverables: deliverables
          .filter((deliverable) => deliverable.milestoneId === milestone.id)
          .map((deliverable) => ({
            id: deliverable.id,
            name: deliverable.name,
            ownerSubject: deliverable.ownerSubject,
            status: isDeliverableStatus(deliverable.status) ? deliverable.status : 'not_started',
            dueDate: deliverable.dueDate,
            startDate: deliverable.startDate,
            doneWhen: parseDoneWhen(opened(deliverable.doneWhen)),
            handedInAt: iso(deliverable.handedInAt),
            reviewedBy: deliverable.reviewedBy,
            reviewedAt: iso(deliverable.reviewedAt),
            reviewNote: opened(deliverable.reviewNote),
            helperAgentId: deliverable.helperAgentId,
            blockedReason: opened(deliverable.blockedReason),
            tickets: tickets
              .filter((ticket) => ticket.deliverableId === deliverable.id)
              .map((ticket) => ticket.key),
          })),
      }));
    const versions: CharterView[] = charters
      .filter((charter) => inside && charter.projectId === project.id)
      .map((charter) => ({
        id: charter.id,
        version: charter.version,
        status: isCharterStatus(charter.status) ? charter.status : 'draft',
        text: parseCharter(opened(charter.body) ?? ''),
        summary: opened(charter.summary),
        authorSubject: charter.authorSubject,
        createdAt: charter.createdAt.toISOString(),
        sentAt: iso(charter.sentAt),
        decidedBy: charter.decidedBy,
        decidedAt: iso(charter.decidedAt),
        note: opened(charter.note),
        approvedBy: charter.approvedBy,
        override: charter.override,
      }));
    return [
      {
        id: project.id,
        name: project.name,
        goal: project.goal,
        targetDate: project.targetDate,
        myRole: mine.role,
        members: people,
        bots: botRows
          .filter((bot) => bot.projectId === project.id)
          .flatMap((bot): ProjectBotView[] => {
            const agent = agents.get(bot.agentId);
            return agent
              ? [
                  {
                    agentId: agent.id,
                    name: agent.name,
                    description: agent.description,
                    broughtBy: bot.broughtBy,
                    focus: bot.focus,
                    enabled: agent.enabled,
                  },
                ]
              : [];
          }),
        milestones: plan,
        sponsors: people.filter((member) => member.sponsor).map((member) => member.subject),
        charterApproval: isApprovalRule(project.charterApproval) ? project.charterApproval : 'any',
        charters: versions,
        requests: requestsFor(asks, { subject, role: mine.role }).map((request) => ({
          id: request.id,
          askedBy: request.askedBy,
          kind: isAskKind(request.kind) ? request.kind : 'request',
          title: opened(request.title),
          text: opened(request.body),
          decisionId:
            log.find((decision) => decision.requestId === request.id && isUndecided(decision))
              ?.id ?? null,
          status: isRequestStatus(request.status) ? request.status : 'open',
          answeredBy: request.answeredBy,
          answeredAt: iso(request.answeredAt),
          note: opened(request.note),
          deliverableId: request.deliverableId,
          askedAt: request.createdAt.toISOString(),
        })),
        updates: updatesFor(
          updates.filter((update) => update.projectId === project.id),
          mine.role
        ).map((update) => ({
          id: update.id,
          status: isUpdateStatus(update.status) ? update.status : 'draft',
          text: opened(update.body),
          periodStart: update.periodStart,
          periodEnd: update.periodEnd,
          draftedBy: update.draftedBy,
          draftedByBot: update.draftedByAgentId
            ? (agents.get(update.draftedByAgentId)?.name ?? 'a bot')
            : null,
          postedBy: update.postedBy,
          postedAt: iso(update.postedAt),
          editedAt: iso(update.editedAt),
          createdAt: update.createdAt.toISOString(),
        })),
        files: [
          ...fileRows
            .filter((file) => inside && file.projectId === project.id)
            .flatMap((file): ProjectFileView[] => {
              const artifact = artifacts.get(file.artifactId);
              return artifact
                ? [
                    {
                      id: artifact.id,
                      filename: artifact.filename,
                      contentType: artifact.contentType,
                      sizeBytes: Number(artifact.sizeBytes),
                      addedBy: file.addedBy,
                      addedAt: file.createdAt.toISOString(),
                      keptIn: 'renkei',
                      href: `/api/chat/attachments/${artifact.id}`,
                      move: folder ? moveOf(carried.get(file.moveTransferId ?? '') ?? null) : null,
                      // A library file's own digest says what it is about.
                      title: null,
                      description: artifact.summary,
                      tags: artifact.keywords,
                      describing: false,
                    },
                  ]
                : [];
            }),
          ...documents
            .filter((file) => inside && file.projectId === project.id)
            .map((file): ProjectFileView => ({
              id: file.id,
              filename: file.filename,
              contentType: file.contentType,
              sizeBytes: file.sizeBytes,
              addedBy: file.addedBy,
              addedAt: file.createdAt.toISOString(),
              keptIn: 'sharepoint',
              href: file.webUrl,
              move: null,
              title: file.title,
              description: file.description,
              tags: file.tags,
              describing: isBeingDescribed(file, now),
            })),
        ].sort((a, b) => a.addedAt.localeCompare(b.addedAt)),
        folder: inside ? folderView(folder) : null,
        risks: risks
          .filter((risk) => inside && risk.projectId === project.id)
          .map((risk) => ({
            id: risk.id,
            title: opened(risk.title),
            severity: isRiskScale(risk.severity) ? risk.severity : 2,
            likelihood: isRiskScale(risk.likelihood) ? risk.likelihood : 2,
            plan: opened(risk.plan),
            ownerSubject: risk.ownerSubject,
            status: isRiskStatus(risk.status) ? risk.status : 'open',
            resolution: opened(risk.resolution),
            resolvedBy: risk.resolvedBy,
            resolvedAt: iso(risk.resolvedAt),
            raisedBy: risk.raisedBy,
            raisedAt: risk.createdAt.toISOString(),
            milestoneIds: risk.milestoneIds,
            deliverableIds: risk.deliverableIds,
          })),
        faqs: faqs
          .filter((faq) => faq.projectId === project.id)
          .map((faq) => ({
            id: faq.id,
            question: opened(faq.question),
            answer: opened(faq.answer),
            answeredBy: faq.answeredBy,
            updatedAt: faq.updatedAt.toISOString(),
          })),
        decisions: log,
        decisionRule: isDecisionRule(project.decisionRule) ? project.decisionRule : 'majority',
        stakeholdersVote: project.stakeholdersVote,
        isPublic: project.visibility === 'public',
        startedOn: dayOf(project.createdAt),
        closed:
          isClosedAs(project.closedAs) && project.closedAt
            ? {
                as: project.closedAs,
                at: project.closedAt.toISOString(),
                by: project.closedBy,
                note: opened(project.closingNote),
                archived: project.archivedAt !== null,
              }
            : null,
        locked: cipher ? lockedReason(cipher) : null,
      },
    ];
  });
}

/** One project as this person sees it; null when there is none or they are not on it. */
export async function loadProject(subject: string, projectId: string): Promise<ProjectView | null> {
  if (!isUuid(projectId)) return null;
  const project = await getDataStore().projects.get(projectId);
  if (!project) return null;
  if (!(await getDataStore().projects.member(projectId, subject))) return null;
  const [view] = await viewsOf(subject, [project], await projectCipher(project, subject));
  return view ?? null;
}

/** A public project as someone who is not on it finds it. */
export interface PublicProject {
  id: string;
  name: string;
  goal: string | null;
  people: number;
  followers: number;
}

const PUBLIC_LISTED = 100;

/** The running public projects this person is not on yet, most recently changed first. */
export async function loadPublicProjects(subject: string): Promise<PublicProject[]> {
  const store = getDataStore();
  const projects = await store.projects.listPublic(PUBLIC_LISTED);
  const members = await store.projects.listMembers(projects.map((project) => project.id));
  return projects.flatMap((project) => {
    const on = members.filter((member) => member.projectId === project.id);
    if (on.some((member) => member.subject === subject)) return [];
    const followers = on.filter((member) => member.role === 'follower').length;
    return [
      {
        id: project.id,
        name: project.name,
        goal: project.goal,
        people: on.length - followers,
        followers,
      },
    ];
  });
}

/**
 * Start a project: whoever starts it is its project manager, the people
 * named join in their roles, and the first plan goes in with it. People
 * the organization does not know are refused by name, so nobody is on a
 * project who cannot sign in to see it.
 */
export async function startProject(
  subject: string,
  request: NewProjectRequest
): Promise<{ ok: true; projectId: string } | { ok: false; error: string }> {
  const store = getDataStore();
  const others = request.members.filter((member) => member.subject !== subject);
  const known = await store.identities.listBySubjects(others.map((member) => member.subject));
  if (known.length < others.length)
    return { ok: false, error: 'Someone on the list is not in your organization.' };
  const projectId = await store.projects.create({
    ownerSubject: subject,
    name: request.name,
    goal: request.goal,
    targetDate: request.targetDate,
    members: [{ subject, role: 'manager', note: null }, ...others],
    milestones: request.milestones.map((milestone) => ({
      name: milestone.name,
      dueDate: milestone.dueDate,
      deliverables: milestone.deliverables.map((name) => ({
        name,
        ownerSubject: null,
        dueDate: null,
      })),
    })),
  });
  await createProjectKey(
    { id: projectId, ownerSubject: subject },
    others.map((member) => member.subject)
  );
  return { ok: true, projectId };
}

/**
 * Why a deliverable cannot be this person's, or null when it can (or
 * when it is to be nobody's): work goes to someone on the project, and
 * not to a stakeholder.
 */
export async function ownerRefusal(
  projectId: string,
  ownerSubject: string | null
): Promise<string | null> {
  if (ownerSubject === null) return null;
  const member = await getDataStore().projects.member(projectId, ownerSubject);
  if (!member) return 'That person is not on this project.';
  if (!isProjectRole(member.role) || !canOwnWork(member.role))
    return 'Stakeholders and followers read the work but do not do it. Change their role first.';
  return null;
}
