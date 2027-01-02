/**
 * What is done to a project, by a person or by a bot acting for one:
 * the plan changed, a deliverable moved along, handed to a bot, handed
 * in, signed off or sent back, the charter written and answered. The
 * project's routes and the bots' tools (lib/mcp-tools/projects) both
 * end here, so a bot is held to exactly what its person may do
 * (roles.ts, charter.ts, sign-off.ts, bots.ts say what that is).
 *
 * Each answers done, or the refusal to pass on: a status, a code and
 * the sentence.
 */

import { DEACTIVATED_REFUSAL, isDeactivated } from '@/lib/people/deactivation';
import { getDataStore, type DeliverablePatch, type ProjectRecord } from '@renkei/db';
import { asRecord, isRecord, isString } from '@renkei/guards';
import { resolveArtifactAccess } from '@/lib/chat/artifact-access';
import { wrapKeyUnder } from '@/lib/chat/chat-keys';
import { openText, sealText } from '@/lib/chat/content-crypto';
import { getIdentityDisplay } from '@/lib/identity';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';
import { isUuid } from '@/lib/uuid';
import {
  canAnswerRequests,
  canKeepFiles,
  readFaq,
  readRequest,
  readRequestAnswer,
  REQUEST_TITLE_MAX_CHARS,
} from './asking';
import {
  canDecide,
  canWithdraw,
  DECISION_TITLE_MAX_CHARS,
  isDecisionRule,
  isDecisionStatus,
  isUndecided,
  isVote,
  overrideRefusal,
  readDecision,
  readDecisionStep,
  ruleMet,
  tally,
  voteRefusal,
  votesAs,
} from './decisions';
import { askProjectBot } from './bot-work';
import {
  askBotRefusal,
  botDeliverableRefusal,
  botTask,
  bringBotRefusal,
  removeBotRefusal,
  helperRefusal,
  leadCandidates,
  PICKUP_ASK,
  returnedAsk,
} from './bots';
import { charterInForce, charterRefusal, openCharter } from './charter';
import { pickLeadBot } from './lead-bot';
import { notifyProject } from './notify';
import {
  deleteProjectKey,
  lockedReason,
  projectCipher,
  revokeProjectKey,
  shareProjectKey,
} from './project-keys';
import { dayOf } from './plan';
import { loadProject, ownerRefusal } from './projects';
import {
  readCharterDecision,
  readCharterDraft,
  readDeliverable,
  readDeliverableChange,
  readDeliverableMove,
  readHelper,
  readMilestone,
  readBot,
  readBotFocus,
  readBotsLead,
  readBotTask,
  readMember,
  readMilestoneChange,
  readProjectChange,
  readSendBack,
  MAX_DELIVERABLES_PER_MILESTONE,
} from './requests';
import {
  ROLE_LABEL,
  canChangePlan,
  canManagePeople,
  deliverableChangeRefusal,
  isProjectRole,
  isTeam,
  memberChangeRefusal,
  seesInside,
  type ProjectRole,
} from './roles';
import { settleCharter } from './settle-charter';
import { sendBackRefusal, signersOf, signsOff } from './sign-off';
import {
  canSetFolder,
  readFolderChoice,
  sharePointName,
  type FolderOption,
  type FolderQuestion,
  type FolderView,
} from './sharepoint';
import {
  describeFolder,
  folderOptions,
  sharePointAccount,
  sharePointFor,
  uploadToFolder,
} from './sharepoint-folder';
import { actOnTransfer, startDriveTransfer } from '@/lib/transfers/transfers';
import { writeFields } from './describe-file';
import { fieldsBody, readDetailsEdit } from './file-details';
import { canMoveFiles, moveOf, startsAgain } from './moving';
import { ticketCards } from './ticket-cards';
import { readTicket, ticketKeyOf, ticketRefusal, TICKETS_MAX, type TicketsView } from './tickets';
import { writeUpdate } from './update-draft';
import {
  canCorrectUpdates,
  canPostUpdates,
  readUpdateText,
  updateFacts,
  updatePeriod,
} from './updates';
import { missingFor, permissionLabels } from './ceiling';
import { canCloseProject, closedRefusal, isClosedAs, readClosing } from './closing';
import { heldBy } from '@/lib/held';
import { has } from '@/lib/permissions';
import { canChangeRisks, readRisk, readRiskChange, riskLevel } from './risks';

/** Who is acting on a project: a person on it, or one of their bots for them. */
export interface ProjectActor {
  /** The person: the one at the keyboard, or the bot's. */
  subject: string;
  role: ProjectRole;
  project: ProjectRecord;
  /** The bot acting for them; null when it is the person themselves. */
  bot: { agentId: string; name: string } | null;
}

export interface Refused {
  ok: false;
  status: number;
  code: string;
  error: string;
}
export type Done<T = unknown> = ({ ok: true } & T) | Refused;

const refuse = (status: number, code: string, error: string): Refused => ({
  ok: false,
  status,
  code,
  error,
});
const invalid = (error: string): Refused => refuse(400, 'invalid', error);
const refused = (error: string): Refused => refuse(403, 'refused', error);
const PLAN_ONLY = refuse(
  403,
  'read-only',
  'Only the project manager and product owner change the plan.'
);
const NO_DELIVERABLE = refuse(404, 'not-found', 'No such deliverable');
const NO_MILESTONE = refuse(404, 'not-found', 'No such milestone');
const NO_DRAFT = refuse(404, 'not-found', 'No such draft of the charter');
const NO_PROJECT = refuse(404, 'not-found', 'No such project');

async function personName(subject: string): Promise<string> {
  const identity = await getIdentityDisplay(subject);
  return identity?.displayName || identity?.email || 'Someone';
}

/** Who did it, as a headline says it: "Ada Lovelace", or "Writer, for Ada Lovelace". */
async function nameOf(actor: ProjectActor): Promise<string> {
  const person = await personName(actor.subject);
  return actor.bot ? `${actor.bot.name}, for ${person}` : person;
}

/** What a notification about this actor's step starts from; a bot's person hears of it too. */
const told = (actor: ProjectActor, refUrl: string) => ({
  actorSubject: actor.subject,
  tellActor: actor.bot !== null,
  projectName: actor.project.name,
  refUrl,
});

/** The project's seal as the actor, or the refusal when its key does not open for them. */
async function sealer(
  actor: ProjectActor
): Promise<{ ok: true; seal: (text: string) => string } | Refused> {
  const cipher = await projectCipher(actor.project, actor.subject);
  if (cipher.unavailable)
    return refuse(
      409,
      'locked',
      lockedReason(cipher) ?? 'This could not be sealed under the project’s key; nothing was saved.'
    );
  return {
    ok: true,
    seal: (text) => {
      const sealed = sealText(text, cipher);
      if (!sealed.ok) throw new Error('the project key stopped sealing mid-request');
      return sealed.val;
    },
  };
}

// ——— a bot starting on work ———

/**
 * Start a bot on a deliverable that was handed to it. Best effort: the
 * step that led here has been made, and a bot that could not be started
 * is a line in the log and nothing under "Work so far".
 */
