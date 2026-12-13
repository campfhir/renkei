/**
 * Projects on the server: who may open one and as what, the project as
 * the screens show it, and starting one. Reads and writes go through the
 * data store; what a role may do is roles.ts's, and what is read off a
 * plan is plan.ts's.
 */

import { getDataStore, type ProjectRecord } from '@renkei/db';
import { isUuid } from '@/lib/uuid';
import { dayOf, type MemberView, type MilestoneView, type ProjectView } from './plan';
import type { NewProjectRequest } from './requests';
import { canOwnWork, isDeliverableStatus, isProjectRole, type ProjectRole } from './roles';

export interface ProjectAccess {
  project: ProjectRecord;
  role: ProjectRole;
}

/** The project and this person's role on it; null when there is none or they are not on it. */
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
  return { project, role: member.role };
}

/** The projects this person is on, as the screens show them, most recently changed first. */
export async function loadProjects(subject: string): Promise<ProjectView[]> {
  return viewsOf(subject, await getDataStore().projects.listForMember(subject));
}

/** These projects as `subject` sees them; one they are not on is left out. */
async function viewsOf(subject: string, projects: ProjectRecord[]): Promise<ProjectView[]> {
  const store = getDataStore();
  const ids = projects.map((project) => project.id);
  const [members, milestones, deliverables] = await Promise.all([
    store.projects.listMembers(ids),
    store.projects.listMilestones(ids),
    store.projects.listDeliverables(ids),
  ]);
  const subjects = [...new Set(members.map((member) => member.subject))];
  const identities = subjects.length > 0 ? await store.identities.listBySubjects(subjects) : [];
  const names = new Map(identities.map((row) => [row.subject, row.displayName ?? row.email]));

  return projects.flatMap((project) => {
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
              },
            ]
          : []
      );
    const mine = people.find((member) => member.subject === subject);
    if (!mine) return [];
    const plan: MilestoneView[] = milestones
      .filter((milestone) => milestone.projectId === project.id)
      .map((milestone) => ({
        id: milestone.id,
        name: milestone.name,
        dueDate: milestone.dueDate,
        doneOn: milestone.doneAt ? dayOf(milestone.doneAt) : null,
        deliverables: deliverables
          .filter((deliverable) => deliverable.milestoneId === milestone.id)
          .map((deliverable) => ({
            id: deliverable.id,
            name: deliverable.name,
            ownerSubject: deliverable.ownerSubject,
            status: isDeliverableStatus(deliverable.status) ? deliverable.status : 'not_started',
            dueDate: deliverable.dueDate,
          })),
      }));
    return [
      {
        id: project.id,
        name: project.name,
        goal: project.goal,
        targetDate: project.targetDate,
        myRole: mine.role,
        members: people,
        milestones: plan,
      },
    ];
  });
}

/** One project as this person sees it; null when there is none or they are not on it. */
export async function loadProject(subject: string, projectId: string): Promise<ProjectView | null> {
  if (!isUuid(projectId)) return null;
  const project = await getDataStore().projects.get(projectId);
  if (!project) return null;
  const [view] = await viewsOf(subject, [project]);
  return view ?? null;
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
    return 'A stakeholder follows the work but does not do it. Change their role first.';
  return null;
}
