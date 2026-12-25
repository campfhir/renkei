/**
 * Projects, as tools: starting one, reading a project and its plan, and
 * doing on it what the caller may — changing its name, goal and target
 * date, moving a deliverable along, changing the plan, drafting the
 * charter, and proposing a sign-off or a yes to a charter. Every chat
 * has them, whatever its toolset (tool-config.ts's ALWAYS_ON_CONNECTORS).
 *
 * The caller is a person on the project, or one of their bots that
 * they brought into it: a bot does there what its person may do, and
 * no more, and every change ends in the same code the project's
 * screens use (lib/projects/acting.ts). A bot that is not on a project
 * sees nothing of it, whoever owns the bot.
 *
 * What is a person's to decide (`project_deliverable_sign_off`,
 * `project_charter_decide`) a bot's run can only stage for its owner:
 * the run engine never lets them through unasked
 * (@renkei/agents' project-work.ts, which also names these tools).
 * Starting a project (`project_create`) is a person's alone: whoever
 * starts one is its project manager, and a bot is no one's manager.
 */

import { UPDATE_MAX_CHARS } from '@/lib/projects/updates';
import { z } from 'zod';
import { isRecord, isString } from '@renkei/guards';
import type { McpServer } from '@modelcontextprotocol/server';
import { getDataStore } from '@renkei/db';
import type { MCPToolContext } from '../common';
import { callerFields } from '../common';
import { logger } from '@/lib/logger';
import {
  addDeliverable,
  addFile,
  addMilestone,
  addRisk,
  changeRisk,
  answerRequest,
  askBot,
  bringBot,
  changeCharter,
  changeProject,
  changeUpdate,
  clearFolder,
  deleteProject,
  discardUpdate,
  editFileDetails,
  folderChoices,
  moveFiles,
  putMember,
  removeBot,
  removeDeliverable,
  removeFile,
  removeMember,
  removeMilestone,
  sendRequest,
  setBotsLead,
  setFolder,
  withdrawCharter,
  draftUpdate,
  changeDeliverable,
  changeMilestone,
  linkTicket,
  readTickets,
  unlinkTicket,
  writeCharter,
  type Done,
  type ProjectActor,
  changeDecision,
  raiseDecision,
} from '@/lib/projects/acting';
import { ruleMet, tally, tallyLine } from '@/lib/projects/decisions';
import { projectFileText } from '@/lib/projects/ask';
import { loadBotWork } from '@/lib/projects/bot-work';
import { folderLabel } from '@/lib/projects/sharepoint';
import {
  CHARTER_LINE_MAX_CHARS,
  CHARTER_MAX_LINES,
  CHARTER_WHY_MAX_CHARS,
  charterInForce,
  openCharter,
} from '@/lib/projects/charter';
import { dayOf, health, standing, type ProjectView } from '@/lib/projects/plan';
import type { FolderQuestion } from '@/lib/projects/sharepoint';
import { projectCipher } from '@/lib/projects/project-keys';
import { loadProject, loadProjects, projectAccess, startProject } from '@/lib/projects/projects';
import { closedRefusal, isClosedAs } from '@/lib/projects/closing';
import {
  RISK_NOTE_MAX_CHARS,
  RISK_TITLE_MAX_CHARS,
  riskLevel,
  touches,
} from '@/lib/projects/risks';
import {
  MAX_MEMBERS,
  PROJECT_GOAL_MAX_CHARS,
  PROJECT_NAME_MAX_CHARS,
  BLOCKED_REASON_MAX_CHARS,
  readNewProject,
} from '@/lib/projects/requests';
import { ROLE_LABEL } from '@/lib/projects/roles';

/** The connector key the project capabilities register under. */
export const PROJECTS_CONNECTOR = 'projects';

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: true };

const textResult = (text: string): ToolResult => ({ content: [{ type: 'text', text }] });
const errText = (text: string): ToolResult => ({
  content: [{ type: 'text', text }],
  isError: true,
});
const json = (value: unknown): ToolResult => textResult(JSON.stringify(value, null, 2));

const NO_SUBJECT = 'This caller has no recorded identity, so it is on no project.';
const NOT_ON_IT = 'No such project, or you are not on it.';
const BOT_NOT_ON_IT =
  'This bot has not been brought into that project. Its owner brings it in from the project’s People tab.';

const projectId = z.string().uuid().describe('The project’s id, from project_list.');
const deliverableId = z.string().uuid().describe('The deliverable’s id, from project_read.');
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('A calendar day, YYYY-MM-DD.');
const lines = z.array(z.string().max(CHARTER_LINE_MAX_CHARS)).max(CHARTER_MAX_LINES);

/** The caller as someone acting on the project, or the sentence that says why they cannot. */
async function actorOn(context: MCPToolContext, id: unknown): Promise<ProjectActor | string> {
  if (!context.subject) return NO_SUBJECT;
  const access = typeof id === 'string' ? await projectAccess(context.subject, id) : null;
  if (!access) return NOT_ON_IT;
  const actor = { subject: context.subject, role: access.role, project: access.project };
  if (!context.agent) return { ...actor, bot: null };
  const { agentId } = context.agent;
  const store = getDataStore();
  const on = (await store.projects.listBots([access.project.id])).some(
    (bot) => bot.agentId === agentId && bot.broughtBy === context.subject
  );
  const agent = on ? await store.agents.find(agentId) : null;
  if (!agent) return BOT_NOT_ON_IT;
  return { ...actor, bot: { agentId, name: agent.name } };
}

/** The projects a bot may see: the ones it was brought into. */
async function botProjects(context: MCPToolContext, projects: ProjectView[]) {
  if (!context.agent) return projects;
  const { agentId } = context.agent;
  return projects.filter((project) =>
    project.bots.some((bot) => bot.agentId === agentId && bot.broughtBy === context.subject)
  );
}

const nameIn = (project: ProjectView, subject: string | null): string | null =>
  subject === null
    ? null
    : (project.members.find((member) => member.subject === subject)?.name ?? 'someone who left');

/**
 * A person named by email or by subject, as their subject: null for an
 * email nobody in the organization signs in with. A subject is taken as
 * given; the step it goes to says whether that person can be there.
 */
async function personNamed(who: string): Promise<string | null> {
  const wanted = who.trim();
  if (!wanted.includes('@')) return wanted || null;
  return (await getDataStore().identities.findByEmail(wanted))?.subject ?? null;
}

const sameName = (left: string, right: string) =>
  left.trim().toLowerCase() === right.trim().toLowerCase();