async function startBot(
  actor: ProjectActor,
  deliverableId: string,
  agentId: string,
  ask: string
): Promise<void> {
  const projectId = actor.project.id;
  try {
    const project = await loadProject(actor.subject, projectId);
    const milestone = project?.milestones.find((item) =>
      item.deliverables.some((deliverable) => deliverable.id === deliverableId)
    );
    const deliverable = milestone?.deliverables.find((item) => item.id === deliverableId);
    const bot = project?.bots.find((item) => item.agentId === agentId);
    if (!project || !milestone || !deliverable || !bot || !bot.enabled) return;
    const sealing = await sealer(actor);
    if (!sealing.ok) return;
    await askProjectBot({
      subject: bot.broughtBy,
      project,
      deliverable,
      agentId,
      task: botTask({
        ask,
        person: await personName(bot.broughtBy),
        focus: bot.focus,
        project,
        charter: charterInForce(project.charters)?.text ?? null,
        milestone: milestone.name,
        deliverable,
      }),
      sealed: sealing.seal(ask),
    });
  } catch (error) {
    logger.warn(
      'a bot was handed work on the project "{project}" by {actor} but could not be started on it; the work stays with its person: {error}',
      {
        component: 'projects/acting',
        ...(await whoIs(actor.subject)),
        project: actor.project.name,
        projectId,
        deliverableId,
        agentId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}

/**
 * A deliverable has just become `ownerSubject`'s: when their rule is
 * that their bots take the lead, hand it to the one it suits and start
 * it.
 */
async function leadOn(
  actor: ProjectActor,
  deliverableId: string,
  ownerSubject: string | null
): Promise<void> {
  if (!ownerSubject) return;
  const store = getDataStore();
  const projectId = actor.project.id;
  const member = await store.projects.member(projectId, ownerSubject);
  if (!member?.botsLead) return;
  const project = await loadProject(actor.subject, projectId);
  const milestone = project?.milestones.find((item) =>
    item.deliverables.some((deliverable) => deliverable.id === deliverableId)
  );
  const deliverable = milestone?.deliverables.find((item) => item.id === deliverableId);
  if (!project || !milestone || !deliverable) return;
  const agentId = await pickLeadBot(
    ownerSubject,
    { name: deliverable.name, milestone: milestone.name, doneWhen: deliverable.doneWhen },
    leadCandidates(project.bots, ownerSubject)
  );
  if (!agentId) return;
  await store.projects.updateDeliverable(projectId, deliverableId, { helperAgentId: agentId });
  await startBot(actor, deliverableId, agentId, PICKUP_ASK);
}

// ——— the plan ———

/**
 * Change the project itself: its name, goal and target date (whoever
 * changes the plan), its sponsors and how many of them a charter needs
 * (the project manager). A sponsor is someone on the project; fewer
 * sponsors, or an easier rule, can be enough for a charter that was
 * waiting.
 */
export async function changeProject(actor: ProjectActor, body: unknown): Promise<Done> {
  if (!canChangePlan(actor.role))
    return refuse(
      403,
      'read-only',
      'Only the project manager and product owner change the project.'
    );
  const read = readProjectChange(body);
  if (!read.ok) return invalid(read.error);
  const { sponsors, ...change } = read.value;
  const choosesSponsors = sponsors !== undefined || change.charterApproval !== undefined;
  if (choosesSponsors && !canManagePeople(actor.role))
    return refuse(
      403,
      'read-only',
      'Only the project manager names the sponsors and how they approve.'
    );
  const rules =
    change.visibility !== undefined ||
    change.decisionRule !== undefined ||
    change.stakeholdersVote !== undefined;
  if (rules && !canManagePeople(actor.role))
    return refuse(
      403,
      'read-only',
      'Only the project manager says who can find the project and how it decides.'
    );
  // Opening a project to the whole organization is its own permission.
  if (change.visibility === 'public' && !has(await heldBy(actor.subject), 'projects.public'))
    return refuse(403, 'refused', 'Your roles do not allow opening a project to everyone.');
  const store = getDataStore();
  const projectId = actor.project.id;
  if (sponsors !== undefined) {
    const members = await store.projects.listMembers([projectId]);
    if (sponsors.some((subject) => !members.some((member) => member.subject === subject)))
      return invalid('A sponsor is someone on the project. Add them first.');
  }
  if (Object.keys(change).length > 0 && !(await store.projects.update(projectId, change)))
    return NO_PROJECT;
  if (sponsors !== undefined) await store.projects.setSponsors(projectId, sponsors);
  if (choosesSponsors) {
    const project = await loadProject(actor.subject, projectId);
    if (project) await settleCharter(project);
  }
  return { ok: true };
}

/** Delete the project, with its plan, charter and people (the project manager). Its key goes with it. */
export async function deleteProject(actor: ProjectActor): Promise<Done> {
  if (!canManagePeople(actor.role))
    return refuse(403, 'read-only', 'Only the project manager deletes the project.');
  if (!(await getDataStore().projects.delete(actor.project.id))) return NO_PROJECT;
  await deleteProjectKey(actor.project.id);
  return { ok: true };
}

/**
 * End the project, open it again, or put a closed one away: the project
 * manager's, and a person's. Everyone on it is told when it ends and
 * when it opens again.
 */
export async function closeProject(actor: ProjectActor, body: unknown): Promise<Done> {
  if (!canCloseProject(actor.role))
    return refuse(
      403,
      'read-only',
      'Only the project manager closes a project, opens it again or archives it.'
    );
  if (actor.bot) return refused('Ending a project is for a person to decide.');
  const read = readClosing(body);
  if (!read.ok) return invalid(read.error);
  const step = read.value;
  const store = getDataStore();
  const projectId = actor.project.id;
  const closedAs = isClosedAs(actor.project.closedAs) ? actor.project.closedAs : null;
  const tellEveryone = async (kind: 'project_closed' | 'project_reopened', headline: string) =>
    notifyProject({
      ...told(actor, `/projects/${projectId}`),
      kind,
      to: (await store.projects.listMembers([projectId])).map((member) => member.subject),
      headline,
    });

  if (step.step === 'archive') {
    if (!closedAs)
      return refused('Only a project that has ended is archived. Complete or cancel it first.');
    await store.projects.update(projectId, { archivedAt: step.archived ? new Date() : null });
    return { ok: true };
  }
  if (step.step === 'reopen') {
    if (!closedAs) return refused('This project is already open.');
    await store.projects.update(projectId, {
      closedAs: null,
      closedAt: null,
      closedBy: null,
      closingNote: null,
      archivedAt: null,
    });
    await tellEveryone(
      'project_reopened',
      `${await nameOf(actor)} opened “${actor.project.name}” again`
    );
    return { ok: true };
  }
  if (closedAs) return refused(closedRefusal(closedAs));
  let closingNote: string | null = null;
  if (step.note) {
    const sealing = await sealer(actor);
    if (!sealing.ok) return sealing;
    closingNote = sealing.seal(step.note);
  }
  await store.projects.update(projectId, {
    closedAs: step.as,
    closedAt: new Date(),
    closedBy: actor.subject,
    closingNote,
  });
  await tellEveryone(
    'project_closed',
    `${await nameOf(actor)} marked “${actor.project.name}” ${step.as}`
  );
  return { ok: true };
}

// ——— people and their bots ———

async function membersOf(projectId: string) {
  const members = await getDataStore().projects.listMembers([projectId]);
  return members.flatMap((member) =>
    isProjectRole(member.role) ? [{ subject: member.subject, role: member.role }] : []
  );
}

/**
 * Put a person on the project, or change their role (the project
 * manager). People come from the organization's directory only; the
 * project's key is wrapped for them.
 */
export async function putMember(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ subject: string; role: ProjectRole }>> {
  const read = readMember(body);
  if (!read.ok) return invalid(read.error);
  const member = read.value;
  const projectId = actor.project.id;
  const refusal = memberChangeRefusal(
    await membersOf(projectId),
    actor.subject,
    member.subject,
    member.role
  );
  if (refusal) return refused(refusal);
  const store = getDataStore();
  if (!(await store.identities.get(member.subject)))
    return invalid('That person is not in your organization.');
  // Someone deactivated stays on the projects they were on; they are not put on new ones.
  const onIt = (await membersOf(projectId)).some((one) => one.subject === member.subject);
  if (!onIt && (await isDeactivated(member.subject))) return invalid(DEACTIVATED_REFUSAL);
  // The organization says how far a person's role on a project can go.
  const missing = missingFor(member.role, await heldBy(member.subject));
  if (missing.length > 0)
    return refuse(
      403,
      'ceiling',
      `Their roles do not allow ${ROLE_LABEL[member.role]} (${permissionLabels(missing)}). Ask an administrator.`
    );
  await store.projects.putMember(projectId, { ...member, addedBy: actor.subject });
  await shareProjectKey(actor.project, actor.subject, member.subject);
  return { ok: true, subject: member.subject, role: member.role };
}

/**
 * Take a person off the project (the project manager, or the person
 * themselves). Their copy of the key is forgotten; when the person who
 * started it goes, it becomes a remaining manager's.
 */
export async function removeMember(actor: ProjectActor, subject: string): Promise<Done> {
  if (!subject) return invalid('Say who to take off the project.');
  const projectId = actor.project.id;
  const refusal = memberChangeRefusal(await membersOf(projectId), actor.subject, subject, null);
  if (refusal) return refused(refusal);
  const store = getDataStore();
  await store.projects.removeMember(projectId, subject);
  if (subject === actor.project.ownerSubject) {
    const heir = (await membersOf(projectId)).find((member) => member.role === 'manager');
    if (heir) await store.projects.update(projectId, { ownerSubject: heir.subject });
  }
  await revokeProjectKey(projectId, subject);
  return { ok: true };
}

/**
 * Bring one of the person's own bots into the project, saying what it is
 * there for (`focus`); a bot already on it has its focus said again.
 */
export async function bringBot(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ agentId: string; name: string }>> {
  const agentId = readBot(body);
  if (!agentId) return invalid('Say which bot to bring in.');
  const store = getDataStore();
  const bot = await store.agents.find(agentId, { ownerSubject: actor.subject });
  const refusal = bringBotRefusal(actor.role, actor.subject, bot);
  if (refusal || !bot) return refused(refusal ?? 'No such bot.');
  const focus = readBotFocus(body);
  const added = await store.projects.addBot(
    actor.project.id,
    agentId,
    actor.subject,
    focus ?? null
  );
  if (!added && focus !== undefined)
    await store.projects.setBotFocus(actor.project.id, agentId, focus);
  return { ok: true, agentId, name: bot.name };
}

/** The person's own rule on this project: work given to them goes straight to one of their bots. */
export async function setBotsLead(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ lead: boolean }>> {
  const lead = readBotsLead(body);
  if (lead === null) return invalid('Say whether your bots take the lead.');
  const refusal = bringBotRefusal(actor.role, actor.subject, { ownerSubject: actor.subject });
  if (refusal) return refused(refusal);
  await getDataStore().projects.setBotsLead(actor.project.id, actor.subject, lead);
  return { ok: true, lead };
}

/** Take a bot off (whoever brought it in, or the project manager); it stops its work here. */
export async function removeBot(actor: ProjectActor, body: unknown): Promise<Done> {
  const agentId = readBot(body);
  const store = getDataStore();
  const bot = (await store.projects.listBots([actor.project.id])).find(
    (row) => row.agentId === agentId
  );
  if (!agentId || !bot) return refuse(404, 'not-found', 'That bot is not on this project.');
  const refusal = removeBotRefusal(actor.role, actor.subject, bot);
  if (refusal) return refused(refusal);
  await store.projects.removeBot(actor.project.id, agentId);
  return { ok: true };
}

export async function addMilestone(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ milestoneId: string }>> {
  if (!canChangePlan(actor.role)) return PLAN_ONLY;
  const read = readMilestone(body);
  if (!read.ok) return invalid(read.error);
  const milestoneId = await getDataStore().projects.addMilestone(actor.project.id, read.value);
  return { ok: true, milestoneId };
}

export async function changeMilestone(
  actor: ProjectActor,
  milestoneId: string,
  body: unknown
): Promise<Done> {
  if (!canChangePlan(actor.role)) return PLAN_ONLY;
  if (!isUuid(milestoneId)) return NO_MILESTONE;
  const read = readMilestoneChange(body);
  if (!read.ok) return invalid(read.error);
  const { done, position, ...rest } = read.value;
  const projects = getDataStore().projects;
  const updated = await projects.updateMilestone(actor.project.id, milestoneId, {
    ...rest,
    ...(done === undefined ? {} : { doneAt: done ? new Date() : null }),
  });
  if (!updated) return NO_MILESTONE;
  if (position !== undefined) await projects.moveMilestone(actor.project.id, milestoneId, position);
  return { ok: true };
}

/** Remove a milestone with its deliverables (whoever changes the plan). */
export async function removeMilestone(actor: ProjectActor, milestoneId: string): Promise<Done> {
  if (!canChangePlan(actor.role)) return PLAN_ONLY;
  if (!isUuid(milestoneId)) return NO_MILESTONE;
  const deleted = await getDataStore().projects.deleteMilestone(actor.project.id, milestoneId);
  return deleted ? { ok: true } : NO_MILESTONE;
}

export async function addDeliverable(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ deliverableId: string }>> {
  if (!canChangePlan(actor.role)) return PLAN_ONLY;
  const read = readDeliverable(body);
  if (!read.ok) return invalid(read.error);
  const { milestoneId, ...deliverable } = read.value;
  const projectId = actor.project.id;
  const unfit = await ownerRefusal(projectId, deliverable.ownerSubject);
  if (unfit) return invalid(unfit);
  const deliverableId = isUuid(milestoneId)
    ? await getDataStore().projects.addDeliverable(projectId, milestoneId, deliverable)
    : null;
  if (!deliverableId) return NO_MILESTONE;
  await leadOn(actor, deliverableId, deliverable.ownerSubject);
  return { ok: true, deliverableId };
}

// ——— one deliverable ———

/**
 * Change a deliverable: `{ sendBack: note }` sends it back, `{ helper }`
 * hands it to one of its owner's bots (or takes it back), `{ position }`
 * or `{ milestoneId }` moves it in the plan, anything else is a change
 * to its name, date, owner, status or what done looks like. Blocked is
 * a status that comes with what is in the way (`blockedReason`), which
 * whoever runs the plan is told and which goes when the work moves on.
 * `decides` false is a caller that may move work along but not judge it:
 * it cannot make a deliverable done or open a done one again.
 */
export async function changeDeliverable(
  actor: ProjectActor,
  deliverableId: string,
  body: unknown,
  decides = true
): Promise<Done> {
  const store = getDataStore();
  const projectId = actor.project.id;
  const [deliverables, memberRows] = await Promise.all([
    store.projects.listDeliverables([projectId]),
    store.projects.listMembers([projectId]),
  ]);
  const deliverable = deliverables.find((row) => row.id === deliverableId);
  if (!deliverable) return NO_DELIVERABLE;
  if (actor.bot) {
    const notItsOwn = botDeliverableRefusal(actor.role, deliverable, actor.bot.agentId);
    if (notItsOwn) return refused(notItsOwn);
  }
  const members = memberRows.flatMap((member) =>
    isProjectRole(member.role) ? [{ subject: member.subject, role: member.role }] : []
  );
  const me = actor.subject;
  const tell = told(actor, `/projects/${projectId}/deliverables/${deliverableId}`);

  const sentBack = readSendBack(body);
  if (sentBack) {
    if (!sentBack.ok) return invalid(sentBack.error);
    if (!decides) return refused('Sending work back is a person’s to decide.');
    const refusal = sendBackRefusal(members, me, deliverable);
    if (refusal) return refused(refusal);
    const sealing = await sealer(actor);
    if (!sealing.ok) return sealing;
    await store.projects.updateDeliverable(projectId, deliverableId, {
      status: 'in_progress',
      reviewedBy: me,
      reviewedAt: new Date(),
      reviewNote: sealing.seal(sentBack.value),
    });
    notifyProject({
      ...tell,
      kind: 'project_sent_back',
      to: [deliverable.ownerSubject],
      headline: `${await nameOf(actor)} sent “${deliverable.name}” back with a note`,
    });
    // The bot that did the work puts right what the note says.
    if (deliverable.helperAgentId)
      await startBot(actor, deliverableId, deliverable.helperAgentId, returnedAsk(sentBack.value));
    return { ok: true };
  }

  const helper = readHelper(body);
  if (helper) {
    if (actor.bot) return refused('Work is handed to a bot by the person it was given to.');
    const bots = await store.projects.listBots([projectId]);
    const refusal = helperRefusal(me, deliverable, bots, helper.agentId);
    if (refusal) return refused(refusal);
    await store.projects.updateDeliverable(projectId, deliverableId, {
      helperAgentId: helper.agentId,
    });
    if (helper.agentId && helper.agentId !== deliverable.helperAgentId)
      await startBot(actor, deliverableId, helper.agentId, PICKUP_ASK);
    return { ok: true };
  }

  const move = readDeliverableMove(body);
  if (move) {
    if (!move.ok) return invalid(move.error);
    if (!canChangePlan(actor.role)) return PLAN_ONLY;
    const milestoneId = move.value.milestoneId ?? deliverable.milestoneId;
    const placed = await store.projects.moveDeliverable(projectId, deliverableId, {
      milestoneId,
      // No place given: last under its milestone.
      position: move.value.position ?? MAX_DELIVERABLES_PER_MILESTONE,
    });
    if (!placed) return NO_MILESTONE;
    // A move alone is done; one sent with other changes goes on to them.
    const { milestoneId: _to, position: _place, ...rest } = asRecord(body);
    if (Object.keys(rest).length === 0) return { ok: true };
    body = rest;
  }

  const read = readDeliverableChange(body);
  if (!read.ok) return invalid(read.error);
  const { doneWhen, blockedReason, ...change } = read.value;
  const status = change.status ?? deliverable.status;
  if (blockedReason !== undefined && status !== 'blocked')
    return invalid('Only blocked work says what is in the way.');
  const moved = change.status !== undefined && change.status !== deliverable.status;
  if (!decides && moved && (change.status === 'done' || deliverable.status === 'done'))
    return refused(
      'Signing work off, and opening it again, is a person’s to decide. Propose it with project_deliverable_sign_off.'
    );
  const refusal = deliverableChangeRefusal(
    actor.role,
    me,
    deliverable,
    read.value,
    signsOff(members, me)
  );
  if (refusal) return refused(refusal);
  if (change.ownerSubject) {
    const unfit = await ownerRefusal(projectId, change.ownerSubject);
    if (unfit) return invalid(unfit);
  }
  const patch: DeliverablePatch = { ...change };
  const handedOn =
    change.ownerSubject !== undefined && change.ownerSubject !== deliverable.ownerSubject;
  // A bot works on what was given to its person: it does not follow the work to someone else.
  if (handedOn) patch.helperAgentId = null;
  if (doneWhen !== undefined) {
    const sealing = await sealer(actor);
    if (!sealing.ok) return sealing;
    patch.doneWhen = doneWhen.length > 0 ? sealing.seal(JSON.stringify(doneWhen)) : null;
  }
  if (blockedReason !== undefined) {
    const sealing = await sealer(actor);
    if (!sealing.ok) return sealing;
    patch.blockedReason = sealing.seal(blockedReason);
  }
  // What was in the way goes with the status it explained.
  if (moved && deliverable.status === 'blocked') patch.blockedReason = null;
  if (moved && change.status === 'in_review') patch.handedInAt = new Date();
  if (moved && change.status === 'done') {
    patch.reviewedBy = me;
    patch.reviewedAt = new Date();
    patch.reviewNote = null;
  }
  const updated = await store.projects.updateDeliverable(projectId, deliverableId, patch);
  if (!updated) return NO_DELIVERABLE;
  if (moved && change.status === 'blocked')
    notifyProject({
      ...tell,
      kind: 'project_blocked',
      to: members.filter((member) => canChangePlan(member.role)).map((member) => member.subject),
      headline: `${await nameOf(actor)} marked “${deliverable.name}” blocked: ${blockedReason}`,
    });
  if (moved && change.status === 'in_review')
    notifyProject({
      ...tell,
      kind: 'project_sign_off_waiting',
      to: signersOf(members).map((member) => member.subject),
      headline: `${await nameOf(actor)} handed in “${deliverable.name}” for you to sign off`,
    });
  if (moved && change.status === 'done')
    notifyProject({
      ...tell,
      kind: 'project_signed_off',
      to: [change.ownerSubject ?? deliverable.ownerSubject],
      headline: `${await nameOf(actor)} signed off “${deliverable.name}”`,
    });
  if (handedOn) await leadOn(actor, deliverableId, change.ownerSubject ?? null);
  return { ok: true };
}

/** Remove a deliverable from the plan (whoever changes the plan). */
export async function removeDeliverable(actor: ProjectActor, deliverableId: string): Promise<Done> {
  if (!canChangePlan(actor.role)) return PLAN_ONLY;
  const deleted =
    isUuid(deliverableId) &&
    (await getDataStore().projects.deleteDeliverable(actor.project.id, deliverableId));
  return deleted ? { ok: true } : NO_DELIVERABLE;
}

/**
 * Ask the bot helping with a deliverable for more (the person who
 * brought it in): a run of the bot on their accounts, what was typed
 * kept sealed under the project's key.
 */
export async function askBot(
  actor: ProjectActor,
  deliverableId: string,
  body: unknown
): Promise<Done<{ runId: string }>> {
  const read = readBotTask(body);
  if (!read.ok) return invalid(read.error);
  const project = await loadProject(actor.subject, actor.project.id);
  const milestone = project?.milestones.find((item) =>
    item.deliverables.some((deliverable) => deliverable.id === deliverableId)
  );
  const deliverable = milestone?.deliverables.find((item) => item.id === deliverableId);
  if (!project || !milestone || !deliverable) return NO_DELIVERABLE;
  const refusal = askBotRefusal(actor.subject, deliverable, project.bots);
  if (refusal || !deliverable.helperAgentId)
    return refused(refusal ?? 'No bot is helping with this deliverable.');
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const asked = await askProjectBot({
    subject: actor.subject,
    project,
    deliverable,
    agentId: deliverable.helperAgentId,
    task: botTask({
      ask: read.value,
      person:
        project.members.find((member) => member.subject === actor.subject)?.name ?? 'its owner',
      focus: project.bots.find((bot) => bot.agentId === deliverable.helperAgentId)?.focus ?? null,
      project,
      charter: charterInForce(project.charters)?.text ?? null,
      milestone: milestone.name,
      deliverable,
    }),
    sealed: sealing.seal(read.value),
  });
  if (!asked.ok) return refuse(503, 'not-started', `${asked.error} Nothing was asked.`);
  return { ok: true, runId: asked.runId };
}

// ——— the charter ———

/** A new version of the charter, as a draft; its id. */
export async function writeCharter(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ id: string }>> {
  const read = readCharterDraft(body);
  if (!read.ok) return invalid(read.error);
  const project = await loadProject(actor.subject, actor.project.id);
  if (!project) return NO_PROJECT;
  if (!seesInside(actor.role)) return refused('The charter is for the people on the project.');
  const refusal = charterRefusal(actor, project, 'write');
  if (refusal) return refused(refusal);
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const id = await getDataStore().projects.addCharter(project.id, {
    authorSubject: actor.subject,
    body: sealing.seal(JSON.stringify(read.value.text)),
    summary: read.value.summary ? sealing.seal(read.value.summary) : null,
  });
  return id
    ? { ok: true, id }
    : refuse(409, 'refused', 'A version is already being written. One at a time.');
}

/**
 * The version being written: its text changed, or a step taken with it
 * (`{ step }`: send, approve, override, sendBack with a note).
 */
/** Withdraw the draft being written (its author, or whoever changes the plan). */
export async function withdrawCharter(actor: ProjectActor, charterId: string): Promise<Done> {
  const project = await loadProject(actor.subject, actor.project.id);
  if (!project) return NO_PROJECT;
  if (openCharter(project.charters)?.id !== charterId) return NO_DRAFT;
  const refusal = charterRefusal(actor, project, 'withdraw');
  if (refusal) return refused(refusal);
  await getDataStore().projects.deleteCharter(actor.project.id, charterId);
  return { ok: true };
}

export async function changeCharter(
  actor: ProjectActor,
  charterId: string,
  body: unknown
): Promise<Done> {
  const me = actor.subject;
  const projectId = actor.project.id;
  const project = await loadProject(me, projectId);
  if (!project) return NO_PROJECT;
  const open = openCharter(project.charters);
  if (!open || open.id !== charterId) return NO_DRAFT;
  const store = getDataStore();
  const tell = told(actor, `/projects/${projectId}?tab=charter`);

  const decision = readCharterDecision(body);
  if (!decision) {
    const read = readCharterDraft(body);
    if (!read.ok) return invalid(read.error);
    const refusal = charterRefusal(actor, project, 'edit');
    if (refusal) return refused(refusal);
    const sealing = await sealer(actor);
    if (!sealing.ok) return sealing;
    await store.projects.updateCharter(projectId, charterId, {
      body: sealing.seal(JSON.stringify(read.value.text)),
      summary: read.value.summary ? sealing.seal(read.value.summary) : null,
    });
    return { ok: true };
  }
  if (!decision.ok) return invalid(decision.error);
  const refusal = charterRefusal(actor, project, decision.value.step);
  if (refusal) return refused(refusal);
  const name = await nameOf(actor);

  if (decision.value.step === 'send') {
    await store.projects.updateCharter(projectId, charterId, {
      status: 'waiting',
      sentAt: new Date(),
    });
    notifyProject({
      ...tell,
      kind: 'project_charter_waiting',
      to: project.sponsors,
      headline: `${name} sent you the charter of “${project.name}” to approve`,
    });
    return { ok: true };
  }
  if (decision.value.step === 'sendBack') {
    const sealing = await sealer(actor);
    if (!sealing.ok) return sealing;
    await store.projects.updateCharter(projectId, charterId, {
      status: 'draft',
      decidedBy: me,
      decidedAt: new Date(),
      note: sealing.seal(decision.value.note),
    });
    notifyProject({
      ...tell,
      kind: 'project_charter_sent_back',
      to: [open.authorSubject],
      headline: `${name} sent the charter of “${project.name}” back with a note`,
    });
    return { ok: true };
  }
  const fields = {
    component: 'projects/acting',
    ...(await whoIs(me)),
    version: open.version,
    project: project.name,
    projectId,
    ...(actor.bot ? { agentId: actor.bot.agentId, bot: actor.bot.name } : {}),
  };
  if (decision.value.step === 'override') {
    await store.projects.updateCharter(projectId, charterId, {
      status: 'approved',
      decidedBy: me,
      decidedAt: new Date(),
      note: null,
      override: true,
    });
    logger.info(
      '{actor} approved version {version} of the charter of the project "{project}" on its sponsors’ behalf',
      fields
    );
  } else {
    await store.projects.approveCharter(projectId, charterId, me);
    const settled = await settleCharter({
      ...project,
      charters: project.charters.map((charter) =>
        charter.id === charterId ? { ...charter, approvedBy: [...charter.approvedBy, me] } : charter
      ),
    });
    logger.info(
      settled
        ? '{actor} said yes to version {version} of the charter of the project "{project}", which puts it in force'
        : '{actor} said yes to version {version} of the charter of the project "{project}"; it waits for more sponsors',
      fields
    );
    if (!settled) return { ok: true };
  }
  notifyProject({
    ...tell,
    kind: 'project_charter_approved',
    to: [open.authorSubject],
    headline: `${name} approved the charter of “${project.name}”`,
  });
  return { ok: true };
}

// ——— requests ———

const NO_REQUEST = refuse(404, 'not-found', 'No such ask');
const NO_DECISION = refuse(404, 'not-found', 'No such decision');
const NO_FAQ = refuse(404, 'not-found', 'No such answer in the FAQ');
const ANSWERED = refused('This was already answered.');

const asksUrl = (projectId: string): string => `/projects/${projectId}?tab=asks`;
const decisionsUrl = (projectId: string): string => `/projects/${projectId}?tab=decisions`;

/** The subjects of everyone on the project in one of these roles. */
async function subjectsWho(projectId: string, may: (role: ProjectRole) => boolean) {
  return (await membersOf(projectId))
    .filter((member) => may(member.role))
    .map((member) => member.subject);
}

/**
 * Raise an ask: a question, or a request for something to be done or
 * changed. Anyone on the project may; whoever runs the plan is told.
 */
export async function sendRequest(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ requestId: string }>> {
  const read = readRequest(body);
  if (!read.ok) return invalid(read.error);
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const store = getDataStore();
  const projectId = actor.project.id;
  const ask = read.value;
  const requestId = await store.projects.addRequest(projectId, {
    askedBy: actor.subject,
    kind: ask.kind,
    title: ask.title ? sealing.seal(ask.title) : null,
    body: sealing.seal(ask.text),
  });
  notifyProject({
    ...told(actor, asksUrl(projectId)),
    kind: 'project_request_waiting',
    to: await subjectsWho(projectId, canAnswerRequests),
    headline:
      ask.kind === 'question'
        ? `${await nameOf(actor)} asked a question on “${actor.project.name}”`
        : `${await nameOf(actor)} asked for something on “${actor.project.name}”`,
  });
  return { ok: true, requestId };
}

/** Open a decision under the project's rule; the people who vote on it are told. */
async function openDecision(
  actor: ProjectActor,
  decision: {
    title: string;
    detail: string | null;
    requestId: string | null;
    stakeholdersVote?: boolean;
  },
  seal: (text: string) => string
): Promise<string> {
  const projectId = actor.project.id;
  const stakeholdersVote = actor.project.stakeholdersVote && decision.stakeholdersVote !== false;
  const decisionId = await getDataStore().projects.addDecision(projectId, {
    title: seal(decision.title),
    detail: decision.detail ? seal(decision.detail) : null,
    requestId: decision.requestId,
    rule: isDecisionRule(actor.project.decisionRule) ? actor.project.decisionRule : 'majority',
    stakeholdersVote,
    raisedBy: actor.subject,
  });
  notifyProject({
    ...told(actor, decisionsUrl(projectId)),
    kind: 'project_decision_open',
    to: await subjectsWho(projectId, (role) => votesAs(role, { stakeholdersVote }) !== null),
    headline: `A decision on “${actor.project.name}” is open for your vote: ${decision.title}`,
  });
  return decisionId;
}

/**
 * Answer an ask. Whoever runs the plan takes it on as a deliverable
 * under a milestone, answers it with a note (kept in the FAQ when they
 * say so), declines it with one, or puts it to a decision; whoever asked
 * may withdraw it while it waits. The person who asked is told.
 */
export async function answerRequest(
  actor: ProjectActor,
  requestId: string,
  body: unknown
): Promise<Done<{ deliverableId: string | null; decisionId: string | null }>> {
  if (actor.bot) return refused('An ask is answered by a person.');
  if (!isUuid(requestId)) return NO_REQUEST;
  const read = readRequestAnswer(body);
  if (!read.ok) return invalid(read.error);
  const given = read.value;
  const store = getDataStore();
  const projectId = actor.project.id;
  const request = (await store.projects.listRequests(projectId)).find(
    (item) => item.id === requestId
  );
  // An ask someone reading along did not raise is not theirs to know of.
  if (!request || (!isTeam(actor.role) && request.askedBy !== actor.subject)) return NO_REQUEST;
  if (
    given.kind === 'withdraw' ? request.askedBy !== actor.subject : !canAnswerRequests(actor.role)
  )
    return refused(
      given.kind === 'withdraw'
        ? 'Only whoever asked withdraws it.'
        : 'The project manager or product owner answers asks.'
    );
  if (request.status !== 'open') return ANSWERED;
  const now = new Date();
  const waiting = (await store.projects.listDecisions(projectId)).filter(
    (decision) =>
      decision.requestId === requestId && isUndecided({ status: asStatus(decision.status) })
  );

  if (given.kind === 'withdraw') {
    const withdrawn = await store.projects.answerRequest(projectId, requestId, {
      status: 'withdrawn',
      answeredBy: actor.subject,
      answeredAt: now,
      note: null,
      deliverableId: null,
    });
    if (!withdrawn) return ANSWERED;
    // The decision it was put to goes with it.
    for (const decision of waiting)
      await store.projects.decideDecision(projectId, decision.id, {
        status: 'withdrawn',
        reason: null,
        overrideNote: null,
        deferredUntil: null,
        decidedBy: actor.subject,
        decidedAt: now,
        deliverableId: null,
      });
    return { ok: true, deliverableId: null, decisionId: null };
  }

  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const opened = async (stored: string | null) => (stored ? openAs(actor, stored) : null);
  if (given.kind === 'decide') {
    if (waiting.length > 0) return refused('This is already waiting on a decision.');
    const text = await opened(request.body);
    const title = (await opened(request.title)) ?? text;
    if (!title) return refuse(409, 'locked', 'The ask cannot be read right now.');
    const decisionId = await openDecision(
      actor,
      {
        title: title.slice(0, DECISION_TITLE_MAX_CHARS),
        detail: request.title ? text : null,
        requestId,
        ...(given.stakeholdersVote === undefined
          ? {}
          : { stakeholdersVote: given.stakeholdersVote }),
      },
      sealing.seal
    );
    return { ok: true, deliverableId: null, decisionId };
  }

  let deliverableId: string | null = null;
  if (given.kind === 'accept') {
    deliverableId = await store.projects.addDeliverable(projectId, given.milestoneId, {
      name: given.name,
      ownerSubject: null,
      dueDate: null,
    });
    if (!deliverableId) return NO_MILESTONE;
  }
  const status =
    given.kind === 'accept' ? 'accepted' : given.kind === 'answer' ? 'answered' : 'declined';
  const answered = await store.projects.answerRequest(projectId, requestId, {
    status,
    answeredBy: actor.subject,
    answeredAt: now,
    note: given.note ? sealing.seal(given.note) : null,
    deliverableId,
  });
  if (!answered) return ANSWERED;
  if (given.kind === 'answer' && given.faq) {
    const question = (await opened(request.title)) ?? (await opened(request.body));
    if (question)
      await store.projects.addFaq(projectId, {
        question: sealing.seal(question.slice(0, REQUEST_TITLE_MAX_CHARS)),
        answer: sealing.seal(given.note),
        answeredBy: actor.subject,
        requestId,
      });
  }
  const name = await nameOf(actor);
  notifyProject({
    ...told(actor, asksUrl(projectId)),
    kind: 'project_request_answered',
    to: [request.askedBy],
    headline:
      status === 'accepted'
        ? `${name} took on what you asked for on “${actor.project.name}”`
        : status === 'answered'
          ? `${name} answered what you asked on “${actor.project.name}”`
          : `${name} declined what you asked on “${actor.project.name}”`,
  });
  return { ok: true, deliverableId, decisionId: null };
}

// ——— the FAQ ———

const FAQ_ONLY = refused('The project manager or product owner keeps the FAQ.');

/** Write an answer into the FAQ by hand (whoever runs the plan). */
export async function addFaq(actor: ProjectActor, body: unknown): Promise<Done<{ faqId: string }>> {
  if (!canAnswerRequests(actor.role)) return FAQ_ONLY;
  const read = readFaq(body, { whole: true });
  if (!read.ok) return invalid(read.error);
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const { question = '', answer = '' } = read.value;
  const faqId = await getDataStore().projects.addFaq(actor.project.id, {
    question: sealing.seal(question),
    answer: sealing.seal(answer),
    answeredBy: actor.subject,
    requestId: null,
  });
  return { ok: true, faqId };
}

export async function changeFaq(actor: ProjectActor, faqId: string, body: unknown): Promise<Done> {
  if (!canAnswerRequests(actor.role)) return FAQ_ONLY;
  if (!isUuid(faqId)) return NO_FAQ;
  const read = readFaq(body, { whole: false });
  if (!read.ok) return invalid(read.error);
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const { question, answer } = read.value;
  const changed = await getDataStore().projects.updateFaq(actor.project.id, faqId, {
    ...(question ? { question: sealing.seal(question) } : {}),
    ...(answer ? { answer: sealing.seal(answer) } : {}),
  });
  return changed ? { ok: true } : NO_FAQ;
}

export async function removeFaq(actor: ProjectActor, faqId: string): Promise<Done> {
  if (!canAnswerRequests(actor.role)) return FAQ_ONLY;
  if (!isUuid(faqId)) return NO_FAQ;
  return (await getDataStore().projects.deleteFaq(actor.project.id, faqId)) ? { ok: true } : NO_FAQ;
}

// ——— decisions ———

const asStatus = (status: string) => (isDecisionStatus(status) ? status : 'open');

/** Write something down to be decided (the team). It opens for votes. */
export async function raiseDecision(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ decisionId: string }>> {
  if (!isTeam(actor.role))
    return refused('The people working on the project put things to a decision. Ask in its chat.');
  if (actor.bot) return refused('A decision is put by a person.');
  const read = readDecision(body);
  if (!read.ok) return invalid(read.error);
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const decisionId = await openDecision(actor, { ...read.value, requestId: null }, sealing.seal);
  return { ok: true, decisionId };
}

/**
 * Vote on a decision, decide it, or take it back (decisions.ts says who
 * may do which). Accepting one its rule does not carry needs a note on
 * why. What is decided of an ask is its answer: accepted, it becomes the
 * deliverable named, or stands answered; rejected, it is declined.
 */
export async function changeDecision(
  actor: ProjectActor,
  decisionId: string,
  body: unknown
): Promise<Done<{ deliverableId: string | null }>> {
  if (actor.bot) return refused('A decision is made by people.');
  if (!isUuid(decisionId)) return NO_DECISION;
  const read = readDecisionStep(body);
  if (!read.ok) return invalid(read.error);
  const given = read.value;
  const store = getDataStore();
  const projectId = actor.project.id;
  const row = (await store.projects.listDecisions(projectId)).find(
    (item) => item.id === decisionId
  );
  if (!row) return NO_DECISION;
  const members = await membersOf(projectId);
  const request = row.requestId
    ? (await store.projects.listRequests(projectId)).find((item) => item.id === row.requestId)
    : undefined;
  const decision = {
    status: asStatus(row.status),
    stakeholdersVote: row.stakeholdersVote,
    raisedBy: row.raisedBy,
    askedBy: request?.askedBy ?? null,
    votes: row.votes.flatMap((vote) =>
      isVote(vote.vote) ? [{ subject: vote.subject, vote: vote.vote }] : []
    ),
  };
  const viewer = { subject: actor.subject, role: actor.role };

  if (given.step === 'vote') {
    const refusal = voteRefusal(actor.role, decision);
    if (refusal) return refused(refusal);
    return (await store.projects.castVote(projectId, decisionId, actor.subject, given.vote))
      ? { ok: true, deliverableId: null }
      : NO_DECISION;
  }
  if (!isUndecided(decision)) return refused('This was already decided.');
  const now = new Date();
  const outcome = {
    reason: null,
    overrideNote: null,
    deferredUntil: null,
    decidedBy: actor.subject,
    decidedAt: now,
    deliverableId: null,
  };
  if (given.step === 'withdraw') {
    if (!canWithdraw(decision, viewer))
      return refused('Whoever put this to a decision, or whoever decides it, takes it back.');
    return (await store.projects.decideDecision(projectId, decisionId, {
      ...outcome,
      status: 'withdrawn',
    }))
      ? { ok: true, deliverableId: null }
      : NO_DECISION;
  }
  if (!canDecide(actor.role))
    return refused('The project manager or product owner records how a decision ended.');
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const title = (await openAs(actor, row.title)) ?? 'a decision';
  const tell = { ...told(actor, decisionsUrl(projectId)), to: members.map((item) => item.subject) };
  const name = await nameOf(actor);

  if (given.step === 'defer') {
    const deferred = await store.projects.decideDecision(projectId, decisionId, {
      ...outcome,
      status: 'deferred',
      reason: sealing.seal(given.reason),
      deferredUntil: given.until,
    });
    if (!deferred) return NO_DECISION;
    notifyProject({
      ...tell,
      kind: 'project_decided',
      headline: `${name} deferred “${title}” on “${actor.project.name}”`,
    });
    return { ok: true, deliverableId: null };
  }

  let deliverableId: string | null = null;
  if (given.step === 'accept') {
    const rule = isDecisionRule(row.rule) ? row.rule : 'majority';
    const unmet = overrideRefusal(ruleMet(rule, tally(decision, members).team), given.overrideNote);
    if (unmet) return refuse(409, 'rule-not-met', unmet);
    if (given.deliverable) {
      deliverableId = await store.projects.addDeliverable(
        projectId,
        given.deliverable.milestoneId,
        { name: given.deliverable.name, ownerSubject: null, dueDate: null }
      );
      if (!deliverableId) return NO_MILESTONE;
    }
  }
  const accepted = given.step === 'accept';
  const reason = given.reason ? sealing.seal(given.reason) : null;
  const decided = await store.projects.decideDecision(projectId, decisionId, {
    ...outcome,
    status: accepted ? 'accepted' : 'rejected',
    reason,
    overrideNote:
      given.step === 'accept' && given.overrideNote ? sealing.seal(given.overrideNote) : null,
    deliverableId,
  });
  if (!decided) return NO_DECISION;
  // The ask it came from is answered by the decision.
  if (request?.status === 'open')
    await store.projects.answerRequest(projectId, request.id, {
      status: !accepted ? 'declined' : deliverableId ? 'accepted' : 'answered',
      answeredBy: actor.subject,
      answeredAt: now,
      note: reason,
      deliverableId,
    });
  notifyProject({
    ...tell,
    kind: 'project_decided',
    headline: `${name} ${accepted ? 'accepted' : 'rejected'} “${title}” on “${actor.project.name}”`,
  });
  return { ok: true, deliverableId };
}

// ——— following ———

/**
 * Follow a public project: anyone in the organization may, and reads its
 * plan, updates, FAQ and decisions from then on. The project's key is
 * shared with them by whoever holds it.
 */
export async function followProject(subject: string, projectId: string): Promise<Done> {
  const store = getDataStore();
  const project = isUuid(projectId) ? await store.projects.get(projectId) : null;
  if (!project || project.visibility !== 'public') return NO_PROJECT;
  if (await store.projects.member(projectId, subject)) return { ok: true };
  if (isClosedAs(project.closedAs)) return refuse(409, 'closed', closedRefusal(project.closedAs));
  await store.projects.putMember(projectId, {
    subject,
    role: 'follower',
    note: null,
    addedBy: subject,
  });
  await shareProjectKey(project, project.ownerSubject, subject);
  return { ok: true };
}

// ——— risks ———

const NO_RISK = refuse(404, 'not-found', 'No such risk');
const RISKS_ONLY = refused('Stakeholders read the project’s risks. Raise one through its chat.');

/** Why a risk cannot be this person's to watch, or null when it can (or is nobody's). */
async function watcherRefusal(projectId: string, subject: string | null | undefined) {
  if (!subject) return null;
  return (await getDataStore().projects.member(projectId, subject))
    ? null
    : 'Whoever watches a risk is someone on the project.';
}

/**
 * Raise a risk. Anyone on the project but a stakeholder may. A high one
 * is told to whoever runs the plan.
 */
export async function addRisk(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ riskId: string }>> {
  if (!canChangeRisks(actor.role)) return RISKS_ONLY;
  const read = readRisk(body);
  if (!read.ok) return invalid(read.error);
  const risk = read.value;
  const projectId = actor.project.id;
  const notOn = await watcherRefusal(projectId, risk.ownerSubject);
  if (notOn) return invalid(notOn);
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const store = getDataStore();
  const riskId = await store.projects.addRisk(projectId, {
    ...risk,
    title: sealing.seal(risk.title),
    plan: risk.plan ? sealing.seal(risk.plan) : null,
    raisedBy: actor.subject,
  });
  if (riskLevel(risk.severity, risk.likelihood) === 'high') {
    const members = await store.projects.listMembers([projectId]);
    notifyProject({
      ...told(actor, `/projects/${projectId}?tab=risks`),
      kind: 'project_risk_raised',
      to: members
        .filter((member) => isProjectRole(member.role) && canChangePlan(member.role))
        .map((member) => member.subject),
      headline: `${await nameOf(actor)} raised a high risk on “${actor.project.name}”: ${risk.title}`,
    });
  }
  return { ok: true, riskId };
}

/** Change what a risk says, resolve it with how it ended, or open it again. */
export async function changeRisk(
  actor: ProjectActor,
  riskId: string,
  body: unknown
): Promise<Done> {
  if (!canChangeRisks(actor.role)) return RISKS_ONLY;
  if (!isUuid(riskId)) return NO_RISK;
  const read = readRiskChange(body);
  if (!read.ok) return invalid(read.error);
  const change = read.value;
  const store = getDataStore();
  const projectId = actor.project.id;
  if (change.step === 'reopen') {
    const reopened = await store.projects.updateRisk(projectId, riskId, {
      status: 'open',
      resolution: null,
      resolvedBy: null,
      resolvedAt: null,
    });
    return reopened ? { ok: true } : NO_RISK;
  }
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  if (change.step === 'resolve') {
    const resolved = await store.projects.updateRisk(projectId, riskId, {
      status: 'resolved',
      resolution: sealing.seal(change.resolution),
      resolvedBy: actor.subject,
      resolvedAt: new Date(),
    });
    return resolved ? { ok: true } : NO_RISK;
  }
  const notOn = await watcherRefusal(projectId, change.ownerSubject);
  if (notOn) return invalid(notOn);
  const { step: _step, milestoneIds, deliverableIds, title, plan, ...rest } = change;
  const changed = await store.projects.updateRisk(projectId, riskId, {
    ...rest,
    ...(title !== undefined ? { title: sealing.seal(title) } : {}),
    ...(plan !== undefined ? { plan: plan ? sealing.seal(plan) : null } : {}),
    ...(milestoneIds !== undefined && deliverableIds !== undefined
      ? { ties: { milestoneIds, deliverableIds } }
      : {}),
  });
  return changed ? { ok: true } : NO_RISK;
}

/** Take a risk off the project, as one raised by mistake: whoever changes the plan. */
export async function removeRisk(actor: ProjectActor, riskId: string): Promise<Done> {
  if (!canChangePlan(actor.role)) return PLAN_ONLY;
  if (!isUuid(riskId)) return NO_RISK;
  return (await getDataStore().projects.deleteRisk(actor.project.id, riskId))
    ? { ok: true }
    : NO_RISK;
}

// ——— updates ———

const NO_UPDATE = refuse(404, 'not-found', 'No such update');
const CORRECTING_ONLY = refused('Only the project manager corrects or deletes a posted update.');
const UPDATES_ONLY = refused('The project manager or product owner writes the project’s updates.');

/**
 * Write the project's draft update, replacing the one it had: with
 * `{ text }` as given, otherwise from the plan and the last days'
 * work. It reaches nobody until a person posts it; a bot that drafted
 * one tells its person it is waiting.
 */
export async function draftUpdate(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ updateId: string }>> {
  if (!canPostUpdates(actor.role)) return UPDATES_ONLY;
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const projectId = actor.project.id;
  const period = updatePeriod(dayOf(new Date()));
  let text: string;
  if (isRecord(body) && body.text !== undefined) {
    const read = readUpdateText(body);
    if (!read.ok) return invalid(read.error);
    text = read.value;
  } else {
    const project = await loadProject(actor.subject, projectId);
    if (!project) return NO_PROJECT;
    text = await writeUpdate(actor.subject, project, period, updateFacts(project, period));
  }
  const updateId = await getDataStore().projects.saveUpdateDraft(projectId, {
    body: sealing.seal(text),
    periodStart: period.start,
    periodEnd: period.end,
    draftedBy: actor.subject,
    draftedByAgentId: actor.bot?.agentId ?? null,
  });
  if (actor.bot)
    notifyProject({
      ...told(actor, `/projects/${projectId}?tab=updates`),
      kind: 'project_update_drafted',
      to: [actor.subject],
      headline: `${actor.bot.name} drafted an update of “${actor.project.name}” for you to post`,
    });
  return { ok: true, updateId };
}

/**
 * The draft update: `{ text }` saves it as edited; `{ post: true }`
 * (with the text as it stands on screen) posts it to everyone on the
 * project. Posting is a person's. A posted update takes `{ text }` from
 * the project manager, as a correction: it then says it was edited, and
 * with `{ tell: true }` everyone on the project is told.
 */
export async function changeUpdate(
  actor: ProjectActor,
  updateId: string,
  body: unknown
): Promise<Done> {
  if (!canPostUpdates(actor.role)) return UPDATES_ONLY;
  if (!isUuid(updateId)) return NO_UPDATE;
  const posting = isRecord(body) && body.post === true;
  if (posting && actor.bot) return refused('An update is posted by a person.');
  const store = getDataStore();
  const projectId = actor.project.id;
  const update = (await store.projects.listUpdates(projectId)).find((row) => row.id === updateId);
  if (!update) return NO_UPDATE;
  const sealing = await sealer(actor);
  if (!sealing.ok) return sealing;
  const written = isRecord(body) && body.text !== undefined ? readUpdateText(body) : null;
  if (written && !written.ok) return invalid(written.error);
  if (update.status === 'posted') {
    if (!canCorrectUpdates(actor.role)) return CORRECTING_ONLY;
    if (actor.bot) return refused('A posted update is corrected by a person.');
    if (posting || !written) return invalid('An update needs something in it.');
    const edited = await store.projects.editPostedUpdate(projectId, updateId, {
      body: sealing.seal(written.value),
      editedAt: new Date(),
    });
    if (!edited) return NO_UPDATE;
    if (isRecord(body) && body.tell === true) {
      const members = await store.projects.listMembers([projectId]);
      notifyProject({
        ...told(actor, `/projects/${projectId}?tab=updates`),
        kind: 'project_update_corrected',
        to: members.map((member) => member.subject),
        headline: `${await nameOf(actor)} corrected an update on “${actor.project.name}”`,
      });
    }
    return { ok: true };
  }
  const draft = update;
  const sealed = written ? sealing.seal(written.value) : draft.body;
  if (!posting) {
    if (!written) return invalid('An update needs something in it.');
    await store.projects.saveUpdateDraft(projectId, {
      body: sealed,
      periodStart: draft.periodStart,
      periodEnd: draft.periodEnd,
      draftedBy: draft.draftedBy,
      draftedByAgentId: draft.draftedByAgentId,
    });
    return { ok: true };
  }
  const posted = await store.projects.postUpdate(projectId, updateId, {
    body: sealed,
    postedBy: actor.subject,
    postedAt: new Date(),
  });
  if (!posted) return NO_UPDATE;
  const members = await store.projects.listMembers([projectId]);
  notifyProject({
    ...told(actor, `/projects/${projectId}?tab=updates`),
    kind: 'project_update_posted',
    to: members.map((member) => member.subject),
    headline: `${await nameOf(actor)} posted an update on “${actor.project.name}”`,
  });
  return { ok: true };
}

/**
 * Throw the draft update away (whoever writes updates), or delete a
 * posted one (the project manager, never a bot): nobody on the project
 * reads it after that.
 */
export async function discardUpdate(actor: ProjectActor, updateId: string): Promise<Done> {
  if (!canPostUpdates(actor.role)) return UPDATES_ONLY;
  if (!isUuid(updateId)) return NO_UPDATE;
  const projects = getDataStore().projects;
  if (await projects.discardUpdateDraft(actor.project.id, updateId)) return { ok: true };
  const posted = (await projects.listUpdates(actor.project.id)).some(
    (update) => update.id === updateId && update.status === 'posted'
  );
  if (!posted) return NO_UPDATE;
  if (!canCorrectUpdates(actor.role)) return CORRECTING_ONLY;
  if (actor.bot) return refused('A posted update is deleted by a person.');
  const gone = await projects.deletePostedUpdate(actor.project.id, updateId);
  return gone ? { ok: true } : NO_UPDATE;
}

// ——— files ———

const NO_FILE = refuse(404, 'not-found', 'No such file');
const FILES_ONLY = refused('Stakeholders read the project’s files but do not change them.');

/**
 * Put a file of the person's (their own, or one shared with them to
 * use) on the project. Its key is wrapped under the project's, so
 * everyone on the project opens it.
 */
export async function addFile(actor: ProjectActor, body: unknown): Promise<Done> {
  if (!canKeepFiles(actor.role)) return FILES_ONLY;
  const artifactId = isRecord(body) && isString(body.artifactId) ? body.artifactId : '';
  if (!isUuid(artifactId)) return NO_FILE;
  const access = await resolveArtifactAccess(actor.subject, artifactId);
  if (!access || access.role === 'read') return NO_FILE;
  const projectId = actor.project.id;
  const wrapped = await wrapKeyUnder(
    'artifact',
    { id: access.row.id, ownerSubject: access.row.ownerSubject },
    { kind: 'project', resourceId: projectId },
    actor.subject
  );
  if (!wrapped)
    return refuse(
      409,
      'locked',
      'The file could not be opened for the project just now; it was not added.'
    );
  await getDataStore().projects.addFile(projectId, artifactId, actor.subject);
  return { ok: true };
}

/**
 * Take a file off the project. The file itself stays where it is kept:
 * in its owner's library, or in SharePoint.
 */
export async function removeFile(actor: ProjectActor, fileId: string): Promise<Done> {
  if (!canKeepFiles(actor.role)) return FILES_ONLY;
  if (!isUuid(fileId)) return NO_FILE;
  const { projects } = getDataStore();
  const removed =
    (await projects.removeFile(actor.project.id, fileId)) ||
    (await projects.removeSharePointFile(actor.project.id, fileId));
  return removed ? { ok: true } : NO_FILE;
}

/**
 * Say what one of the project's SharePoint files is about: a title, a
 * description, tags. The title is written to the file's Title column in
 * SharePoint when the person can write there; the rest is the project's
 * own. A file kept in Renkei is described in the library.
 */
export async function editFileDetails(
  actor: ProjectActor,
  fileId: string,
  body: unknown
): Promise<Done> {
  if (!canKeepFiles(actor.role)) return FILES_ONLY;
  const read = readDetailsEdit(body);
  if (!read.ok) return invalid(read.error);
  if (!isUuid(fileId)) return NO_FILE;
  const { projects } = getDataStore();
  const files = await projects.listSharePointFiles([actor.project.id]);
  const file = files.find((row) => row.id === fileId);
  if (!file) return NO_FILE;
  await projects.setFileDetails(actor.project.id, fileId, {
    status: 'done',
    details: read.value,
    now: new Date(),
  });
  const { title } = read.value;
  if (title && title !== file.title && !actor.bot) {
    const auth = await sharePointFor(actor.subject, true);
    if (typeof auth !== 'string' && !(await writeFields(auth, file, fieldsBody(title))))
      logger.warn(
        '{actor} gave "{filename}" of the project "{project}" a title, but SharePoint did not take it; the project keeps the title and the library’s Title column was not written',
        {
          component: 'projects/file-details',
          ...(await whoIs(actor.subject)),
          filename: file.filename,
          project: actor.project.name,
          projectId: actor.project.id,
          fileId,
        }
      );
  }
  return { ok: true };
}

const FOLDER_ONLY = refused('Only the project manager says where the project’s files are kept.');
const NOT_A_BOT = refused('Where a project’s files are kept is for a person to choose.');
const noSharePoint = (error: string): Refused => refuse(409, 'no-sharepoint', error);

/** The project manager's SharePoint, to choose a folder with; a bot chooses none. */
async function folderAccess(actor: ProjectActor) {
  if (!canSetFolder(actor.role)) return FOLDER_ONLY;
  if (actor.bot) return NOT_A_BOT;
  const auth = await sharePointFor(actor.subject, true);
  return typeof auth === 'string' ? noSharePoint(auth) : { ok: true as const, auth };
}

/** The sites, libraries or folders the project manager is choosing among, as SharePoint shows them. */
export async function folderChoices(
  actor: ProjectActor,
  question: FolderQuestion
): Promise<Done<{ options: FolderOption[] }>> {
  const access = await folderAccess(actor);
  if (!access.ok) return access;
  const found = await folderOptions(access.auth, question);
  return found.ok ? { ok: true, options: found.value } : refuse(502, 'sharepoint', found.error);
}

/**
 * Keep the project's files in a SharePoint folder from now on. Whoever
 * chooses it must be able to write there themselves.
 */
export async function setFolder(
  actor: ProjectActor,
  body: unknown
): Promise<Done<{ folder: FolderView }>> {
  const read = readFolderChoice(body);
  if (!read.ok) return invalid(read.error);
  const access = await folderAccess(actor);
  if (!access.ok) return access;
  const found = await describeFolder(access.auth, read.value.driveId, read.value.folderId);
  if (!found.ok) return refuse(502, 'sharepoint', `${found.error} The folder was not changed.`);
  const folder = found.value;
  await getDataStore().projects.setFolder(actor.project.id, { ...folder, setBy: actor.subject });
  logger.info(
    '{actor} set the project "{project}" to keep its files in the SharePoint folder "{folder}"',
    {
      component: 'projects/sharepoint',
      ...(await whoIs(actor.subject)),
      project: actor.project.name,
      projectId: actor.project.id,
      folder: [folder.siteName, folder.libraryName, folder.folderPath].filter(Boolean).join(' / '),
      driveId: folder.driveId,
      folderId: folder.folderId,
    }
  );
  // The files the project already kept in Renkei follow, in the background.
  await moveFiles(actor);
  return {
    ok: true,
    folder: {
      site: folder.siteName,
      library: folder.libraryName,
      path: folder.folderPath,
      url: folder.webUrl,
    },
  };
}

/**
 * Move the files a project still keeps in Renkei into its SharePoint
 * folder: one background transfer each, written as the project manager
 * who asks (lib/transfers; the worker swaps each file for its pointer
 * when it has arrived, handlers/project-file-arrived.ts). A file already
 * on its way is left alone, a paused move of the asker's own carries on,
 * and any other is started afresh. Choosing the folder asks this, and
 * the Files tab can ask again.
 */
export async function moveFiles(actor: ProjectActor): Promise<Done<{ started: number }>> {
  if (!canMoveFiles(actor.role)) return FOLDER_ONLY;
  if (actor.bot) return NOT_A_BOT;
  const store = getDataStore();
  const projectId = actor.project.id;
  const [[folder], files] = await Promise.all([
    store.projects.listFolders([projectId]),
    store.projects.listFiles([projectId]),
  ]);
  if (!folder) return refuse(409, 'no-folder', 'This project keeps its files in Renkei.');
  if (files.length === 0) return { ok: true, started: 0 };
  const account = await sharePointAccount(actor.subject, true);
  if (isString(account)) return noSharePoint(`${account} No file was moved.`);

  const acting = await whoIs(actor.subject);
  let started = 0;
  let refusal: string | null = null;
  for (const file of files) {
    const transfer = file.moveTransferId
      ? await store.fileTransfers.get(file.moveTransferId)
      : null;
    const move = moveOf(transfer);
    if (move.state === 'moving') continue;
    if (transfer && !startsAgain(move) && transfer.ownerSubject === actor.subject) {
      const resumed = await actOnTransfer(acting, transfer.id, 'resume');
      if (resumed.ok) started += 1;
      else refusal ??= resumed.refusal.message;
      continue;
    }
    const begun = await startDriveTransfer(acting, {
      artifactId: file.artifactId,
      accountId: account.accountId,
      driveId: folder.driveId,
      parentItemId: folder.folderId,
      ifNameTaken: 'rename',
      projectId,
    });
    if (!begun.ok) {
      refusal ??= begun.refusal.message;
      continue;
    }
    await store.projects.setFileMove(projectId, file.artifactId, begun.val.id);
    started += 1;
  }
  logger.info(
    '{actor} started moving {started} of the {files} files the project "{project}" keeps in Renkei to its SharePoint folder',
    {
      component: 'projects/sharepoint',
      ...acting,
      started,
      files: files.length,
      project: actor.project.name,
      projectId,
    }
  );
  if (started === 0 && refusal) return refuse(409, 'not-moved', `${refusal} No file was moved.`);
  return { ok: true, started };
}

/** Go back to keeping new files in Renkei. What is in SharePoint stays there, and on the project. */
export async function clearFolder(actor: ProjectActor): Promise<Done> {
  if (!canSetFolder(actor.role)) return FOLDER_ONLY;
  if (actor.bot) return NOT_A_BOT;
  const cleared = await getDataStore().projects.clearFolder(actor.project.id);
  if (cleared)
    logger.info('{actor} stopped keeping the files of the project "{project}" in SharePoint', {
      component: 'projects/sharepoint',
      ...(await whoIs(actor.subject)),
      project: actor.project.name,
      projectId: actor.project.id,
    });
  return { ok: true };
}

/**
 * Add a file to a project that keeps its files in SharePoint: it goes
 * into the project's folder as the person adding it, and the project
 * keeps a pointer to it. Nothing of it is kept in Renkei.
 */
export async function uploadFile(
  actor: ProjectActor,
  file: { filename: string; contentType: string; bytes: Uint8Array }
): Promise<Done<{ fileId: string; filename: string }>> {
  if (!canKeepFiles(actor.role)) return FILES_ONLY;
  const store = getDataStore();
  const projectId = actor.project.id;
  const [folder] = await store.projects.listFolders([projectId]);
  if (!folder)
    return refuse(409, 'no-folder', 'This project keeps its files in Renkei. Nothing was added.');
  const auth = await sharePointFor(actor.subject, true);
  if (typeof auth === 'string') return noSharePoint(`${auth} Nothing was added.`);
  const uploaded = await uploadToFolder(auth, folder, {
    ...file,
    filename: sharePointName(file.filename),
  });
  if (!uploaded.ok) {
    logger.warn(
      '{actor} added "{filename}" to the project "{project}", but SharePoint did not take it ({why}); nothing was added',
      {
        component: 'projects/sharepoint',
        ...(await whoIs(actor.subject)),
        filename: file.filename,
        project: actor.project.name,
        projectId,
        why: uploaded.error,
      }
    );
    return refuse(502, 'sharepoint', `${uploaded.error} Nothing was added.`);
  }
  const fileId = await store.projects.addSharePointFile(projectId, {
    driveId: folder.driveId,
    itemId: uploaded.value.itemId,
    filename: uploaded.value.filename,
    contentType: file.contentType,
    sizeBytes: uploaded.value.sizeBytes,
    webUrl: uploaded.value.webUrl,
    addedBy: actor.subject,
  });
  if (!fileId) return refuse(409, 'already', 'That file is already on the project.');
  return { ok: true, fileId, filename: uploaded.value.filename };
}

/** The deliverable a ticket is being tied to or taken off, or why the actor may not. */
async function ticketsOf(
  actor: ProjectActor,
  deliverableId: string
): Promise<Done<{ keys: string[] }>> {
  const store = getDataStore();
  const projectId = actor.project.id;
  const deliverables = await store.projects.listDeliverables([projectId]);
  const deliverable = deliverables.find((row) => row.id === deliverableId);
  if (!deliverable) return NO_DELIVERABLE;
  const refusal =
    ticketRefusal(actor.role, actor.subject, deliverable) ??
    (actor.bot ? botDeliverableRefusal(actor.role, deliverable, actor.bot.agentId) : null);
  if (refusal) return refused(refusal);
  const tickets = await store.projects.listTickets([projectId]);
  return {
    ok: true,
    keys: tickets.filter((row) => row.deliverableId === deliverableId).map((row) => row.key),
  };
}

/**
 * Tie a deliverable to a Jira or Service Management ticket, by its key
 * or its link. The ticket is not looked up first: someone may tie one
 * they cannot open themselves.
 */
export async function linkTicket(
  actor: ProjectActor,
  deliverableId: string,
  body: unknown
): Promise<Done<{ key: string }>> {
  const read = readTicket(body);
  if (!read.ok) return invalid(read.error);
  const tied = await ticketsOf(actor, deliverableId);
  if (!tied.ok) return tied;
  const key = read.value;
  if (tied.keys.includes(key))
    return refuse(409, 'already', `${key} is already on this deliverable.`);
  if (tied.keys.length >= TICKETS_MAX)
    return refuse(409, 'full', `A deliverable holds at most ${TICKETS_MAX} tickets.`);
  await getDataStore().projects.addTicket(actor.project.id, deliverableId, key, actor.subject);
  return { ok: true, key };
}

/** Take a ticket off a deliverable. Nothing changes in Jira. */
export async function unlinkTicket(
  actor: ProjectActor,
  deliverableId: string,
  ticket: string
): Promise<Done> {
  const tied = await ticketsOf(actor, deliverableId);
  if (!tied.ok) return tied;
  const key = ticketKeyOf(ticket);
  const removed =
    key !== null &&
    (await getDataStore().projects.removeTicket(actor.project.id, deliverableId, key));
  return removed ? { ok: true } : refuse(404, 'not-found', 'No such ticket on this deliverable');
}

/** A deliverable's tickets, each as Jira shows it to the actor today. */
export async function readTickets(
  actor: ProjectActor,
  deliverableId: string
): Promise<TicketsView> {
  const rows = (await getDataStore().projects.listTickets([actor.project.id])).filter(
    (row) => row.deliverableId === deliverableId
  );
  const { connected, cards } = await ticketCards(
    actor.subject,
    rows.map((row) => row.key)
  );
  return {
    connected,
    tickets: rows.map((row) => ({
      key: row.key,
      addedBy: row.addedBy,
      card: cards.get(row.key) ?? null,
    })),
  };
}

/** What a sealed field of the project says, as the actor; null when its key does not open. */
export async function openAs(actor: ProjectActor, stored: string | null): Promise<string | null> {
  if (stored === null) return null;
  const cipher = await projectCipher(actor.project, actor.subject);
  return cipher.unavailable ? null : openText(stored, cipher);
}