/** One of the project's files, by its id or its name. */
const fileNamed = (project: ProjectView, file: string) =>
  project.files.find((item) => item.id === file || sameName(item.filename, file)) ?? null;

/** A bot on the project, by its id or its name. */
const botNamed = (project: ProjectView, bot: string) =>
  project.bots.find((item) => item.agentId === bot || sameName(item.name, bot)) ?? null;

const NOT_A_BOT = 'This is for a person to do on the project, not a bot. Ask your owner.';
const refusedWith = (error: string): Done<never> => ({
  ok: false,
  status: 400,
  code: 'invalid',
  error,
});

export function registerProjectTools(server: McpServer, context: MCPToolContext): void {
  /** Take a step and say how it went; a change is a line in the log. */
  const act = async <T>(
    tool: string,
    args: Record<string, unknown>,
    step: (actor: ProjectActor) => Promise<Done<T>>,
    said: (done: { ok: true } & T) => string
  ): Promise<ToolResult> => {
    const actor = await actorOn(context, args.projectId);
    if (typeof actor === 'string') return errText(actor);
    // A project that ended is read, not changed; opening it again is its manager's, on its page.
    const { closedAs } = actor.project;
    if (isClosedAs(closedAs)) return errText(closedRefusal(closedAs));
    const done = await step(actor);
    if (!done.ok) return errText(done.error);
    logger.info('{caller} changed the project "{project}" with {tool}', {
      component: 'mcp/tool',
      ...callerFields(context),
      project: actor.project.name,
      projectId: actor.project.id,
      tool,
    });
    return textResult(said(done));
  };

  /** As `act`, for what only a person does on a project (PROJECT_PERSON_TOOLS): a bot is refused. */
  const personAct: typeof act = (tool, args, step, said) =>
    context.agent ? Promise.resolve(errText(NOT_A_BOT)) : act(tool, args, step, said);

  /** The project as the caller sees it, for a step that finds something on it by name. */
  const viewOf = (actor: ProjectActor) => loadProject(actor.subject, actor.project.id);

  server.registerTool(
    'project_list',
    {
      title: 'Projects · Read — List the projects you are on',
      description:
        'The projects you are on (for a bot: the ones your owner brought you into), each with its id, your role there, and how it is going. Start here to find a projectId.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({}),
    },
    async () => {
      if (!context.subject) return errText(NO_SUBJECT);
      const today = dayOf(new Date());
      const projects = await botProjects(context, await loadProjects(context.subject));
      return json(
        projects.map((project) => ({
          projectId: project.id,
          name: project.name,
          role: ROLE_LABEL[project.myRole],
          health: health(project, today),
          targetDate: project.targetDate,
        }))
      );
    }
  );

  server.registerTool(
    'project_create',
    {
      title: 'Projects · Act — Start a project',
      description:
        'Start a project, with you as its project manager: its name, what it is for, the day it should be done by, the people on it with their roles (by email; people in the organization only), and a first plan of milestones, each with its deliverables. Everything but the name can be added later, on the project’s page or with the other project tools. Check project_list first so the person does not get a second project of the same name. Returns the projectId. Only a person starts a project, never a bot.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        name: z.string().min(1).max(PROJECT_NAME_MAX_CHARS),
        goal: z
          .string()
          .max(PROJECT_GOAL_MAX_CHARS)
          .optional()
          .describe('What the project is for.'),
        targetDate: day.optional().describe('The day it should be done by.'),
        people: z
          .array(
            z.object({
              email: z.string().min(1).max(320),
              role: z
                .enum(['product_owner', 'contributor', 'stakeholder', 'follower'])
                .describe(
                  'product_owner signs work off; contributor does the work; stakeholder follows it, asks and votes on decisions for context; follower reads the plan, updates, FAQ and decisions and asks.'
                ),
            })
          )
          .max(MAX_MEMBERS)
          .optional()
          .describe('The other people on it. You are its project manager without being listed.'),
        milestones: z
          .array(
            z.object({
              name: z.string().min(1).max(PROJECT_NAME_MAX_CHARS),
              dueDate: day.optional(),
              deliverables: z
                .array(z.string().min(1).max(PROJECT_NAME_MAX_CHARS))
                .max(50)
                .optional(),
            })
          )
          .max(50)
          .optional()
          .describe(
            'The first plan, in order. Deliverables start with nobody; give them out after.'
          ),
      }),
    },
    async (args: Record<string, unknown>) => {
      if (!context.subject) return errText(NO_SUBJECT);
      if (context.agent)
        return errText('Only a person starts a project. Ask your owner to start it.');
      const members: { subject: string; role: unknown }[] = [];
      const unknown: string[] = [];
      for (const person of Array.isArray(args.people) ? args.people : []) {
        const email = isRecord(person) && isString(person.email) ? person.email.trim() : '';
        const identity = email ? await getDataStore().identities.findByEmail(email) : null;
        if (identity) members.push({ subject: identity.subject, role: person.role });
        else unknown.push(email || 'someone with no address');
      }
      if (unknown.length > 0)
        return errText(
          `Nobody in the organization signs in as ${unknown.join(', ')}. Nothing was started; check the address or leave them out.`
        );
      const read = readNewProject({ ...args, members });
      if (!read.ok) return errText(`${read.error} Nothing was started.`);
      const started = await startProject(context.subject, read.value);
      if (!started.ok) return errText(`${started.error} Nothing was started.`);
      logger.info('{caller} started the project "{project}" with {people} other people on it', {
        component: 'mcp/tool',
        ...callerFields(context),
        project: read.value.name,
        projectId: started.projectId,
        people: read.value.members.length,
      });
      return textResult(
        `Project started, with you as its project manager. projectId: ${started.projectId}. Its page: /projects/${started.projectId}`
      );
    }
  );

  server.registerTool(
    'project_change',
    {
      title: 'Projects · Act — Rename a project, or change its goal or target date',
      description:
        'Change the project itself: its `name`, its `goal` (null for none), or the `targetDate` it should be done by (null for none). For whoever changes the plan (project manager, product owner, or their bot). Milestone and deliverable dates are project_milestone_save and project_deliverable_update.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        name: z.string().min(1).max(PROJECT_NAME_MAX_CHARS).optional(),
        goal: z.string().max(PROJECT_GOAL_MAX_CHARS).nullable().optional(),
        targetDate: day.nullable().optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { name, goal, targetDate } = args;
      return act(
        'project_change',
        args,
        (actor) => changeProject(actor, { name, goal, targetDate }),
        () => 'Project updated.'
      );
    }
  );

  server.registerTool(
    'project_read',
    {
      title: 'Projects · Read — Read a project: its plan, people and charter',
      description:
        'One project in full, as the caller sees it on its pages: what it is for, where things stand, its people and their roles, the bots on it, every milestone in plan order with its deliverables (id, owner, status, what is in the way of a blocked one, due day, the bot working on it), the charter in force and any being written, its risks (each with its level, what it touches and what is being done), how it ended if it has, its requests (a stakeholder sees only their own), its updates, and its files. Use it for a status report, or to find an id or a person’s subject.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ projectId }),
    },
    async (args: Record<string, unknown>) => {
      const actor = await actorOn(context, args.projectId);
      if (typeof actor === 'string') return errText(actor);
      const project = await loadProject(actor.subject, actor.project.id);
      if (!project) return errText(NOT_ON_IT);
      const today = dayOf(new Date());
      const charter = charterInForce(project.charters);
      const open = openCharter(project.charters);
      return json({
        projectId: project.id,
        name: project.name,
        goal: project.goal,
        targetDate: project.targetDate,
        today,
        health: health(project, today),
        standing: standing(project, today),
        yourRole: ROLE_LABEL[project.myRole],
        people: project.members.map((member) => ({
          subject: member.subject,
          name: member.name,
          role: ROLE_LABEL[member.role],
          sponsor: member.sponsor,
        })),
        sponsorsApprove: project.charterApproval,
        bots: project.bots.map((bot) => ({
          agentId: bot.agentId,
          name: bot.name,
          worksFor: nameIn(project, bot.broughtBy),
          thereFor: bot.focus,
        })),
        milestones: project.milestones.map((milestone) => ({
          milestoneId: milestone.id,
          name: milestone.name,
          dueDate: milestone.dueDate,
          doneOn: milestone.doneOn,
          deliverables: milestone.deliverables.map((deliverable) => ({
            deliverableId: deliverable.id,
            name: deliverable.name,
            owner: nameIn(project, deliverable.ownerSubject),
            ownerSubject: deliverable.ownerSubject,
            status: deliverable.status,
            blockedBy: deliverable.blockedReason,
            dueDate: deliverable.dueDate,
            bot:
              project.bots.find((bot) => bot.agentId === deliverable.helperAgentId)?.name ?? null,
          })),
        })),
        charter: charter ? { version: charter.version, ...charter.text } : null,
        charterBeingWritten: open
          ? { version: open.version, status: open.status, ...open.text }
          : null,
        ended: project.closed
          ? {
              as: project.closed.as,
              at: project.closed.at,
              by: nameIn(project, project.closed.by),
              note: project.closed.note,
              archived: project.closed.archived,
            }
          : null,
        risks: project.risks.map((risk) => ({
          riskId: risk.id,
          title: risk.title,
          level: riskLevel(risk.severity, risk.likelihood),
          severity: risk.severity,
          likelihood: risk.likelihood,
          status: risk.status,
          touches: touches(risk, project.milestones),
          doingAboutIt: risk.plan,
          watchedBy: nameIn(project, risk.ownerSubject),
          howItEnded: risk.resolution,
        })),
        asks: project.requests.map((request) => ({
          requestId: request.id,
          kind: request.kind,
          askedBy: nameIn(project, request.askedBy),
          title: request.title,
          text: request.text,
          status: request.status,
          answer: request.note,
          deliverableId: request.deliverableId,
          decisionId: request.decisionId,
        })),
        faq: project.faqs.map((faq) => ({ question: faq.question, answer: faq.answer })),
        decides: {
          rule: project.decisionRule,
          stakeholdersVote: project.stakeholdersVote,
        },
        decisions: project.decisions.map((decision) => {
          const counts = tally(decision, project.members);
          return {
            decisionId: decision.id,
            title: decision.title,
            detail: decision.detail,
            status: decision.status,
            rule: decision.rule,
            team: tallyLine(counts.team),
            stakeholders: counts.stakeholders ? tallyLine(counts.stakeholders) : null,
            ruleMet: ruleMet(decision.rule, counts.team),
            why: decision.reason,
            acceptedAgainstTheVoteBecause: decision.overrideNote,
            deferredUntil: decision.deferredUntil,
            decidedBy: nameIn(project, decision.decidedBy),
            deliverableId: decision.deliverableId,
          };
        }),
        updates: project.updates.map((update) => ({
          updateId: update.id,
          status: update.status,
          from: update.periodStart,
          to: update.periodEnd,
          text: update.text,
          postedBy: nameIn(project, update.postedBy),
          correctedAt: update.editedAt,
        })),
        files: project.files.map((file) => ({
          fileId: file.id,
          name: file.filename,
          keptIn: file.keptIn,
          addedBy: nameIn(project, file.addedBy),
        })),
        filesFolder: project.folder ? folderLabel(project.folder) : null,
        ...(project.locked ? { locked: project.locked } : {}),
      });
    }
  );

  server.registerTool(
    'project_deliverable_read',
    {
      title: 'Projects · Read — Read one deliverable and the work done on it',
      description:
        'One deliverable: whose it is, its status (and what is in the way while it is blocked) and due day, what done looks like line by line (and which lines are met), the note it was last sent back with, the Jira and Service Management tickets it is tied to (each with its title and status where Jira shows it to the caller), and what bots were asked on it and answered.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ projectId, deliverableId }),
    },
    async (args: Record<string, unknown>) => {
      const actor = await actorOn(context, args.projectId);
      if (typeof actor === 'string') return errText(actor);
      const project = await loadProject(actor.subject, actor.project.id);
      const milestone = project?.milestones.find((item) =>
        item.deliverables.some((deliverable) => deliverable.id === args.deliverableId)
      );
      const deliverable = milestone?.deliverables.find((item) => item.id === args.deliverableId);
      if (!project || !milestone || !deliverable) return errText('No such deliverable.');
      const work = await loadBotWork(
        project.id,
        deliverable.id,
        actor.subject,
        await projectCipher(actor.project, actor.subject)
      );
      const { tickets } = await readTickets(actor, deliverable.id);
      return json({
        deliverableId: deliverable.id,
        name: deliverable.name,
        milestone: milestone.name,
        owner: nameIn(project, deliverable.ownerSubject),
        status: deliverable.status,
        blockedBy: deliverable.blockedReason,
        dueDate: deliverable.dueDate ?? milestone.dueDate,
        doneWhen: deliverable.doneWhen,
        sentBackWith: deliverable.status === 'done' ? null : deliverable.reviewNote,
        signedOffBy: deliverable.status === 'done' ? nameIn(project, deliverable.reviewedBy) : null,
        bot: project.bots.find((bot) => bot.agentId === deliverable.helperAgentId)?.name ?? null,
        tickets: tickets.map((ticket) => ({
          key: ticket.key,
          title: ticket.card?.title ?? null,
          status: ticket.card?.status ?? null,
          url: ticket.card?.url ?? null,
        })),
        work: work.map((item) => ({
          bot: item.botName,
          asked: item.task,
          status: item.status,
          answer: item.reply,
          askedAt: item.askedAt,
        })),
      });
    }
  );

  server.registerTool(
    'project_deliverable_update',
    {
      title: 'Projects · Act — Move a deliverable along, or change it',
      description:
        'Change one deliverable. Its owner (or the bot it was handed to) sets `status` to in_progress, to blocked with a `blockedReason` saying what is in the way (whoever runs the plan is told; moving it on clears it), or to in_review to hand it in for sign-off, and sets `doneWhen` to tick off what is met (send the whole list back, each line with `met`). Whoever changes the plan (project manager, product owner, or their bot) may also rename it, move its `dueDate`, and give it to a person with `ownerSubject` (a subject from project_read; work is always given to a person, never to a bot), and move it in the plan: `position` is its place under its milestone, counted from 0, and `milestoneId` puts it under another milestone (last, unless `position` says where). It cannot sign work off: that is project_deliverable_sign_off.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        deliverableId,
        status: z.enum(['not_started', 'in_progress', 'blocked', 'in_review']).optional(),
        blockedReason: z
          .string()
          .min(1)
          .max(BLOCKED_REASON_MAX_CHARS)
          .optional()
          .describe('What is in the way, for a deliverable that is blocked.'),
        milestoneId: z.string().uuid().optional().describe('The milestone to move it under.'),
        position: z.number().int().min(0).optional(),
        doneWhen: z
          .array(z.object({ text: z.string().min(1).max(300), met: z.boolean() }))
          .max(30)
          .optional()
          .describe('What done looks like, the whole list as it should now read.'),
        name: z.string().min(1).max(200).optional(),
        dueDate: day.nullable().optional(),
        ownerSubject: z
          .string()
          .nullable()
          .optional()
          .describe('The subject of the person it is given to; null for nobody.'),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { projectId: _project, deliverableId: id, ...change } = args;
      return act(
        'project_deliverable_update',
        args,
        (actor) => changeDeliverable(actor, String(id), change, false),
        () => 'Deliverable updated.'
      );
    }
  );

  server.registerTool(
    'project_deliverable_ticket',
    {
      title: 'Projects · Act — Tie a deliverable to a Jira ticket, or untie it',
      description:
        'Tie one deliverable to the Jira or Service Management ticket its work is tracked in, by the ticket’s key (ENG-789) or link; with `remove`, take that ticket off the deliverable. For the deliverable’s owner (or the bot it was handed to) and whoever changes the plan. Nothing changes in Jira, and a ticket’s status never changes the deliverable’s.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        deliverableId,
        ticket: z.string().min(1).max(500).describe('The ticket’s key, or a link to it.'),
        remove: z.boolean().optional().describe('True to take the ticket off the deliverable.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      args.remove === true
        ? act(
            'project_deliverable_ticket',
            args,
            (actor) => unlinkTicket(actor, String(args.deliverableId), String(args.ticket)),
            () => 'Ticket taken off the deliverable.'
          )
        : act(
            'project_deliverable_ticket',
            args,
            (actor) => linkTicket(actor, String(args.deliverableId), args),
            (done) => `${done.key} is now on the deliverable.`
          )
  );

  server.registerTool(
    'project_deliverable_add',
    {
      title: 'Projects · Act — Add a deliverable to the plan',
      description:
        'Add a deliverable under a milestone. For whoever changes the plan (project manager, product owner, or their bot). Give it to a person with `ownerSubject` (a subject from project_read), or leave it with nobody.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        milestoneId: z.string().uuid().describe('The milestone it goes under, from project_read.'),
        name: z.string().min(1).max(200),
        ownerSubject: z.string().nullable().optional(),
        dueDate: day.nullable().optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_deliverable_add',
        args,
        (actor) => addDeliverable(actor, args),
        (done) => `Deliverable added. deliverableId: ${done.deliverableId}`
      )
  );

  server.registerTool(
    'project_risk_save',
    {
      title: 'Projects · Act — Raise a risk, change one, or resolve it',
      description:
        'With no `riskId`, raise a risk: `title` says what could go wrong, `severity` how bad it would be if it happened (1 minor: extra work, no date moves; 2 serious: a deliverable is late or smaller; 3 severe: a milestone or the project’s date slips) and `likelihood` how likely it is (1 unlikely, 2 possible, 3 likely). Its level, low, medium or high, is worked out from the two and is not yours to pick. `milestoneIds` and `deliverableIds` say what it touches (ids from project_read; leave both out for the whole project), `plan` what is being done about it and `ownerSubject` who watches it. With a `riskId`, change any of those, or `resolve` it with a line on how it ended, or `reopen` it. For anyone on the project but a stakeholder.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        riskId: z.string().uuid().optional(),
        title: z.string().min(1).max(RISK_TITLE_MAX_CHARS).optional(),
        severity: z.number().int().min(1).max(3).optional(),
        likelihood: z.number().int().min(1).max(3).optional(),
        milestoneIds: z.array(z.string().uuid()).optional(),
        deliverableIds: z.array(z.string().uuid()).optional(),
        plan: z.string().max(RISK_NOTE_MAX_CHARS).nullable().optional(),
        ownerSubject: z.string().nullable().optional(),
        resolve: z.string().min(1).max(RISK_NOTE_MAX_CHARS).optional(),
        reopen: z.boolean().optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { projectId: _project, riskId, ...change } = args;
      if (typeof riskId === 'string')
        return act(
          'project_risk_save',
          args,
          (actor) => changeRisk(actor, riskId, change),
          () => 'Risk updated.'
        );
      return act(
        'project_risk_save',
        args,
        (actor) => addRisk(actor, change),
        (done) => `Risk raised. riskId: ${done.riskId}`
      );
    }
  );

  server.registerTool(
    'project_milestone_save',
    {
      title: 'Projects · Act — Add a milestone, or change one',
      description:
        'With no `milestoneId`, add a milestone at the end of the plan (it needs a `name`). With one, rename it, move its `dueDate`, mark it done or open again with `done`, or put it at another place in the plan with `position`, counted from 0. For whoever changes the plan (project manager, product owner, or their bot).',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        milestoneId: z.string().uuid().optional(),
        name: z.string().min(1).max(200).optional(),
        dueDate: day.nullable().optional(),
        done: z.boolean().optional(),
        position: z.number().int().min(0).optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { projectId: _project, milestoneId, ...change } = args;
      if (typeof milestoneId === 'string')
        return act(
          'project_milestone_save',
          args,
          (actor) => changeMilestone(actor, milestoneId, change),
          () => 'Milestone updated.'
        );
      return act(
        'project_milestone_save',
        args,
        (actor) => addMilestone(actor, change),
        (done) => `Milestone added. milestoneId: ${done.milestoneId}`
      );
    }
  );

  server.registerTool(
    'project_charter_draft',
    {
      title: 'Projects · Act — Write or revise the draft of the charter',
      description:
        'Write the draft of the project’s charter, or replace the draft that is open: why the project exists, what done looks like, what is in and out of scope, who decides what, and the risks. The first charter is for whoever changes the plan; once one is in force anyone on the project may draft a change, with `summary` saying what it changes. `send: true` also sends it to the sponsors for their yes. Nothing is in force until they approve.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        text: z.object({
          why: z.string().max(CHARTER_WHY_MAX_CHARS),
          done: lines,
          inScope: lines,
          outOfScope: lines,
          decides: lines,
          risks: lines,
        }),
        summary: z.string().max(CHARTER_LINE_MAX_CHARS).optional(),
        send: z.boolean().optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_charter_draft',
        args,
        async (actor): Promise<Done<{ sent: boolean }>> => {
          const project = await loadProject(actor.subject, actor.project.id);
          const open = project ? openCharter(project.charters) : null;
          const draft = { text: args.text, summary: args.summary };
          let id = open?.id;
          if (id) {
            const changed = await changeCharter(actor, id, draft);
            if (!changed.ok) return changed;
          } else {
            const written = await writeCharter(actor, draft);
            if (!written.ok) return written;
            id = written.id;
          }
          if (args.send !== true) return { ok: true, sent: false };
          const sent = await changeCharter(actor, id, { step: 'send' });
          return sent.ok ? { ok: true, sent: true } : sent;
        },
        (done) =>
          done.sent ? 'Draft saved and sent to the sponsors.' : 'Draft saved. It is not sent yet.'
      )
  );

  server.registerTool(
    'project_update_draft',
    {
      title: 'Projects · Act — Draft the project’s update',
      description:
        'Write the draft of the project’s status update for everyone on it, replacing the draft that is open. Give `text` to say it in your own words (read the project first); leave it out and the draft is written from the plan and the last week’s work. For whoever runs the plan. A draft reaches nobody: a person reads it and posts it.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        text: z.string().max(UPDATE_MAX_CHARS).optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_update_draft',
        args,
        (actor) => draftUpdate(actor, args.text === undefined ? {} : { text: args.text }),
        () => 'Draft saved. It is waiting for a person to post it.'
      )
  );

  server.registerTool(
    'project_deliverable_sign_off',
    {
      title: 'Projects · Act — Sign a deliverable off, or send it back',
      description:
        'For a deliverable that was handed in: `sign_off` makes it done; `send_back` returns it to its owner with a `note` saying what is missing. Only for whoever signs work off on the project (the product owner, or the project manager when there is none). This is a person’s decision: a bot proposes it and its owner accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        deliverableId,
        decision: z.enum(['sign_off', 'send_back']),
        note: z.string().max(500).optional().describe('What is missing; needed to send back.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_deliverable_sign_off',
        args,
        (actor) =>
          changeDeliverable(
            actor,
            String(args.deliverableId),
            args.decision === 'sign_off' ? { status: 'done' } : { sendBack: args.note ?? '' }
          ),
        () => (args.decision === 'sign_off' ? 'Signed off.' : 'Sent back with the note.')
      )
  );

  server.registerTool(
    'project_charter_decide',
    {
      title: 'Projects · Act — Say yes to the charter, or send it back',
      description:
        'For a charter that is waiting for its sponsors: `approve` is a sponsor’s yes; `send_back` returns it to its author with a `note` saying what should change (both for a sponsor); `override` is the project manager approving on the sponsors’ behalf, for when they do not use the app. This is a person’s decision: a bot proposes it and its owner accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        decision: z.enum(['approve', 'send_back', 'override']),
        note: z.string().max(500).optional().describe('What should change; needed to send back.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_charter_decide',
        args,
        async (actor) => {
          const project = await loadProject(actor.subject, actor.project.id);
          const open = project ? openCharter(project.charters) : null;
          if (!open)
            return { ok: false, status: 404, code: 'not-found', error: 'No charter is waiting.' };
          return changeCharter(
            actor,
            open.id,
            args.decision === 'approve' || args.decision === 'override'
              ? { step: args.decision }
              : { step: 'sendBack', note: args.note ?? '' }
          );
        },
        () => (args.decision === 'send_back' ? 'Sent back with the note.' : 'Approved.')
      )
  );

  // ——— the project itself ———

  server.registerTool(
    'project_sponsors_set',
    {
      title: 'Projects · Act — Name the sponsors, and how many of them a charter needs',
      description:
        'Name who says yes to the charter (`sponsors`, the whole list as it should now read: subjects from project_read or emails of people on the project) and/or how many of them a charter needs (`approval`: any one, a majority, or all). For the project manager. A bot proposes this and its owner accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        sponsors: z.array(z.string().min(1).max(320)).max(MAX_MEMBERS).optional(),
        approval: z.enum(['any', 'majority', 'all']).optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_sponsors_set',
        args,
        async (actor) => {
          let sponsors: string[] | undefined;
          if (Array.isArray(args.sponsors)) {
            sponsors = [];
            for (const who of args.sponsors.filter(isString)) {
              const subject = await personNamed(who);
              if (!subject) return refusedWith(`Nobody in the organization is ${who}.`);
              sponsors.push(subject);
            }
          }
          return changeProject(actor, {
            ...(sponsors ? { sponsors } : {}),
            ...(args.approval === undefined ? {} : { charterApproval: args.approval }),
          });
        },
        () => 'Sponsors saved.'
      )
  );

  server.registerTool(
    'project_delete',
    {
      title: 'Projects · Act — Delete a project',
      description:
        'Delete the project with its plan, charter, requests, updates and people. It cannot be undone. For the project manager, and only when the person has said plainly that they want it deleted. A bot proposes this and its owner accepts.',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({ projectId }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_delete',
        args,
        (actor) => deleteProject(actor),
        () => 'Project deleted.'
      )
  );

  // ——— people and bots ———

  server.registerTool(
    'project_member_save',
    {
      title: 'Projects · Act — Put a person on a project, or change their role',
      description:
        'Put someone from the organization on the project, or change the role of someone already on it: `person` is their email or subject, `role` what they are there as. For the project manager. A project always keeps a project manager. A bot proposes this and its owner accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        person: z.string().min(1).max(320).describe('Their email, or their subject.'),
        role: z
          .enum(['manager', 'product_owner', 'contributor', 'stakeholder', 'follower'])
          .describe(
            'manager runs the project; product_owner signs work off; contributor does the work; stakeholder follows it, asks and votes on decisions for context; follower reads the plan, updates, FAQ and decisions and asks.'
          ),
        note: z.string().max(200).optional().describe('A line on why they are there.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_member_save',
        args,
        async (actor) => {
          const subject = await personNamed(String(args.person));
          if (!subject) return refusedWith('That person is not in your organization.');
          return putMember(actor, { subject, role: args.role, note: args.note });
        },
        (done) => `${String(args.person)} is on the project as ${ROLE_LABEL[done.role]}.`
      )
  );

  server.registerTool(
    'project_member_remove',
    {
      title: 'Projects · Act — Take a person off a project, or leave it',
      description:
        'Take someone off the project (`person`: their email or subject). The project manager takes anyone off; anyone may take themselves off. A project always keeps a project manager. A bot proposes this and its owner accepts.',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({
        projectId,
        person: z.string().min(1).max(320).describe('Their email, or their subject.'),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_member_remove',
        args,
        async (actor) => {
          const subject = await personNamed(String(args.person));
          if (!subject) return refusedWith('That person is not on this project.');
          return removeMember(actor, subject);
        },
        () => 'Taken off the project.'
      )
  );

  server.registerTool(
    'project_bot_bring',
    {
      title: 'Projects · Act — Bring one of your bots into a project',
      description:
        'Bring one of your own bots into the project (`bot`: its name or agentId), saying what it is there for (`focus`); for a bot already on it, `focus` says that again. For anyone on the project who does work. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        bot: z.string().min(1).max(200).describe('Its name, or its agentId.'),
        focus: z.string().max(300).nullable().optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      personAct(
        'project_bot_bring',
        args,
        async (actor) => {
          const wanted = String(args.bot);
          const mine = await getDataStore().agents.listNames(actor.subject);
          const bot = mine.find((item) => item.id === wanted || sameName(item.name, wanted));
          if (!bot) return refusedWith('You have no bot of that name.');
          return bringBot(actor, { agentId: bot.id, focus: args.focus });
        },
        (done) => `${done.name} is on the project.`
      )
  );

  server.registerTool(
    'project_bot_remove',
    {
      title: 'Projects · Act — Take a bot off a project',
      description:
        'Take a bot off the project (`bot`: its name or agentId, from project_read); it stops its work there. For whoever brought it in, or the project manager. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId, bot: z.string().min(1).max(200) }),
    },
    async (args: Record<string, unknown>) =>
      personAct(
        'project_bot_remove',
        args,
        async (actor) => {
          const project = await viewOf(actor);
          const bot = project ? botNamed(project, String(args.bot)) : null;
          if (!bot) return refusedWith('That bot is not on this project.');
          return removeBot(actor, { agentId: bot.agentId });
        },
        () => 'The bot is off the project.'
      )
  );

  server.registerTool(
    'project_bots_lead',
    {
      title: 'Projects · Act — Let your bots take the lead on your work',
      description:
        'Your own rule on this project: with `lead` true, a deliverable given to you goes straight to the one of your bots on the project it suits, which starts on it; false, it waits for you. For anyone on the project who does work. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId, lead: z.boolean() }),
    },
    async (args: Record<string, unknown>) =>
      personAct(
        'project_bots_lead',
        args,
        (actor) => setBotsLead(actor, { lead: args.lead }),
        (done) => (done.lead ? 'Your bots take the lead now.' : 'Work given to you waits for you.')
      )
  );

  // ——— the plan ———

  server.registerTool(
    'project_milestone_remove',
    {
      title: 'Projects · Act — Remove a milestone and its deliverables',
      description:
        'Remove a milestone from the plan, with every deliverable under it. For whoever changes the plan (project manager, product owner, or their bot). Only when the person has asked for it.',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({ projectId, milestoneId: z.string().uuid() }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_milestone_remove',
        args,
        (actor) => removeMilestone(actor, String(args.milestoneId)),
        () => 'Milestone removed.'
      )
  );

  server.registerTool(
    'project_deliverable_remove',
    {
      title: 'Projects · Act — Remove a deliverable',
      description:
        'Remove a deliverable from the plan. For whoever changes the plan (project manager, product owner, or their bot). Only when the person has asked for it.',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: z.object({ projectId, deliverableId }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_deliverable_remove',
        args,
        (actor) => removeDeliverable(actor, String(args.deliverableId)),
        () => 'Deliverable removed.'
      )
  );

  server.registerTool(
    'project_deliverable_hand_to_bot',
    {
      title: 'Projects · Act — Hand your deliverable to one of your bots, or take it back',
      description:
        'Hand a deliverable that is yours to one of your bots on the project (`bot`: its name or agentId), which starts on it at once; `bot: null` takes it back. You stay its owner. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        deliverableId,
        bot: z.string().min(1).max(200).nullable(),
      }),
    },
    async (args: Record<string, unknown>) =>
      personAct(
        'project_deliverable_hand_to_bot',
        args,
        async (actor) => {
          if (args.bot === null)
            return changeDeliverable(actor, String(args.deliverableId), { helper: null });
          const project = await viewOf(actor);
          const bot = project ? botNamed(project, String(args.bot)) : null;
          if (!bot) return refusedWith('That bot is not on this project.');
          return changeDeliverable(actor, String(args.deliverableId), { helper: bot.agentId });
        },
        () => (args.bot === null ? 'Taken back.' : 'Handed over; the bot has started on it.')
      )
  );

  server.registerTool(
    'project_deliverable_ask_bot',
    {
      title: 'Projects · Act — Ask the bot on your deliverable for more',
      description:
        'Ask the bot working on one of your deliverables for something more (`task`, in a sentence or two): a run of the bot starts on your accounts, and everyone on the project reads what it answers. For the person who brought the bot in. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId, deliverableId, task: z.string().min(1).max(4000) }),
    },
    async (args: Record<string, unknown>) =>
      personAct(
        'project_deliverable_ask_bot',
        args,
        (actor) => askBot(actor, String(args.deliverableId), { task: args.task }),
        () => 'Asked. The bot has started; its answer shows on the deliverable.'
      )
  );

  // ——— the charter ———

  server.registerTool(
    'project_charter_withdraw',
    {
      title: 'Projects · Act — Withdraw the draft of the charter',
      description:
        'Throw away the version of the charter that is being written, sent or not. For its author, or whoever changes the plan. The charter in force stays.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_charter_withdraw',
        args,
        async (actor) => {
          const project = await viewOf(actor);
          const open = project ? openCharter(project.charters) : null;
          if (!open) return refusedWith('No version of the charter is being written.');
          return withdrawCharter(actor, open.id);
        },
        () => 'The draft is withdrawn.'
      )
  );

  // ——— requests ———

  server.registerTool(
    'project_request_send',
    {
      title: 'Projects · Act — Raise an ask on a project',
      description:
        'Raise an ask on the project for the person you are talking with: a `question` the project does not answer, or a `request` for something to be done or changed. `title` says what it is about in a few words; `request` is the ask in their words with what the team needs to weigh it (what exactly, why, by when). It shows to the project team under Asks; the project manager or product owner takes it on, answers it, declines it or puts it to a decision, and nothing changes until they do. Anyone on the project, stakeholders and followers included. Help them make it specific first, and raise it only when they have said yes.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        kind: z.enum(['question', 'request']).optional(),
        title: z.string().max(200).optional(),
        request: z.string().min(1).max(2000),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_request_send',
        args,
        (actor) => sendRequest(actor, args),
        () => 'Raised. The project manager and product owner have been told; it shows under Asks.'
      )
  );

  server.registerTool(
    'project_request_answer',
    {
      title: 'Projects · Act — Answer an ask',
      description:
        'Answer an ask on the project (`requestId` from project_read): `take_on` makes it a deliverable named `name` under `milestoneId`; `answer` replies with a `note`, kept in the project’s FAQ with `faq`; `decline` says why in a `note`; `decide` puts it to a decision the team votes on (`stakeholdersVote: false` leaves the stakeholders out of that vote). Its asker is told. For the project manager or product owner; `withdraw` is for whoever asked. A bot proposes this and its owner accepts.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        requestId: z.string().uuid(),
        answer: z.enum(['take_on', 'answer', 'decline', 'decide', 'withdraw']),
        note: z.string().max(2000).optional(),
        faq: z.boolean().optional(),
        stakeholdersVote: z.boolean().optional(),
        name: z.string().max(PROJECT_NAME_MAX_CHARS).optional(),
        milestoneId: z.string().uuid().optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_request_answer',
        args,
        (actor) =>
          answerRequest(actor, String(args.requestId), {
            ...args,
            answer: args.answer === 'take_on' ? 'accept' : args.answer,
          }),
        (done) =>
          done.deliverableId
            ? `Taken on. deliverableId: ${done.deliverableId}`
            : done.decisionId
              ? `Put to a decision; whoever votes has been told. decisionId: ${done.decisionId}`
              : args.answer === 'withdraw'
                ? 'Withdrawn.'
                : 'Answered; the asker has been told.'
      )
  );

  // ——— decisions ———

  server.registerTool(
    'project_decision',
    {
      title: 'Projects · Act — Put something to a decision, vote on one, or record how it ended',
      description:
        'With no `decisionId`, write down something to be decided (`title`, and `detail` when it needs saying; `stakeholdersVote: false` leaves the stakeholders out): it opens for votes under the project’s rule. For anyone working on the project. With a `decisionId` (from project_read): `vote` for, against or abstain as the person you are talking with — the project manager, product owner and contributors are counted against the rule, stakeholders vote for context, followers do not vote; or record its `outcome`: `accept` (with `overrideNote` saying why when project_read shows its rule is not met, and `name` with `milestoneId` to make it a deliverable), `reject` or `defer` with a `reason` (`until` for when a deferred one comes back), or `withdraw`. The project manager or product owner records the outcome, either alone. Vote or decide only as the person has said, in their words. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        decisionId: z.string().uuid().optional(),
        title: z.string().max(200).optional(),
        detail: z.string().max(2000).optional(),
        stakeholdersVote: z.boolean().optional(),
        vote: z.enum(['for', 'against', 'abstain']).optional(),
        outcome: z.enum(['accept', 'reject', 'defer', 'withdraw']).optional(),
        reason: z.string().max(2000).optional(),
        overrideNote: z.string().max(2000).optional(),
        until: z.string().max(120).optional(),
        name: z.string().max(PROJECT_NAME_MAX_CHARS).optional(),
        milestoneId: z.string().uuid().optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const { decisionId } = args;
      if (typeof decisionId === 'string')
        return personAct(
          'project_decision',
          args,
          (actor) => changeDecision(actor, decisionId, args),
          (done) =>
            args.vote
              ? 'Voted.'
              : done.deliverableId
                ? `Recorded. deliverableId: ${done.deliverableId}`
                : 'Recorded; everyone on the project has been told.'
        );
      return personAct(
        'project_decision',
        args,
        (actor) => raiseDecision(actor, args),
        (done) => `Open for votes. decisionId: ${done.decisionId}`
      );
    }
  );

  // ——— updates ———

  server.registerTool(
    'project_update_post',
    {
      title: 'Projects · Act — Post the project’s update',
      description:
        'Post the draft update to everyone on the project, as it is or with `text` as the person wants it to read. A posted update cannot be edited. For the project manager or product owner, and only when they have said to post it. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId, text: z.string().max(UPDATE_MAX_CHARS).optional() }),
    },
    async (args: Record<string, unknown>) =>
      personAct(
        'project_update_post',
        args,
        async (actor) => {
          const draft = (await viewOf(actor))?.updates.find((item) => item.status === 'draft');
          if (!draft) return refusedWith('There is no draft to post. Draft one first.');
          return changeUpdate(actor, draft.id, {
            post: true,
            ...(args.text === undefined ? {} : { text: args.text }),
          });
        },
        () => 'Posted. Everyone on the project has been told.'
      )
  );

  server.registerTool(
    'project_update_discard',
    {
      title: 'Projects · Act — Throw away the draft update',
      description:
        'Throw away the project’s draft update. For the project manager or product owner, or their bot.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_update_discard',
        args,
        async (actor) => {
          const draft = (await viewOf(actor))?.updates.find((item) => item.status === 'draft');
          if (!draft) return refusedWith('There is no draft update.');
          return discardUpdate(actor, draft.id);
        },
        () => 'The draft is thrown away.'
      )
  );

  // ——— files ———

  server.registerTool(
    'project_file_read',
    {
      title: 'Projects · Read — Read one of a project’s files',
      description:
        'The text of one of the project’s files (`file`: its name or fileId, from project_read), as the caller may open it in Renkei or in the project’s SharePoint folder. Anyone on the project, stakeholders included.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({ projectId, file: z.string().min(1).max(400) }),
    },
    async (args: Record<string, unknown>) => {
      const actor = await actorOn(context, args.projectId);
      if (typeof actor === 'string') return errText(actor);
      const project = await viewOf(actor);
      const file = project ? fileNamed(project, String(args.file)) : null;
      if (!file) return errText('The project has no file of that name.');
      const text = await projectFileText(actor.subject, actor.project.id, file);
      return text
        ? textResult(text)
        : errText(`“${file.filename}” has no text that can be read here.`);
    }
  );

  server.registerTool(
    'project_file_add',
    {
      title: 'Projects · Act — Put a file on a project',
      description:
        'Put one of the files the person can open in Renkei (a file of this chat or their library, by its `artifactId`) on the project. Everyone on the project but a stakeholder, or their bot.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId, artifactId: z.string().uuid() }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_file_add',
        args,
        (actor) => addFile(actor, { artifactId: args.artifactId }),
        () => 'The file is on the project.'
      )
  );

  server.registerTool(
    'project_file_remove',
    {
      title: 'Projects · Act — Take a file off a project',
      description:
        'Take one of the project’s files off it (`file`: its name or fileId). The file itself stays where it is kept. Everyone on the project but a stakeholder, or their bot.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId, file: z.string().min(1).max(400) }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_file_remove',
        args,
        async (actor) => {
          const project = await viewOf(actor);
          const file = project ? fileNamed(project, String(args.file)) : null;
          if (!file) return refusedWith('The project has no file of that name.');
          return removeFile(actor, file.id);
        },
        () => 'The file is off the project.'
      )
  );

  server.registerTool(
    'project_file_details',
    {
      title: 'Projects · Act — Say what a project file is about',
      description:
        'Give one of the project’s files kept in SharePoint a `title`, a `description` and `tags` (the whole list as it should read). The title is written to SharePoint when the person can write there. Everyone on the project but a stakeholder, or their bot.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        file: z.string().min(1).max(400),
        title: z.string().max(255).optional(),
        description: z.string().max(2000).optional(),
        tags: z.array(z.string().max(60)).max(20).optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      act(
        'project_file_details',
        args,
        async (actor) => {
          const project = await viewOf(actor);
          const file = project ? fileNamed(project, String(args.file)) : null;
          if (!file) return refusedWith('The project has no file of that name.');
          return editFileDetails(actor, file.id, {
            title: args.title,
            description: args.description,
            tags: args.tags,
          });
        },
        () => 'Saved.'
      )
  );

  server.registerTool(
    'project_folder_options',
    {
      title: 'Projects · Read — Find a SharePoint folder for a project’s files',
      description:
        'What the project manager chooses the project’s SharePoint folder from, as SharePoint shows it to them: sites by name (`siteQuery`), a site’s libraries (`siteId`), or the folders at a library’s top or inside one (`driveId`, and `folderId`). Each answer is a list of ids and names.',
      annotations: { readOnlyHint: true },
      inputSchema: z.object({
        projectId,
        siteQuery: z.string().max(100).optional(),
        siteId: z.string().max(400).optional(),
        driveId: z.string().max(400).optional(),
        folderId: z.string().max(400).optional(),
      }),
    },
    async (args: Record<string, unknown>) => {
      const actor = await actorOn(context, args.projectId);
      if (typeof actor === 'string') return errText(actor);
      const question: FolderQuestion = isString(args.driveId)
        ? {
            kind: 'folders',
            driveId: args.driveId,
            folderId: isString(args.folderId) ? args.folderId : null,
          }
        : isString(args.siteId)
          ? { kind: 'libraries', siteId: args.siteId }
          : { kind: 'sites', query: isString(args.siteQuery) ? args.siteQuery.trim() : '' };
      const done = await folderChoices(actor, question);
      return done.ok ? json(done.options) : errText(done.error);
    }
  );

  server.registerTool(
    'project_folder_set',
    {
      title: 'Projects · Act — Keep a project’s files in a SharePoint folder',
      description:
        'Choose the SharePoint folder the project keeps its files in (`driveId`, and `folderId` for a folder inside the library; ids from project_folder_options). Files added from then on go there, and the ones kept in Renkei start moving over. With `clear`, new files are kept in Renkei again. For the project manager. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({
        projectId,
        driveId: z.string().max(400).optional(),
        folderId: z.string().max(400).nullable().optional(),
        clear: z.boolean().optional(),
      }),
    },
    async (args: Record<string, unknown>) =>
      args.clear === true
        ? personAct(
            'project_folder_set',
            args,
            (actor) => clearFolder(actor),
            () => 'New files are kept in Renkei again.'
          )
        : personAct(
            'project_folder_set',
            args,
            (actor) => setFolder(actor, { driveId: args.driveId, folderId: args.folderId ?? null }),
            (done) => `Files are kept in ${folderLabel(done.folder)} now.`
          )
  );

  server.registerTool(
    'project_files_move',
    {
      title: 'Projects · Act — Move a project’s files into its SharePoint folder',
      description:
        'Move the files the project still keeps in Renkei into its SharePoint folder, in the background: for the ones that paused or did not move when the folder was chosen. For the project manager. Only a person does this.',
      annotations: { readOnlyHint: false },
      inputSchema: z.object({ projectId }),
    },
    async (args: Record<string, unknown>) =>
      personAct(
        'project_files_move',
        args,
        (actor) => moveFiles(actor),
        (done) => `${done.started} file(s) started moving.`
      )
  );
}
